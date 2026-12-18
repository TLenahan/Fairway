"""
Fairway grip-end club sensor: builds the KiCad board from this file alone.

Run with KiCad's bundled Python (it carries the pcbnew module):
  /Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/3.9/bin/python3 build_board.py

This script is the design's single source: placement, nets and copper rules
all live here, so a change is made here and the board rebuilt, never edited
by hand in the PCB editor. NETS below doubles as the schematic.

Coordinates are millimetres from the board centre, x right, y down (KiCad's
convention). The module's antenna points +y, toward the bottom edge.
"""

import os

import pcbnew

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.join(HERE, "lib", "fairway.pretty")
KICAD_FP = "/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints"
OUT = os.path.join(HERE, "club-sensor.kicad_pcb")

CENTRE = (100.0, 100.0)  # board centre on the KiCad sheet
RADIUS = 13.5  # 27 mm board inside a 28 mm cap cavity (31 mm cap, jumbo grip)
ANTENNA_KEEPOUT_FROM_Y = 7.6  # module antenna spans y 7.65..11 (its outline)

# reference: (library, footprint, x, y, rotation_deg, bottom_side, value, lcsc)
PARTS = {
    "U1": (LIB, "WIRELM-SMD_E73-2G4M08S1C", 0.0, 0.0, 0, False,
           "E73-2G4M08S1C nRF52840", "C356849"),
    # turned 90 deg: SDO row (1-4) faces the module, SPI column (12-14) faces
    # the module's SPI pins, power pads (5-7) face open board to the right
    "U2": (LIB, "LGA-14_L3.0-W2.5-P0.50-TL", 2.8, -10.5, 90, False,
           "LSM6DSV320XTR", "C26633007"),
    "BT1": (LIB, "BAT-SMD_MY-1632-03", 0.0, -2.0, 0, True,
            "CR1632 holder MY-1632-03-R", "C20606805"),
    "C1": (os.path.join(KICAD_FP, "Capacitor_SMD.pretty"), "C_0805_2012Metric",
           -3.0, -10.9, 0, False, "47uF 6.3V X5R Samsung", "C16780"),
    "C2": (os.path.join(KICAD_FP, "Capacitor_SMD.pretty"), "C_0402_1005Metric",
           -5.7, -10.2, 90, False, "100nF 16V X7R Samsung", "C1525"),
    "C3": (os.path.join(KICAD_FP, "Capacitor_SMD.pretty"), "C_0402_1005Metric",
           5.6, -11.0, 180, False, "100nF 16V X7R Samsung", "C1525"),
    "C4": (os.path.join(KICAD_FP, "Capacitor_SMD.pretty"), "C_0402_1005Metric",
           5.9, -9.3, 0, False, "100nF 16V X7R Samsung", "C1525"),
    "R1": (os.path.join(KICAD_FP, "Resistor_SMD.pretty"), "R_0402_1005Metric",
           10.0, -1.2, 90, False, "1k", "C11702"),
    "D1": (os.path.join(KICAD_FP, "LED_SMD.pretty"), "LED_0603_1608Metric",
           10.0, 2.0, 90, False, "red KT-0603R", "C2286"),
    # programming pads (SWD) for a pogo clip, on the bottom beyond the cell
    "TP1": (os.path.join(KICAD_FP, "TestPoint.pretty"), "TestPoint_Pad_D1.0mm",
            -4.0, -11.6, 0, True, "VDD", None),
    "TP2": (os.path.join(KICAD_FP, "TestPoint.pretty"), "TestPoint_Pad_D1.0mm",
            -2.0, -11.6, 0, True, "SWDIO", None),
    "TP3": (os.path.join(KICAD_FP, "TestPoint.pretty"), "TestPoint_Pad_D1.0mm",
            0.0, -11.6, 0, True, "SWDCLK", None),
    "TP4": (os.path.join(KICAD_FP, "TestPoint.pretty"), "TestPoint_Pad_D1.0mm",
            2.0, -11.6, 0, True, "RESET", None),
    "TP5": (os.path.join(KICAD_FP, "TestPoint.pretty"), "TestPoint_Pad_D1.0mm",
            4.0, -11.6, 0, True, "GND", None),
}

