terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }

  # Local state on purpose: one person, one VM. It holds resource IDs, not
  # secrets (the Tailscale key lives only in SSM Parameter Store), and is
  # gitignored.
}

provider "aws" {
  region  = var.region
  profile = var.aws_profile

  default_tags {
    tags = {
      Project = "gspro-cloud"
      Managed = "terraform"
    }
  }
}
