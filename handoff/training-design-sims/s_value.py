"""What is tighter distance or direction control worth on one approach shot? Same hole model and tour values as s_strokes.py (sim/sg.py with the verified putting curve).
Shots are drawn around the hole: carry spread as a share of the distance, direction spread in degrees. No short game, no wind, a made-up hole."""
import sys, io, contextlib, numpy as np
import os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
with contextlib.redirect_stdout(io.StringIO()): import sg
sg.pf=np.array([0,1,2,3,4,5,6,7,8,10,12,15,20,25,30,40,50,60,70,80,100.]); sg.pp=np.array([1,1.001,1.009,1.047,1.125,1.229,1.336,1.433,1.514,1.632,1.711,1.791,1.879,1.943,1.996,2.081,2.157,2.232,2.314,2.390,2.530])
rng=np.random.default_rng(8); N=400000; z1=rng.standard_normal(N); z2=rng.standard_normal(N)
def cost(D,dist_pct,dir_deg):
    carry=D*(1+dist_pct/100*z1); ang=np.radians(dir_deg*z2); xy=np.column_stack([carry*np.cos(ang),carry*np.sin(ang)]); return sg.lost(xy,D,0.)[0].mean()
for D in (100,150,180):
    print(f'{D} yd approach. strokes lost per shot against tour, and what one step tighter is worth per shot')
    for dp in (6,8,10,12):
        row=[]
        for dg in (4,6,8):
            c=cost(D,dp,dg); row.append(f'dir {dg} deg: lost {c:.3f}, 1 point less distance spread saves {c-cost(D,dp-1,dg):.3f}, 1 degree less direction spread saves {c-cost(D,dp,dg-1):.3f}')
        print(f'   distance spread {dp:2d}%: '+' | '.join(row))