# The schematic. Module pins from the Ebyte E73-2G4M08S1C manual; sensor pins
# from ST AN6119 Table 1. High-speed SPI uses pins the manual does not mark
# "low frequency I/O"; the interrupts and LED may use low-frequency pins.
NETS = {
    "VBAT": [("BT1", "1"), ("U1", "19"), ("U1", "23"),  # VDD + VDDH tied:
             # normal-voltage mode for a 3 V cell, no regulator
             ("U2", "5"), ("U2", "8"), ("C1", "1"), ("C2", "1"), ("C3", "1"),
             ("C4", "1"), ("TP1", "1")],
    # U1 pad 24 (inner GND) is left off: the module grounds through edge
    # pads 5 and 21, and a via in pad 24 would wick its solder away.
    "GND": [("BT1", "2"), ("U1", "5"), ("U1", "21"),
            ("U2", "6"), ("U2", "7"),
            ("U2", "2"), ("U2", "3"),  # SDx, SCx: "connect to VDDIO or GND"
            ("C1", "2"), ("C2", "2"), ("C3", "2"), ("C4", "2"),
            ("D1", "1"), ("TP5", "1")],
    # All four on the module's top row, next to the sensor. P0.00/P0.01 are
    # the 32 kHz crystal pins, free as GPIO because no crystal is fitted.
    # Assigned by geometry so no two cross: the sensor's left column (12-14)
    # can only fan out to the left, its SDO pad (1) sits above pin 13.
    "SPI_SCK": [("U1", "17"), ("U2", "13")],   # P1.09 -> SCL/SPC
    "SPI_MOSI": [("U1", "15"), ("U2", "14")],  # P0.05 -> SDA/SDI
    "SPI_MISO": [("U1", "13"), ("U2", "1")],   # P0.01 <- SDO
    "SPI_CS": [("U1", "11"), ("U2", "12")],    # P0.00 -> CS
    # One interrupt line carries both wake-on-motion and FIFO watermark (the
    # sensor can route any event to INT1); INT2 (U2 pad 9) is left open.
    "IMU_INT1": [("U1", "10"), ("U2", "4")],   # P0.30 <- INT1
    "LED": [("U1", "7"), ("R1", "1")],         # P0.02 -> 1k -> LED anode
    "LED_A": [("R1", "2"), ("D1", "2")],
    "SWDIO": [("U1", "37"), ("TP2", "1")],
    "SWDCLK": [("U1", "39"), ("TP3", "1")],
    "RESET": [("U1", "26"), ("TP4", "1")],     # P0.18/RESET, internal pull-up
}
# Left unconnected on purpose: U2 pin 9 (INT2, push-pull output), 10/11 (OCS_aux, SDO_aux: "connect to
# VDDIO or leave unconnected"); U1 DCC (no DC/DC inductor), VBUS, D+/D-,
# XL1/XL2 (no 32 kHz crystal: the internal RC oscillator runs the radio).

TRACK = 0.15
POWER_TRACK = 0.25  # VBAT and GND: the whole radio current runs through them
CELL_CENTRE = (0.0, -2.0)  # CR1632 under BT1, 16 mm across
CLEARANCE = 0.15
VIA_DIAMETER = 0.5
VIA_DRILL = 0.25


def mm(x, y):
    return pcbnew.VECTOR2I(pcbnew.FromMM(CENTRE[0] + x), pcbnew.FromMM(CENTRE[1] + y))


def circle_points(radius, count=72):
    import math
    return [(radius * math.cos(2 * math.pi * i / count),
             radius * math.sin(2 * math.pi * i / count)) for i in range(count)]


