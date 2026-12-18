# Club sensor (grip end)

A 27 mm round, 4-layer board that sits in a 3D-printed cap on the grip end (jumbo grip, 31 mm cap).
It has an nRF52840 Bluetooth module (Ebyte E73) and an ST LSM6DSV320X motion sensor
(±4000 dps, up to ±320 g). It runs from a CR1632 coin cell, with no regulator.

- `build_board.py` is the whole design: placement, the nets (the schematic) and the copper rules.
  Change it there, never in the PCB editor.
- `./make.sh` builds the board, autoroutes it (Freerouting) and runs KiCad's DRC.
  It writes the JLCPCB files to `jlcpcb/`. It needs KiCad 10, Homebrew `openjdk` and
  `~/tools/freerouting/freerouting-2.6.0.jar`.
- `lib/` holds the module, sensor and battery-holder footprints (from easyeda2kicad).

## Ordering

U1 (module) and U2 (sensor) are Standard-only at JLCPCB, so this is a **Standard PCBA** order
(about $95 fixed per order: setup, stencil, X-ray, feeders; about $25 of parts per board).
JLCPCB sources all 7 parts itself, so there's no separate parts pre-order.

1. **Upload the board.** Upload `jlcpcb/gerbers.zip`: **4 layers**, quantity 5. Choose "Remove order number".
2. **Turn on assembly.** Choose Standard PCBA, **both sides** (so the battery holder BT1 on the bottom is placed too).
   Upload `jlcpcb/bom.csv` and `jlcpcb/cpl.csv`, and check that all 7 BOM lines are selected.
3. **Check the placement preview** before paying:
   - **U1 (Bluetooth module):** all edge pads sit on their pads. JLCPCB's library origin can be about 2 mm off in Y.
   - **U2 (motion sensor):** the pin-1 dot sits at the corner the CPL expects. It is rotated 90°.
   - **D1 (LED):** the cathode mark is on the ground side, toward the antenna end.
   - **BT1 (battery holder):** it sits on the bottom with its arms on the two side pads.
4. **Fill in the Remark field**, which is required. For example: "Golf club motion sensor, prototype".

Quote on 2026-12-17: $228.53 for 5 boards, 5 assembled, before shipping and tariff.

## Things the firmware must do

- Use the internal RC low-frequency clock. There is no 32 kHz crystal; XL1/XL2 are used as SPI pins.
- Set up SPI on SCK P1.09, MOSI P0.05, MISO P0.01 and CS P0.00.
- Wire the sensor's interrupt to P0.30 (INT1). INT2 is not connected, so route every sensor interrupt to INT1.
- The sensor starts with I3C enabled. Disable I3C first.
- The LED is on P0.02, which drives it high through 1 kΩ.
- Keep radio TX at 0 dBm or below, because a coin cell sags on each burst. C1 is 47 µF of reserve.
- Program through the five bottom pads: VDD, SWDIO, SWDCLK, RESET, GND.

## Known minor items (carried, not blocking)

- **A GND via under the motion sensor** (at the sensor's centre). It is tented and 0.42 mm from the nearest pad.
  ST prefers a clear area under LGA parts, but JLCPCB assembles this layout routinely.
  If the test boards show a tilted or poorly soldered sensor, move the via out and ground the sensor through a track.
- **Module pad 24 (an inner GND pad) is unconnected.** The module grounds through edge pads 5 and 21.
  A via in pad 24 would drain its solder.
- **Freerouting reports 24 "clearance violations".** They are all that sensor-centre via measured against the no-via zones.
  KiCad's DRC, which uses the real rules, is clean.
