# Task state — GSPro cloud relay (branch `feat/gspro-relay`, 2026-11-08)

Guide: `handoff/GSPRO_CLOUD.md`. Status: built and reviewed. Nothing is committed yet,
and nothing has run against AWS or a real GSPro.

## Verified

- `yarn nx run-many -t test typecheck lint -p hub golf monitor --skip-nx-cache`
  passed three times in a row.
  - hub: 128 passed, 1 skipped (see Unfinished)
  - golf: 32 passed
  - monitor: 29 passed
- **Live smoke test:** the real hub process (`HUB_NO_BLE=1`) against `hub:mock-gspro`.
  - The relay connected, proven by a GSPro reply.
  - It sent 5 heartbeats, all schema-valid.
  - The status file was fresh while running and said `stopped` after SIGTERM.
  - Ports 19210 and 4271 were closed afterwards.
- **Replay tool:** `hub:gspro-replay` sent the captured MINI shot to the mock twice. Both
  were acknowledged and 0 were invalid.
- **Independent review:** three rounds. Relay/CLI: 3 majors and 14 minors, then 2 majors
  and 2 minors. Infra: 5 majors and 12 minors, then 1 major and 3 minors. All
  blockers and majors are fixed, and the second re-review confirmed it.

## Unfinished (missing input, not passed)

- **Terraform has never been run.** It isn't installed on this Mac, so there was no
  `terraform validate`, `plan` or `apply`. Infra was checked by reading only.
  Next: `brew install terraform`, then `terraform init && terraform validate`,
  then `plan`.
- **No AWS, VM, GSPro or real-MINI run.** Acceptance checks 2–4 in the guide are open:
  ≤5 min to reachable, a GSPConnect heartbeat, a shot compared against VIEW Air,
  and an idle auto-stop.
- **Only one real shot is covered by the replay test.** The exported-fixture replay test
  is skipped because no export exists yet. It needs the real `~/.fairway/hub.db` on
  the MINI Mac:
  `yarn nx run hub:gspro-export-fixtures -- apps/hub/src/gspro/fixtures/mini-shots.json 50`.

## Minors carried forward (no blockers or majors remain)

| # | Location | Impact | Evidence | Next action |
|---|---|---|---|---|
| 1 | `apps/hub/src/gspro/relay.ts` (half-open detection) | If GSPro doesn't answer heartbeats, a silent drop between shots is only noticed when the next shot isn't acknowledged, and that one shot is lost (never resent, by design). | Relay review rounds 2–3. TCP keepalive rarely fires while heartbeats keep the socket busy. | On the VM, check whether GSPConnect answers heartbeats (hub log `heartbeats_answered`). |
| 2 | `relay.ts` `UNANSWERED_HEARTBEATS_LIMIT` (3) | If GSPro answers heartbeats but pauses during ball flight, the relay may reconnect after each shot. That means log noise and a shot delayed by about 6 s, but not lost. | Relay review round 3, by reasoning only. | Watch for `heartbeats_unanswered` after shots on the VM. If seen, raise the limit or skip heartbeats for a few seconds after each shot. |
| 3 | `infra/gspro/bootstrap.ps1.tftpl` | The user data is about 13.6 KB against a 16 KB limit, which leaves little room to grow. | Infra review round 3. | If the bootstrap grows, move helper text into a downloaded script. |
| 4 | `mapping.ts` sign conventions | Positive HLA/SpinAxis = right follows community connectors. GSPro's docs don't say. | GSPro v1 docs. | Acceptance check 3: compare a shot against VIEW Air. |
| 5 | Re-arm of the auto-stop alarm (bootstrap step 1b) | If the alarm is still in ALARM from the previous auto-stop, the next idle stop takes about 30–35 min instead of about 20. | Infra/relay reviews round 3. | None needed. It's logged in `C:\Golf\logs\alarm-rearm.log`. |

Not applicable: the egress-rule migration note, which only matters for a stack applied
with the old inline egress block. No stack exists.

## Decisions waiting on Tim

- **Parsec bitrate.** I recommend 15–20 Mbps rather than 30–50. At 40 Mbps egress is
  about $1.62/h, and the $30/month budget is passed at about 12 h/month.
- **Auto-stop signal.** I deviated from the brief: the alarm watches the Parsec stream
  (NetworkOut), not CPU. The reasoning is in `infra/gspro/autostop.tf`.
- **GitHub visibility.** `TLenahan/Fairway` is public, and it includes the Uneekor protocol code.
- **Open questions.** Does the GSPro licence survive a stop/start? Are there Uneekor or
  GSPro terms issues? Neither is answered.

## Verification resources

None are left running. The mock, the hub, and the scratch data dirs for the smoke test
were stopped or removed. No simulator, emulator, database or AWS resources were used.
The temporary `~/Documents/Divot` clone was removed (it was clean, with no local commits).