def add_zone(board, layer, net, points, rule_area=False, priority=0):
    zone = pcbnew.ZONE(board)
    zone.SetLayer(layer)
    outline = zone.Outline()
    outline.NewOutline()
    for x, y in points:
        outline.Append(mm(x, y))
    if rule_area:
        zone.SetIsRuleArea(True)
        zone.SetDoNotAllowTracks(True)
        zone.SetDoNotAllowVias(True)
        zone.SetDoNotAllowZoneFills(True)
        zone.SetDoNotAllowPads(False)
        zone.SetDoNotAllowFootprints(False)
        layers = pcbnew.LSET()
        for copper in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu):
            layers.AddLayer(copper)
        zone.SetLayerSet(layers)
    else:
        zone.SetNet(net)
        zone.SetAssignedPriority(priority)
        zone.SetLocalClearance(pcbnew.FromMM(0.2))
        zone.SetMinThickness(pcbnew.FromMM(0.2))
        zone.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
    board.Add(zone)
    return zone


def add_via_keepout(board, box):
    """A rectangle on every copper layer where the router may not drop a via."""
    zone = pcbnew.ZONE(board)
    zone.SetIsRuleArea(True)
    zone.SetDoNotAllowTracks(False)
    zone.SetDoNotAllowVias(True)
    zone.SetDoNotAllowZoneFills(False)
    zone.SetDoNotAllowPads(False)
    zone.SetDoNotAllowFootprints(False)
    layers = pcbnew.LSET()
    for copper in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu):
        layers.AddLayer(copper)
    zone.SetLayerSet(layers)
    outline = zone.Outline()
    outline.NewOutline()
    for x, y in [(box.GetLeft(), box.GetTop()), (box.GetRight(), box.GetTop()),
                 (box.GetRight(), box.GetBottom()), (box.GetLeft(), box.GetBottom())]:
        outline.Append(pcbnew.VECTOR2I(x, y))
    board.Add(zone)


def clear_silkscreen(path):
    """Nothing on the silkscreen: every footprint's labels and outlines move
    to the fab layers (documentation only, never printed on the board).

    Done on the saved file because KiCad 10's Python cannot iterate
    footprint fields.
    """
    with open(path) as f:
        text = f.read()
    text = text.replace('(layer "F.SilkS")', '(layer "F.Fab")')
    text = text.replace('(layer "B.SilkS")', '(layer "B.Fab")')
    with open(path, "w") as f:
        f.write(text)


