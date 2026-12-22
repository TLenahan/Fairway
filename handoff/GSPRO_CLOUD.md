# GSPro in the cloud with the EYE MINI

Play GSPro on the TV without a Windows PC. GSPro runs on an on-demand AWS GPU
VM that you start and stop with one command. The Fairway hub on the Mac relays
each MINI shot to GSPro's Open Connect API over Tailscale. You watch through
Parsec on the Mac, which is plugged into the TV.

```
EYE MINI ──LAN──▶ Mac: Fairway hub ── EyeMiniMonitor ──▶ GSPro relay (apps/hub/src/gspro)
                                                            │ Tailscale · TCP 921 · Open Connect v1
                                                            ▼
                     AWS g4dn.xlarge · Windows Server 2022 · GSPro + GSPConnect (Open API)
                                                            │ Parsec
                                                            ▼
                                Mac (Parsec client, fullscreen) ──HDMI──▶ TV
```

| Piece | Where |
|---|---|
| Relay, mock GSPro, replay, fixture export | `apps/hub/src/gspro/` |
| `golf up / down / status / init` | `apps/golf/` (`apps/golf/bin/golf`) |
| Terraform | `infra/gspro/*.tf` |
| Windows bootstrap (user data, runs every boot) | `infra/gspro/bootstrap.ps1.tftpl` |

## Open questions to settle before relying on this

1. **Does the GSPro license survive an EC2 stop/start?** A stop and start can
   move the VM to different physical hardware (and a rebuild from an AMI
   always does). If GSPro ties activation to hardware, ask GSPro support
   whether it re-activates cleanly and how many activations you get.
2. **License and terms.** Fairway talks to the MINI directly and feeds GSPro
   through Open API, bypassing Uneekor's software and its paid third-party
   connector tier. Check whether that is allowed under Uneekor's terms (and
   GSPro's, for an Open API feed from Uneekor hardware). This guide flags the
   question; it does not answer it.
3. **Sign conventions** (positive HLA and SpinAxis = right) follow every
   community connector, but GSPro's docs don't state them. Acceptance check 3
   below confirms them on real hardware.

## Costs (us-west-2, on-demand, checked 2026-11)

| Item | Price | Notes |
|---|---|---|
| g4dn.xlarge Windows | ~$0.71/h | g5.xlarge ~$1.19/h. Billed per second while running |
| Public IPv4 | $0.005/h | While running only |
| Root volume 150 GB gp3 | ~$12/month | **Always**, running or stopped |
| **Streaming egress** | **$0.09/GB** | After the account's free 100 GB/month |
| AMI backup snapshot | ~$0.05/GB-month of used blocks | Only if you save one (~$3–4/month) |
| CloudWatch alarm, Budget | ~$0.10/month, free | |

**Streaming is the cost to watch.** Parsec at 40 Mbps sends ~18 GB/hour
(~$1.62/h once you're past 100 GB), which is more than the VM itself. At
15 Mbps it's ~6.75 GB/h ($0.61/h).

| Monthly play | 15 Mbps total | 40 Mbps total |
|---|---|---|
| 8 h | ~$18 | ~$22 |
| 20 h | ~$29 | ~$50 |

Both include the $12 for the volume. **Decision for you:** the brief suggested
30–50 Mbps. I recommend **15–20 Mbps** at 1080p60 with H.265; it looks very
good on a TV. 40 Mbps goes past the $30 budget at about 12 h/month, against
about 20 h/month at 15 Mbps.

`golf status` shows this session's compute and real egress (from CloudWatch
NetworkOut), plus month-to-date spend for the whole account from Cost
Explorer, which lags by up to a day and costs $0.01 per call.

## Setup, end to end

### 0. Prerequisites (Mac)

```bash
brew install awscli terraform session-manager-plugin
```

- The Tailscale and Parsec Mac apps, signed in.
- AWS credentials (`aws configure` or SSO) for an account you're happy to bill.
  Put the profile name in `aws_profile` if it isn't your default.

### 1. Tailscale auth key → SSM (never in git or Terraform)

In the Tailscale admin console, under Settings → Keys, generate an auth key:
**pre-approved**, ideally **tagged** (e.g. `tag:gspro`). A one-off key is fine
because the node persists across stops. After the VM joins, open its menu in
Machines and choose **Disable key expiry** so it never drops off after 180 days.

```bash
aws ssm put-parameter --region us-west-2 --type SecureString \
  --name /gspro/tailscale-auth-key --value 'tskey-auth-…'
```

