data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

# ── Placement ────────────────────────────────────────────────────────────────
# Not every zone offers every GPU type; pick one that does unless a zone was
# named (a Local Zone must be named — they are never picked automatically).
data "aws_ec2_instance_type_offerings" "gpu" {
  location_type = "availability-zone"
  filter {
    name   = "instance-type"
    values = [var.instance_type]
  }
}

data "aws_availability_zones" "regular" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

locals {
  candidate_zones = sort(setintersection(
    toset(data.aws_ec2_instance_type_offerings.gpu.locations),
    toset(data.aws_availability_zones.regular.names),
  ))
  # Only consulted when the subnet is first created (ignore_changes below), so
  # a later instance_type change or new AWS offering can't move the VM.
  zone = var.availability_zone != null ? var.availability_zone : try(local.candidate_zones[0], null)
  name            = "gspro"
  idle_alarm_name = "gspro-stream-idle"
}

# ── Network: one public subnet, no inbound ───────────────────────────────────
# A public IP (no NAT gateway: that alone would cost ~$33/month) gives the VM
# outbound internet for Tailscale, Parsec and Windows Update. Nothing is
# reachable from the internet: the security group has no inbound rules unless
# rdp_cidr is set. Tailscale and Parsec both connect outbound / NAT-traverse.
resource "aws_vpc" "this" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.name }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.this.id
  cidr_block              = "10.42.1.0/24"
  availability_zone       = local.zone
  map_public_ip_on_launch = true
  tags                    = { Name = "${local.name}-public" }

  lifecycle {
    ignore_changes = [availability_zone]
    precondition {
      condition     = local.zone != null
      error_message = "No regular zone in ${var.region} offers ${var.instance_type}; set availability_zone."
    }
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = { Name = "${local.name}-public" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "vm" {
  name        = "${local.name}-vm"
  description = "GSPro VM: no inbound except optional bootstrap RDP from one IP"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${local.name}-vm" }
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.vm.id
  description       = "Outbound: Tailscale, Parsec, Windows Update, installers"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

resource "aws_vpc_security_group_ingress_rule" "rdp_bootstrap" {
  count             = var.rdp_cidr == null ? 0 : 1
  security_group_id = aws_security_group.vm.id
  description       = "Temporary RDP for first-time setup"
  cidr_ipv4         = var.rdp_cidr
  ip_protocol       = "tcp"
  from_port         = 3389
  to_port           = 3389
}

# ── IAM: SSM management + exactly what the bootstrap reads ───────────────────
data "aws_iam_policy_document" "assume_ec2" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "vm" {
  name               = "${local.name}-vm"
  assume_role_policy = data.aws_iam_policy_document.assume_ec2.json
}

# AmazonSSMManagedInstanceCore minus ssm:GetParameter(s) on "*": that managed
# policy would let this VM (a game + a remote-desktop host) read every
# parameter in the account, including other SecureStrings. Session Manager
# and Run Command need only the statements below.
data "aws_iam_policy_document" "ssm_agent" {
  statement {
    sid = "SsmAgent"
    actions = [
      "ssm:DescribeAssociation",
      "ssm:GetDeployablePatchSnapshotForInstance",
      "ssm:GetDocument",
      "ssm:DescribeDocument",
      "ssm:GetManifest",
      "ssm:ListAssociations",
      "ssm:ListInstanceAssociations",
      "ssm:PutInventory",
      "ssm:PutComplianceItems",
      "ssm:PutConfigurePackageResult",
      "ssm:UpdateAssociationStatus",
      "ssm:UpdateInstanceAssociationStatus",
      "ssm:UpdateInstanceInformation",
    ]
    resources = ["*"]
  }
  statement {
    sid = "SessionManagerChannels"
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"]
  }
  statement {
    sid = "RunCommandMessages"
    actions = [
      "ec2messages:AcknowledgeMessage",
      "ec2messages:DeleteMessage",
      "ec2messages:FailMessage",
      "ec2messages:GetEndpoint",
      "ec2messages:GetMessages",
      "ec2messages:SendReply",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "ssm_agent" {
  name   = "ssm-agent"
  role   = aws_iam_role.vm.id
  policy = data.aws_iam_policy_document.ssm_agent.json
}

data "aws_iam_policy_document" "bootstrap" {
  statement {
    sid       = "NvidiaGamingDriverList"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::nvidia-gaming"]
  }
  statement {
    sid       = "NvidiaGamingDriverGet"
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::nvidia-gaming/*"]
  }
  statement {
    sid       = "ReArmOwnIdleAlarm"
    actions   = ["cloudwatch:SetAlarmState"]
    resources = ["arn:aws:cloudwatch:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:alarm:${local.idle_alarm_name}"]
  }
  statement {
    sid     = "TailscaleAuthKey"
    actions = ["ssm:GetParameter"]
    resources = [
      "arn:aws:ssm:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:parameter/${trimprefix(var.tailscale_auth_key_parameter, "/")}",
    ]
  }
}

resource "aws_iam_role_policy" "bootstrap" {
  name   = "bootstrap"
  role   = aws_iam_role.vm.id
  policy = data.aws_iam_policy_document.bootstrap.json
}

resource "aws_iam_instance_profile" "vm" {
  name = "${local.name}-vm"
  role = aws_iam_role.vm.name
}

# ── The VM ───────────────────────────────────────────────────────────────────
data "aws_ssm_parameter" "windows_2022" {
  name = "/aws/service/ami-windows-latest/Windows_Server-2022-English-Full-Base"
}

resource "aws_instance" "vm" {
  ami                  = coalesce(var.ami_id, data.aws_ssm_parameter.windows_2022.value)
  instance_type        = var.instance_type
  subnet_id            = aws_subnet.public.id
  iam_instance_profile = aws_iam_instance_profile.vm.name
  key_name             = var.key_name

  vpc_security_group_ids = [aws_security_group.vm.id]

  # On-demand, never spot. An OS shutdown (max_session_hours) stops — never
  # terminates — and termination needs this flag turned off first.
  instance_initiated_shutdown_behavior = "stop"
  disable_api_termination              = true

  metadata_options {
    http_tokens   = "required" # IMDSv2 (gaming driver >= 495 supports it)
    http_endpoint = "enabled"
  }

  root_block_device {
    volume_size           = var.root_volume_gb
    volume_type           = var.root_volume_type
    delete_on_termination = false # the volume outlives even an accidental termination
    encrypted             = true
  }

  # Runs on every boot (<persist>true</persist>): idempotent installs, then the
  # per-boot work — Tailscale up, firewall, portproxy refresh, session timer.
  user_data = templatefile("${path.module}/bootstrap.ps1.tftpl", {
    tailscale_hostname           = var.tailscale_hostname
    tailscale_auth_key_parameter = var.tailscale_auth_key_parameter
    region                       = data.aws_region.current.name
    max_session_hours            = var.max_session_hours
    idle_alarm_name              = local.idle_alarm_name
    idle_rearm_minutes           = var.idle_minutes + 10
  })

  tags = { Name = local.name }

  lifecycle {
    # The SSM "latest" AMI changes monthly; that must never replace a VM that
    # holds a configured, activated GSPro.
    ignore_changes  = [ami]
    prevent_destroy = true

    precondition {
      # An explicitly named zone (e.g. a Local Zone) is the operator's call.
      condition = (
        var.availability_zone != null ||
        contains(data.aws_ec2_instance_type_offerings.gpu.locations, aws_subnet.public.availability_zone)
      )
      error_message = "${var.instance_type} is not offered in ${aws_subnet.public.availability_zone}, where the VM lives."
    }
  }
}
