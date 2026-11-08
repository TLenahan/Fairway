output "instance_id" {
  value = aws_instance.vm.id
}

output "region" {
  value = data.aws_region.current.name
}

output "availability_zone" {
  value = aws_instance.vm.availability_zone
}

output "instance_type" {
  value = aws_instance.vm.instance_type
}

output "tailscale_hostname" {
  description = "What the relay connects to (GSPRO_HOST)."
  value       = var.tailscale_hostname
}

output "monthly_budget_usd" {
  value = var.monthly_budget_usd
}

output "aws_profile" {
  description = "Profile the golf CLI should use (null = default chain)."
  value       = var.aws_profile
}