def build():
    board = pcbnew.BOARD()
    board.SetCopperLayerCount(4)

    outline = pcbnew.PCB_SHAPE(board)
    outline.SetShape(pcbnew.SHAPE_T_CIRCLE)
    outline.SetLayer(pcbnew.Edge_Cuts)
    outline.SetWidth(pcbnew.FromMM(0.1))
    outline.SetCenter(mm(0, 0))
    outline.SetEnd(mm(RADIUS, 0))
    board.Add(outline)

    footprints = {}
    for ref, (lib, name, x, y, rot, bottom, value, lcsc) in PARTS.items():
        fp = pcbnew.FootprintLoad(lib, name)
        if fp is None:
            raise RuntimeError("footprint not found: %s/%s" % (lib, name))
        fp.SetReference(ref)
        fp.SetValue(value)
        if lcsc:
            fp.SetField("LCSC", lcsc)
        else:
            fp.SetExcludedFromBOM(True)
            fp.SetExcludedFromPosFiles(True)
        board.Add(fp)
        # The board is too small for a legible silkscreen, and outlines over
        # castellated pads only collide with copper: references and outlines
        # stay on the fab layers; assembly is placed from the CPL file.
        fp.SetPosition(mm(x, y))
        fp.SetOrientationDegrees(rot)
        if bottom:
            fp.Flip(fp.GetPosition(), pcbnew.FLIP_DIRECTION_LEFT_RIGHT)
        footprints[ref] = fp

    for name, members in NETS.items():
        net = pcbnew.NETINFO_ITEM(board, name)
        board.Add(net)
        for ref, pad_number in members:
            pads = [p for p in footprints[ref].Pads() if p.GetNumber() == pad_number]
            if not pads:
                raise RuntimeError("no pad %s on %s" % (pad_number, ref))
            for pad in pads:  # BT1 "1" is both holder arms
                pad.SetNet(net)

    gnd = board.FindNet("GND")


    # The cell's negative face sits on BT1's centre pad: vias in that pad
    # take it straight to the In1 ground plane. The pad carries no solder
    # (the holder clips the cell onto bare copper), so paste is removed.
    bt1_minus = [p for p in footprints["BT1"].Pads() if p.GetNumber() == "2"][0]
    paste = bt1_minus.GetLayerSet()
    paste.RemoveLayer(pcbnew.B_Paste)
    bt1_minus.SetLayerSet(paste)
    for dx, dy in [(-1.5, 0), (1.5, 0), (0, -1.5), (0, 1.5)]:
        via = pcbnew.PCB_VIA(board)
        via.SetPosition(mm(CELL_CENTRE[0] + dx, CELL_CENTRE[1] + dy))
        via.SetWidth(pcbnew.FromMM(VIA_DIAMETER))
        via.SetDrill(pcbnew.FromMM(VIA_DRILL))
        via.SetNet(gnd)
        board.Add(via)

    # Ground via under the sensor's centre, clear of all 14 pads (tented):
    # its GND pads have no other way down to the In1 plane.
    via = pcbnew.PCB_VIA(board)
    via.SetPosition(footprints["U2"].GetPosition())
    via.SetWidth(pcbnew.FromMM(VIA_DIAMETER))
    via.SetDrill(pcbnew.FromMM(VIA_DRILL))
    via.SetNet(gnd)
    board.Add(via)

    # No vias in or touching a soldered pad: an open via drains solder from
    # the joint (tombstoned 0402s, starved LGA joints). Freerouting ignores
    # the DSN's via_at_smd switch, so each pasted pad gets a via keep-out.
    for fp in footprints.values():
        for pad in fp.Pads():
            if not (pad.IsOnLayer(pcbnew.F_Paste) or pad.IsOnLayer(pcbnew.B_Paste)):
                continue
            box = pad.GetBoundingBox()
            box.Inflate(pcbnew.FromMM(VIA_DIAMETER / 2 + CLEARANCE))
            add_via_keepout(board, box)

    # No bottom-side copper under the cell's rim (its positive side): only
    # solder mask would separate them.
    rim = pcbnew.ZONE(board)
    rim.SetIsRuleArea(True)
    rim.SetDoNotAllowTracks(True)
    rim.SetDoNotAllowVias(True)
    rim.SetDoNotAllowZoneFills(True)
    rim.SetDoNotAllowPads(False)
    rim.SetDoNotAllowFootprints(False)
    rim.SetLayer(pcbnew.B_Cu)
    rim_poly = rim.Outline()
    rim_poly.NewOutline()
    for x, y in circle_points(8.4):
        rim_poly.Append(mm(CELL_CENTRE[0] + x, CELL_CENTRE[1] + y))
    rim_poly.NewHole()
    for x, y in circle_points(3.8):
        rim_poly.Append(mm(CELL_CENTRE[0] + x, CELL_CENTRE[1] + y), 0, 0)
    board.Add(rim)
    # In1 is a plane layer: the router may not put signals on it, so the
    # ground under the module and sensor stays unbroken.
    board.SetLayerType(pcbnew.In1_Cu, pcbnew.LT_POWER)
    add_zone(board, pcbnew.In1_Cu, gnd, circle_points(RADIUS - 0.5))
    # Copper-free ring at the edge (JLCPCB wants copper 0.3 mm+ from the
    # routed edge; 0.5 here). A rule area, so the autorouter respects it.
    ring = pcbnew.ZONE(board)
    ring.SetIsRuleArea(True)
    ring.SetDoNotAllowTracks(True)
    ring.SetDoNotAllowVias(True)
    ring.SetDoNotAllowZoneFills(False)
    ring.SetDoNotAllowPads(False)
    ring.SetDoNotAllowFootprints(False)
    ring_layers = pcbnew.LSET()
    for copper in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu, pcbnew.B_Cu):
        ring_layers.AddLayer(copper)
    ring.SetLayerSet(ring_layers)
    poly = ring.Outline()
    poly.NewOutline()
    for x, y in circle_points(RADIUS + 1):
        poly.Append(mm(x, y))
    poly.NewHole()
    for x, y in circle_points(RADIUS - 0.5):
        poly.Append(mm(x, y), 0, 0)
    board.Add(ring)

    # Antenna keep-out: no copper on any layer under or past the antenna.
    keep = [(-RADIUS - 1, ANTENNA_KEEPOUT_FROM_Y), (RADIUS + 1, ANTENNA_KEEPOUT_FROM_Y),
            (RADIUS + 1, RADIUS + 1), (-RADIUS - 1, RADIUS + 1)]
    add_zone(board, pcbnew.F_Cu, None, keep, rule_area=True)

    # Nothing on the top layer under the module: its underside has bare
    # pads, so a track there could short. Vias may still feed its GND pad.
    under = pcbnew.ZONE(board)
    under.SetIsRuleArea(True)
    under.SetDoNotAllowTracks(True)
    under.SetDoNotAllowVias(False)
    under.SetDoNotAllowZoneFills(True)
    under.SetDoNotAllowPads(False)
    under.SetDoNotAllowFootprints(False)
    under.SetLayer(pcbnew.F_Cu)
    body = under.Outline()
    body.NewOutline()
    for x, y in [(-5.6, -6.2), (5.6, -6.2), (5.6, ANTENNA_KEEPOUT_FROM_Y),
                 (-5.6, ANTENNA_KEEPOUT_FROM_Y)]:
        body.Append(mm(x, y))
    board.Add(under)

    pcbnew.SaveBoard(OUT, board)
    clear_silkscreen(OUT)
    write_rules()
    return board