Optional ACL: allow your Mac to reach `tag:gspro:921` (GSPro) and `:3389`
(RDP). Parsec doesn't need Tailscale.

### 2. Create the stack

```bash
aws ec2 create-key-pair --region us-west-2 --key-name gspro \
  --query KeyMaterial --output text > ~/.ssh/gspro.pem && chmod 600 ~/.ssh/gspro.pem
cd infra/gspro
cp terraform.tfvars.example terraform.tfvars   # set budget_email; auto_stop_enabled = false for setup
terraform init
terraform apply
```

This creates a VPC with one public subnet, a security group with **no
inbound rules**, and an IAM role. The role allows Session Manager and Run
Command, read access to the NVIDIA gaming bucket, and that one SSM parameter.
It deliberately doesn't use `AmazonSSMManagedInstanceCore`, which can read
every parameter in the account. Terraform also creates the instance
(termination-protected, with a volume that survives termination), the idle
alarm and the budget. Your AWS identity needs `iam:CreateServiceLinkedRole`
the first time: CloudWatch creates `AWSServiceRoleForCloudWatchEvents` for the
alarm's stop action.

Set `key_name` **before** the first apply. Adding it later replaces the VM,
which `prevent_destroy` blocks. Changing the bootstrap, `instance_type`,
`max_session_hours` or `idle_minutes` later is applied by stopping and
restarting the VM (the last two feed the bootstrap), so do it between
sessions.

The **Denver Local Zone** (`us-west-2-den-1a`) offers g4dn but not g5, has
**gp2 volumes only**, costs more, and needs a one-time opt-in (see the
`availability_zone` variable). It's worth it only if us-west-2 latency
bothers you; GSPro's latency is mostly local to the VM anyway.

### 3. First boot (~15–20 min, two automatic reboots)

The bootstrap installs the NVIDIA gaming driver, reboots, writes the
`vGamingMarketplace` registry value and the certificate that matches the
driver version, then reboots again. It also installs Tailscale (joined as
`gspro-vm`) and Parsec (shared/service install), turns on Windows Audio, adds
the firewall rule (TCP 921 on the Tailscale adapter only) and arms the
max-session shutdown. Watch for `gspro-vm` to appear in Tailscale.

Get the Administrator password:

```bash
aws ec2 get-password-data --region us-west-2 --instance-id "$(terraform output -raw instance_id)" \
  --priv-launch-key ~/.ssh/gspro.pem --query PasswordData --output text
```

RDP in. Pick one; none of them open a public port:

- **Over Tailscale (simplest):** Microsoft Remote Desktop → `gspro-vm`.
- **Over SSM:** run the command below, then RDP to `localhost:13389`.
  ```bash
  aws ssm start-session --region us-west-2 --target "$(terraform output -raw instance_id)" \
    --document-name AWS-StartPortForwardingSession \
    --parameters portNumber=3389,localPortNumber=13389
  ```
- Last resort: set `rdp_cidr = "<your IP>/32"`, apply, and remove it afterwards.

Check `C:\Golf\logs\bootstrap-*.log`. The last driver step should print
`Product Name : NVIDIA Cloud Gaming` and `License Status : Licensed`.

### 4. Inside the VM (manual, about 30 min)

Folders the bootstrap made: `C:\Golf\installers`, `C:\Golf\logs`,
`C:\Golf\scripts`, and `C:\Golf\GSPro`, a working folder for GSPro
downloads (GSPro installs itself where it wants).

- [ ] **Parsec:** open Parsec, sign in as the host, and set Host → Resolution
      1920×1080. If Parsec reports no audio device, install VB-Audio Virtual
      Cable and reboot.
- [ ] **GSPro:** download it from gsprogolf.com, install, activate with your
      license, launch it once, and download the courses you want (they live on
      the 150 GB volume).
- [ ] **GSPConnect:** choose **Open API** as the launch monitor and leave it
      listening.
- [ ] **Check which address GSPConnect listens on.** In PowerShell, run
      `netstat -ano | findstr :921`:
  - `0.0.0.0:921`: nothing more to do. The firewall rule already limits it to
    Tailscale.
  - `127.0.0.1:921`: run `New-Item C:\Golf\portproxy.enabled`, then reboot.
    From then on, every boot maps `<tailscale-ip>:921 → 127.0.0.1:921`.
- [ ] **End RDP the right way:** run **"RDP to console"** on the desktop
      instead of closing the window. Closing it locks the console, and Parsec
      shows a lock screen.

### 5. Lock it down

