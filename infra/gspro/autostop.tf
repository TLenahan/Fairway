# Auto-stop: when nobody has been streaming for idle_minutes, stop the VM
# (stop, never terminate).
#
# The idle signal is NetworkOut, not CPU. CPU is a poor fit for this VM:
#   - GSPro renders continuously, so CPU never looks idle while it is open —
#     the common "walked away with GSPro still running" case would never stop;
#   - GSPro is GPU-bound and Parsec encodes on the GPU (NVENC), so CPU can sit
#     low while you are mid-round — a CPU alarm could stop the VM under you.
# Parsec's stream is the direct measure of "someone is watching": tens of
# Mbps while connected, a few MB per 5 minutes once disconnected.
#
# Backstop for "Parsec left streaming all night": the Windows-side
# max_session_hours shutdown in bootstrap.ps1.tftpl.
#
# Re-arming: the stop action fires only on a transition INTO alarm. A VM
# restarted soon after an auto-stop finds the alarm still in ALARM (the low
# pre-stop datapoints are still in its window), so it would never fire again
# that session. The bootstrap therefore resets it to OK once the newest
# datapoints are all post-boot (boot + idle_minutes + 10, allowing for metric
# lag); CloudWatch then re-evaluates
# and fires if the VM has been idle since boot. Doing that reset any earlier —
# e.g. from `golf up` — would re-evaluate against the pre-stop data and stop
# the VM that was just started.
#
# Missing data (the VM is stopped) stays "missing": a stopped VM never alarms,
# and the alarm drops to INSUFFICIENT_DATA once its lookback holds no data.

locals {
  idle_periods = var.idle_minutes / 5
}

resource "aws_cloudwatch_metric_alarm" "stream_idle" {
  alarm_name          = local.idle_alarm_name
  alarm_description   = "Stop the GSPro VM after ${var.idle_minutes} min without a Parsec stream"
  namespace           = "AWS/EC2"
  metric_name         = "NetworkOut"
  dimensions          = { InstanceId = aws_instance.vm.id }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = local.idle_periods
  datapoints_to_alarm = local.idle_periods
  threshold           = var.idle_network_out_mb * 1000 * 1000
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "missing"
  actions_enabled     = var.auto_stop_enabled
  alarm_actions       = ["arn:aws:automate:${data.aws_region.current.name}:ec2:stop"]
}