def write_rules():
    """JLCPCB 4-layer limits, with margin, into the project file.

    KiCad keeps design rules in the .kicad_pro, not the board, and setting
    them through the Python API does not persist, so they are written here.
    """
    import json
    path = OUT.replace(".kicad_pcb", ".kicad_pro")
    with open(path) as f:
        project = json.load(f)
    rules = project["board"]["design_settings"]["rules"]
    rules.update({
        "min_track_width": TRACK,
        "min_clearance": CLEARANCE,
        "min_copper_edge_clearance": 0.3,
        "min_via_diameter": VIA_DIAMETER,
        "min_through_hole_diameter": VIA_DRILL,
        "min_via_annular_width": 0.1,
    })
    classes = project["net_settings"]["classes"]
    default = next(c for c in classes if c["name"] == "Default")
    default.update({
        "track_width": TRACK,
        "clearance": CLEARANCE,
        "via_diameter": VIA_DIAMETER,
        "via_drill": VIA_DRILL,
    })
    power = dict(default, name="Power", track_width=POWER_TRACK, priority=0)
    project["net_settings"]["classes"] = [c for c in classes if c["name"] != "Power"] + [power]
    project["net_settings"]["netclass_patterns"] = [
        {"netclass": "Power", "pattern": "VBAT"},
        {"netclass": "Power", "pattern": "GND"},
    ]
    with open(path, "w") as f:
        json.dump(project, f, indent=2)


if __name__ == "__main__":
    build()
    print("wrote", OUT)