In `terraform.tfvars`, set `auto_stop_enabled = true` and remove `rdp_cidr`,
then run `terraform apply`.

### 6. Mac side

```bash
ln -s "$PWD/apps/golf/bin/golf" /usr/local/bin/golf
golf init        # writes ~/.fairway/gspro.json from the terraform outputs
```

Restart the Fairway hub (FairwayHub.app or `yarn nx run hub:serve`) once so
the relay picks up the host. Its log should show
`[gspro] start {"host":"gspro-vm",…}`.

### 7. Save an AMI (rebuild in minutes)

Stopping the VM keeps the volume, so the AMI is only for disaster recovery.
Take it while the VM is stopped:

```bash
aws ec2 create-image --region us-west-2 --instance-id "$(terraform -chdir=infra/gspro output -raw instance_id)" \
  --name "gspro-$(date +%Y%m%d)" --description "GSPro VM after setup"
```

To rebuild from it:
1. Set `ami_id = "ami-…"` in tfvars. On its own this changes nothing, because
   the AMI is in `ignore_changes`.
2. Turn off termination protection:
   `aws ec2 modify-instance-attribute --instance-id … --no-disable-api-termination`.
3. Remove `prevent_destroy` from `main.tf`.
4. Run `terraform apply -replace=aws_instance.vm`.

The old root volume survives this (`delete_on_termination = false`) and keeps
billing about $12/month until you delete it.
AWS documents the gaming driver as needing a **Sysprep'd** custom AMI. A plain
image usually keeps working, but if `nvidia-smi -q` shows it unlicensed on the
new VM, reinstall the driver: uninstall it and reboot, and the bootstrap
installs it again. A rebuilt VM is new hardware, so see open question 1 about
GSPro activation.

## Daily use

```bash
golf up       # ≤5 min: start → running → Tailscale → Parsec opens → live timer (shows when the relay connects)
golf status   # state, uptime, session cost (compute + egress), relay, month-to-date
golf down     # stop (never terminate), wait until stopped, report the session
```

After a start nobody is logged in on the VM. GSPro and GSPConnect come up only
once you sign in through Parsec and start GSPro, so the relay connects at the
end, not as a gate before Parsec. The live timer shows elapsed time, compute
cost and the relay state. Ctrl-C closes it and leaves the VM running;
it also notices an auto-stop.

**Three things stop the VM if you forget:**
1. **Idle alarm:** no Parsec stream (NetworkOut < 50 MB per 5 min) for
   20 min. CPU isn't used as the signal: GSPro renders constantly, so CPU never
   looks idle while it's open, and it can look idle mid-round because the GPU
   does the work.

   The alarm acts only when it moves *into* alarm, and it can still be in
   alarm from the previous auto-stop. So 30 min after every boot the VM resets
   the alarm to OK itself, however it was started. By then the alarm's window
   holds only post-boot data. A reset any earlier would re-evaluate against the
   old data and stop the VM that was just started. The result is logged in
   `C:\Golf\logs\alarm-rearm.log`.
2. **Max session:** Windows shuts down (= EC2 stop) 6 h after boot. Run
   `shutdown /a` on the VM to cancel it for a long session.
3. **Budget email** when actual monthly spend passes $30. The forecast alert
   only starts working once AWS has a few weeks of spend history.

**Apple Shortcut:** add a "Run Shell Script" action with
`/usr/local/bin/golf up --no-timer` (and a second Shortcut for `golf down`).
Shortcuts runs with a minimal PATH, so make sure `aws` and `node` resolve: use
`export PATH=/opt/homebrew/bin:$PATH; golf up --no-timer`.

## The relay

It lives in the hub process because the hub already holds the only connection
to the MINI. It subscribes to `EyeMiniMonitor` events: `shot` (decoded and
deduped), `connection` and `ballDetected`.

**Data mapping** (`apps/hub/src/gspro/mapping.ts`). Only raw measured data is
sent. Carry is never sent, nothing is altitude-adjusted, and GSPro flies the
ball itself.

| GSPro | From `MeasuredShot` | Conversion |
|---|---|---|
| `BallData.Speed` | `ball.speedMs` | × 2.2369362920544 → mph |
| `BallData.VLA` / `HLA` | `launchAngleDeg` / `launchDirectionDeg` | unchanged (negative HLA = left) |
| `BallData.TotalSpin` | `backspinRpm`, `sidespinRpm` | √(back² + side²); roll (rifle) spin dropped |
| `BallData.SpinAxis` | same | atan2(side, \|back\|)°; positive = right. Topspin is logged |
| `BallData.BackSpin` / `SideSpin` | — | **not sent**: one spin representation only, so GSPro never has to choose between two that disagree |
| `ClubData.Speed`, `Path`, `AngleOfAttack`, `FaceToTarget`, `Loft`, `Lie` | `club.*` | only fields the MINI measured (assurance > 0) |
| `ShotDataOptions.ContainsClubData` | — | true only when club speed was measured |
| `LaunchMonitorIsReady` / `BallDetected` | `connection` / `ballDetected` events | |

