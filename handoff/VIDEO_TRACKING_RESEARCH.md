# Swing video tracking: what others do (reference, 2026-12-18)

Reference for the iPhone pose and club tracking work. Claims are mostly the vendors' own; nothing here was tested by us.

## Launch monitor makers

| Product | Cameras | What the video tracks | Notes |
|---|---|---|---|
| TrackMan AI Motion Analysis (TPS 10.1+) | 1 | Body joints and club positions, automatic | [V2 blog](https://www.trackman.com/blog/save-time-coach-smarter-ai-motion-analysis-v2), [support](https://support.trackmangolf.com/hc/en-us/articles/22763455357851-Shot-Analysis-Introducing-AI-Motion-Analysis) |
| TrackMan 3D Motion Analysis (TPS 10.3) | 2 (face-on + down the line) | Markerless 3D full body | [blog](https://www.trackman.com/blog/3d-motion-analysis-in-tps-10-3) |
| Uneekor AI Trainer / AIMY (beta) | Swing Optix cameras | 60+ checkpoints per swing; AIMY scores each swing and names one thing to fix, spoken | $99/yr. [AI Trainer](https://uneekor.com/en-us/blog/ai-trainer-swing-analysis), [AIMY review](https://golfsimulatorvideos.com/2026/11/uneekor-aimy-ai-golf-swing-analyzer/) |
| Foresight + Sportsbox | 1 phone | Sportsbox 3D body; club face and delivery come from the launch monitor, not video | [press release](https://www.prnewswire.com/news-releases/foresight-sports-and-sportsbox-ai-industry-first-launch-monitor-technology-integrated-with-3d-motion-swing-capture-available-now-302173803.html) |
| ProTee VX AI Swing Trainer (beta) | 2 | Full body | [page](https://golfsimulatorvideos.com/protee-vx-ai-swing-trainer/) |
| NeoPace G10 Pro (Kickstarter, Dec 2026) | 3 + radar | 3D body model, 70+ degrees of freedom | [review](https://the-gadgeteer.com/2026/11/11/neopace-g10-pro-launch-monitor/) |
| GEARS | 8 at 360 fps, markers | Club and body in 3D; the high-end reference used by fitters | [golf.com](https://golf.com/gear/gears-system-you-never-see-your-swing-same-again/) |

## Phone apps

| App | What it tracks | Notes |
|---|---|---|
| Sportsbox AI | 3D body from one video, 30+ points on body, club and ball; clubhead path | Face-on, 60 fps+. Vendor study vs electromagnetic sensors. $110/yr. [accuracy](https://help.sportsbox.ai/sportsbox-ai-accuracy), [review](https://www.golftrainingdaily.com/blog/ai-golf-swing-analyzer-apps) |
| Onform | 2D skeleton, club head tracking, 3D from one 120 fps+ video | Several features iOS only. [3D launch](https://onform.com/blog/onform-launches-fast-reliable-and-accessible-markerless-3d-motion-capture-for-golf/), [model card](https://onform.com/wp-content/uploads/2026/04/Onform-3D-Golf-Swing-Pose-Estimation-Model_Apr-13-2026-v2.pdf) |
| DeepSwing | On-device analysis, clubhead trail, 3D ghost overlay | [App Store](https://apps.apple.com/us/app/deepswing/id6751551257) |
| STREIQ | Club and club head tracking on the iPhone, path drawn over video | [site](https://www.streiq.golf/) |
| MotionEdge | Club path, face angle, attack angle beside the frame | Pairs with TrackMan. [site](https://www.motionedge.ai/golf-swing-analyzer-app) |

## Open models

**SwingTrace** ([GitHub](https://github.com/nishsm/swingtrace), [weights](https://huggingface.co/nishsm/golf-club-detection-swingtrace)) detects shaft, club head and hands/grip, using YOLO11m.
- On 7 unseen phone videos it found the head itself in 71.6% of frames, and the head or shaft in 93.4%.
- It works with a still phone, face-on or down the line.
- **Licence: AGPL-3.0** for both the code and the weights, because it is built on Ultralytics YOLO.
- No Core ML export yet; it's on their roadmap.
- The training data ("golf-club-tracking" on Roboflow Universe) is CC BY 4.0, so we could train our own detector on it without the AGPL.

**Apple Vision** (built into iOS) tracks body joints (2D, and 3D on iOS 17+) and 21 points per hand. It has no club model, and hand points are likely to struggle on an interlocked grip.

## Patterns

- Two camera views (face-on + down the line) are the norm for 3D body tracking; single-camera 3D exists (Sportsbox, Onform) but needs 60–120 fps or more.
- Club face is almost never taken from video alone; it comes from a launch monitor.
- Club path from video is drawn as a head trail; accuracy against a launch monitor is rarely published.
- The newer products turn the numbers into one spoken fix per swing (Uneekor AIMY).

## Our first clips (2026-12-18, Apple Vision on the Mac)

Two down-the-line clips from the iPhone: 1080×1920 at 240 fps. Tracking was sampled at 120 fps over 3 s around the swing.

- **Body:** found in every frame. Body pose alone took 10–13 ms a frame on an M5 Pro, about 4–5 s a swing. Adding hand pose made it 4x slower (53 ms a frame).
- **Hand pose:** found a hand in about two-thirds of frames and both hands almost never, because the hands overlap on the grip. Mean point confidence was 0.39. It is not used.
- **Wrists (from body pose):** steady in the backswing. In the 0.3 s around impact the lead wrist was above 0.3 confidence in only 12 of 36 frames in both clips. The trail wrist was above it in 26 of 36 with the phone behind the golfer, and 30 of 36 with it moved toward the hand line. Hands through impact need the club detector's grip box.
- **Trigger lag:** the hub's capture request lands about 0.4–0.6 s after impact, so the tracking window runs from 3 s before the trigger to 0.5 s after it.
- **Framing:** the golfer filled about a third of the frame height. Closer framing should help every point.
- **On the iPhone 15 Pro Max** (first run, 2026-12-18): body pose over 3.5 s at 120 fps (420 frames) took 5.9 s while the camera kept filming, about 14 ms a frame. A body was found in every frame.
