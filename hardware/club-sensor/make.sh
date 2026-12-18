#!/bin/bash
# Rebuild the club-sensor board from build_board.py, autoroute it, check it.
#   ./make.sh            build + route + DRC
# Needs KiCad 10, Homebrew's openjdk (Java 25+) and
# ~/tools/freerouting/freerouting-2.6.0.jar.
set -euo pipefail
cd "$(dirname "$0")"

KPY=/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/3.9/bin/python3
KCLI=/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli
JAVA="$(brew --prefix openjdk)/bin/java"
ROUTER="$HOME/tools/freerouting/freerouting-2.6.0.jar"
BUILD=build
mkdir -p "$BUILD"

# KiCad's Python prints harmless wx/swig noise; keep only real failures.
quiet() { grep -v "wxApp\|stdpbase\|memory leak" || true; }
"$KPY" build_board.py 2> >(quiet >&2)
"$KPY" - 2> >(quiet >&2) <<'EOF'
import pcbnew
board = pcbnew.LoadBoard("club-sensor.kicad_pcb")
assert pcbnew.ExportSpecctraDSN(board, "build/club-sensor.dsn")
EOF

"$JAVA" -Djava.awt.headless=true -jar "$ROUTER" \
  -de "$BUILD/club-sensor.dsn" -do "$BUILD/club-sensor.ses" -mp 300 \
  --gui.enabled=false > "$BUILD/route.log" 2>&1
grep -o "incomplete connections: [0-9]*, clearance violations: [0-9]*" \
  "$BUILD/route.log" | tail -1

"$KPY" - 2> >(quiet >&2) <<'EOF'
import pcbnew
board = pcbnew.LoadBoard("club-sensor.kicad_pcb")
assert pcbnew.ImportSpecctraSES(board, "build/club-sensor.ses")
pcbnew.ZONE_FILLER(board).Fill(board.Zones())
pcbnew.SaveBoard("club-sensor.kicad_pcb", board)
EOF

"$KCLI" pcb drc club-sensor.kicad_pcb -o "$BUILD/drc.txt" >/dev/null 2>&1 || true
grep -E "^\*\* Found" "$BUILD/drc.txt"

# JLCPCB order files: jlcpcb/gerbers.zip (board), bom.csv and cpl.csv (assembly)
OUTJ=jlcpcb
rm -rf "$OUTJ" && mkdir -p "$OUTJ/gerbers"
"$KCLI" pcb export gerbers club-sensor.kicad_pcb -o "$OUTJ/gerbers/" \
  --layers F.Cu,In1.Cu,In2.Cu,B.Cu,F.Paste,B.Paste,F.Mask,B.Mask,Edge.Cuts \
  --no-x2 --no-netlist >/dev/null
"$KCLI" pcb export drill club-sensor.kicad_pcb -o "$OUTJ/gerbers/" \
  --format excellon --excellon-zeros-format decimal --excellon-oval-format alternate \
  --excellon-separate-th >/dev/null
(cd "$OUTJ/gerbers" && zip -q ../gerbers.zip ./*)
"$KCLI" pcb export pos club-sensor.kicad_pcb -o "$BUILD/positions.csv" \
  --format csv --units mm --side both --exclude-dnp >/dev/null
"$KPY" jlcpcb_files.py "$BUILD/positions.csv" "$OUTJ" 2> >(quiet >&2)
ls "$OUTJ"