**Behaviour:**
- **Connecting:** a new TCP connection is only `handshaking` until GSPro
  answers with a 200/5xx or the link survives two heartbeats (6 s). The 201
  sent on connect doesn't count on its own. A port proxy with nothing behind
  it accepts and then drops the connection; that counts as a failure. It is
  never reported as connected and never gets a shot.
- **Heartbeats:** every 3 s, plus immediately when readiness changes. Whether
  GSPro answers heartbeats is learned on each connection. If it does, they
  pause while a shot awaits its reply, because replies carry no id and are
  matched in order. Three unanswered heartbeats in a row then mean the peer
  is gone, and the relay reconnects.
- **Reconnects:** forever, with backoff from 1 s to a 30 s cap. While the VM is
  off this is quiet (every 20th failure is logged).
- **Shots during an outage:** at most one waits, and a newer shot replaces it.
  It's dropped if it's older than 15 s at reconnect. A shot already written is
  never resent.
- **Missing acknowledgement:** if GSPro doesn't answer a shot within 5 s of
  sending it, the socket is treated as half-open and reopened. TCP keepalive is
  only a weak backstop between shots.
- **Replies:** `200` acknowledges, `201` updates player/club, `5xx` is logged
  as `gspro_error` and counted as rejected (`gspro-replay` then exits 1).
- **Status file:** `~/.fairway/gspro-status.json` is rewritten every
  heartbeat and on SIGINT/SIGTERM. The golf CLI ignores it when it's more than
  15 s old, which means the hub is gone.

**Settings:** these environment variables override `~/.fairway/gspro.json`.

| Variable | Default | |
|---|---|---|
| `GSPRO_HOST` | from `gspro.json` | VM's MagicDNS name or Tailscale IP |
| `GSPRO_PORT` | 921 | |
| `GSPRO_DRY_RUN=1` | off | print the JSON, send nothing |
| `GSPRO_HEARTBEAT_MS` | 3000 | |
| `GSPRO_MAX_SHOT_AGE_MS` | 15000 | oldest queued shot still sent on reconnect |

**Develop and test without AWS:**

```bash
yarn nx test hub                                   # mapping, units, spin, stream, relay, replay
yarn nx run hub:mock-gspro                         # local GSPConnect stand-in on :921
GSPRO_HOST=127.0.0.1 yarn nx run hub:serve         # the real hub against the mock
GSPRO_HOST=127.0.0.1 yarn nx run hub:gspro-replay -- libs/monitor/src/fixtures/sample-shot.json
GSPRO_DRY_RUN=1 yarn nx run hub:gspro-replay -- <fixture.json>
```

**More recorded shots:** the repo has one real MINI shot. To export yours from
the hub database, on the Mac that has it, run:

```bash
yarn nx run hub:gspro-export-fixtures -- apps/hub/src/gspro/fixtures/mini-shots.json 50
```

Commit the file. The replay test then sends every shot through the relay to
the mock and fails on any message GSPro's schema would reject.

## Try it now on the gaming PC (no AWS)

The relay can feed GSPro on your Windows gaming PC directly. This tests
everything except the cloud part:

1. On the PC, **close Uneekor Launcher**: the MINI accepts one controller, and
   the Mac hub needs it. In GSPConnect, select **Open API**. Allow inbound TCP
   921 from your LAN in Windows Firewall. If `netstat` shows `127.0.0.1:921`,
   add the same portproxy using the PC's LAN IP.
2. On the Mac: `GSPRO_HOST=<pc-lan-ip> yarn nx run hub:serve`. Use
   `gspro-replay` first if you want to test without swinging.
3. Hit a shot and compare it with Uneekor VIEW Air (acceptance check 3).

## Display

**Primary: Parsec on the Mac, fullscreen, HDMI to the TV.**
- Host on the VM: 1920×1080 at 60 fps.
- Client on the Mac: H.265 (HEVC) decoder; bandwidth limit **15–20 Mbps** (see
  Costs; 30–50 looks marginally better at 3–5× the egress). Vsync on.
