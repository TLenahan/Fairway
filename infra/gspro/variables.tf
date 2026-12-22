variable "region" {
  description = "AWS region. us-west-2 is closest to Colorado with g4dn and g5."
  type        = string
  default     = "us-west-2"
}

variable "aws_profile" {
  description = "Named AWS CLI profile to use (null = default credential chain)."
  type        = string
  default     = null
}

variable "availability_zone" {
  description = <<-EOT
    Zone for the VM. null = let AWS pick a regular us-west-2 zone. Decided once, when
    the subnet is created: changing it later is ignored (moving zones means a rebuild).
    Denver Local Zone: "us-west-2-den-1a" — lower latency, offers g4dn (not g5),
    gp2 volumes only, higher prices, and needs a one-time opt-in:
      aws ec2 modify-availability-zone-group --region us-west-2 \
        --group-name us-west-2-den-1 --opt-in-status opted-in
  EOT
  type        = string
  default     = null
}

variable "instance_type" {
  description = "g4dn.xlarge (T4, ~$0.71/h Windows on-demand) or g5.xlarge (A10G, ~$1.19/h)."
  type        = string
  default     = "g4dn.xlarge"

  validation {
    condition     = can(regex("^(g4dn|g5|g6)\\.", var.instance_type))
    error_message = "Use a g4dn, g5 or g6 instance — the AWS NVIDIA gaming driver supports these."
  }
}

variable "ami_id" {
  description = "Rebuild from a saved AMI (handoff/GSPRO_CLOUD.md, step 7). null = latest Windows Server 2022 Base."
  type        = string
  default     = null
}

variable "root_volume_gb" {
  description = "Root volume size. Kept when the instance stops (~$0.08/GB-month for gp3)."
  type        = number
  default     = 150
}

variable "root_volume_type" {
  description = "gp3 in us-west-2 zones; set gp2 for the Denver Local Zone (no gp3 there)."
  type        = string
  default     = "gp3"
}

variable "key_name" {
  description = <<-EOT
    EC2 key pair used ONLY to decrypt the Windows Administrator password for first-time
    RDP (aws ec2 get-password-data). Create one with
      aws ec2 create-key-pair --key-name gspro --query KeyMaterial --output text > ~/.ssh/gspro.pem
    null = no key pair (you then cannot retrieve the generated password).
  EOT
  type        = string
  default     = null
}

variable "rdp_cidr" {
  description = <<-EOT
    Your public IP as a /32 to allow RDP for first-time setup, e.g. "203.0.113.7/32".
    null (default) = no inbound rule at all. Set it, apply, finish setup, then set it
    back to null and apply again. Prefer RDP over Tailscale once Tailscale is up.
  EOT
  type        = string
  default     = null

  validation {
    condition     = var.rdp_cidr == null || can(regex("/32$", var.rdp_cidr))
    error_message = "rdp_cidr must be a single address (/32)."
  }
}

variable "tailscale_hostname" {
  description = "Tailscale machine name for the VM — the relay connects to this MagicDNS name."
  type        = string
  default     = "gspro-vm"
}

variable "tailscale_auth_key_parameter" {
  description = <<-EOT
    SSM Parameter Store SecureString holding a Tailscale auth key. Create it yourself
    (never in Terraform, so it never lands in state):
      aws ssm put-parameter --region us-west-2 --type SecureString \
        --name /gspro/tailscale-auth-key --value tskey-auth-...
  EOT
  type        = string
  default     = "/gspro/tailscale-auth-key"
}

variable "auto_stop_enabled" {
  description = "Stop the VM automatically when idle. Turn off only during first-time setup."
  type        = bool
  default     = true
}

variable "idle_minutes" {
  description = "Stop after this long idle. Multiple of 5 (EC2 basic monitoring is 5-minute)."
  type        = number
  default     = 20

  validation {
    condition     = var.idle_minutes >= 10 && var.idle_minutes % 5 == 0
    error_message = "idle_minutes must be a multiple of 5, at least 10."
  }
}

variable "idle_network_out_mb" {
  description = <<-EOT
    NetworkOut per 5 minutes below this counts as idle (no Parsec stream). Parsec at
    15 Mbps sends ~560 MB per 5 min; an idle Windows box sends a few MB.
  EOT
  type        = number
  default     = 50
}

variable "max_session_hours" {
  description = "Windows shuts the VM down (= EC2 stop) this many hours after boot. 0 = off."
  type        = number
  default     = 6
}

variable "monthly_budget_usd" {
  description = "AWS Budget limit; you get an email when actual or forecast spend crosses it."
  type        = number
  default     = 30
}

variable "budget_email" {
  description = "Where the budget alert goes."
  type        = string
}