- Network: Mac on **wired Ethernet**, TV in **Game Mode** with
  motion smoothing off.

**Optional appendix: no Mac in the loop.** Install Sunshine on the VM (it
supports the NVIDIA gaming driver's NVENC) and pair Moonlight on an Apple TV.
Sunshine needs a reachable host: put the Apple TV's Moonlight traffic over a
subnet router on your Tailscale network, or open Sunshine's ports only to your
home IP. Moonlight's bitrate setting has the same egress maths as Parsec.

## Acceptance checklist

1. [ ] `yarn nx test hub` passes, including the replay of recorded MINI shots
       against the mock (export more fixtures as above to widen it).
2. [ ] `terraform apply` creates the stack, and after setup `golf up` reports
       "reachable over Tailscale" in ≤ 5 min from stopped.
3. [ ] GSPConnect shows the relay connected (heartbeat). In range mode, one real
       shot's carry and start line are within reason of Uneekor VIEW Air for
       the same shot. If start line or curve come out mirrored, the sign
       convention is reversed: open an issue against `mapping.ts`.
4. [ ] Leave it idle with Parsec closed: it stops itself within ~25–35 min (20 min
       idle plus alarm evaluation). `golf down` stops it, and `golf status`
       shows `stopped`.
5. [ ] This document covers setup, costs and troubleshooting.

## Troubleshooting

**Driver**
- *Black screen or no NVIDIA adapter in Device Manager:* read the bootstrap
  log. The bootstrap tries the silent install twice, then stops and says so
  rather than rebooting forever. Run the installer in
  `C:\Golf\installers\nvidia` by hand and reboot, or delete
  `C:\Golf\installers\nvidia-attempts.txt` to let it retry.
- *Unlicensed* (`nvidia-smi -q` → License Status): the certificate must match
  the driver version. The bootstrap picks it from AWS's table. If AWS has
  published a newer certificate, update the table in `bootstrap.ps1.tftpl`
  (re-applying restarts the VM).
  Check that `vGamingMarketplace = 2` sits under
  `HKLM\SYSTEM\CurrentControlSet\Services\nvlddmkm\Global` (drivers ≥ 527.27).
- Find `nvidia-smi.exe` with
  `Get-ChildItem C:\Windows\System32\DriverStore\FileRepository -Recurse -Filter nvidia-smi.exe`.

**Tailscale**
- *`gspro-vm` never appears:* check the bootstrap log's "tailscale" step. A
  common cause is an auth key that has expired or isn't pre-approved; replace
  the SSM parameter and reboot.
- *A second `gspro-vm-1` appears:* the old node still exists. Delete it in the
  admin console and rename the new one.
- *`golf up` says not reachable:* run `tailscale ping gspro-vm` on the Mac.
  The VM needs about 1–2 min after "running" for Windows and Tailscale to come
  up.

**Port 921**
- On the VM, `netstat -ano | findstr :921` shows what GSPConnect listens on
  (see setup step 4).
- From the Mac: `nc -vz gspro-vm 921`. This briefly takes the client slot, so
  don't run it while playing.
- Hub log `[gspro] connect_failed … ECONNREFUSED`: GSPConnect isn't in Open
  API mode, or isn't listening (`127.0.0.1` without the portproxy).
- `[gspro] shot_unacknowledged`: GSPro accepted the TCP connection but didn't
  answer. Restart GSPConnect.
- Firewall rule: `Get-NetFirewallRule -DisplayName 'GSPro Open Connect (Tailscale only)'`.

**Parsec**
- *Lock screen:* you closed RDP instead of running "RDP to console". Run it
  once over RDP again.
- *No audio:* make sure Windows Audio is running (the bootstrap starts it),
  then install VB-Audio Cable.
- *Stutter or blocky picture:* use wired Ethernet on the Mac and check
  Parsec's network stats overlay before raising the bitrate (cost).

**Relay**
- `GSPRO_DRY_RUN=1` shows exactly what would be sent.
- `cat ~/.fairway/gspro-status.json` shows the relay's view (state, shots,
  acknowledgements, GSPro's club).
- The hub log (`~/.fairway/hub.log` for FairwayHub.app) has every `[gspro]`
  event as structured JSON.

## Full removal (not a normal flow)

Everything is built so that stopping is the only routine action. To tear it
down for good: delete the AMI and snapshots you saved, turn off termination
protection on the instance, remove `prevent_destroy` in `main.tf`, run
`terraform destroy`, then delete the root volume, which is kept by design, and
the SSM parameter.
