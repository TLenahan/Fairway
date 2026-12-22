"""Strokes example, final run. Same code as sim/sg.py, sg2.py, sg3.py but with a VERIFIED tour putting curve:
expected putts from the Fearing, Acimovic & Graves 2011 model of 2 million tour putts (agrees with the book table within 0.03 from 3 to 60 ft).
Off-green values: Broadie 2012 Table B.1. The 22 shots are hardware tests with doubtful club labels: an example, not a baseline."""
import sys, io, contextlib, numpy as np
import os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
with contextlib.redirect_stdout(io.StringIO()): import sg
sg.pf=np.array([0,1,2,3,4,5,6,7,8,10,12,15,20,25,30,40,50,60,70,80,100.]); sg.pp=np.array([1,1.001,1.009,1.047,1.125,1.229,1.336,1.433,1.514,1.632,1.711,1.791,1.879,1.943,1.996,2.081,2.157,2.232,2.314,2.400,2.512])
A={k:np.array(v) for k,v in sg.P.items()}; rng=np.random.default_rng(6); tour={k:getattr(sg,k).copy() for k in ('rough','sand','fw','rec','pp')}
def aimed(xy,D,**k): return min(((sg.lost(xy,D,a,**k)[0].mean(),a) for a in np.arange(-15,16,2.5)))
def summary(label,**k):
    D=A['now'][:,0].mean()*1.03; b,a=aimed(A['now'],D,**k); l,on,r=sg.lost(A['now'],D,a,**k)
    print(f'{label}: {D:.0f} yd shot, loses {b:.2f} a shot vs tour, hits green {100*on.mean():.0f}%, median finish {np.median(r):.0f} yd = {100*np.median(r)/D:.0f}% of distance, worst 10% of shots give {100*np.sort(l)[-len(l)//10:].sum()/l.sum():.0f}% of the loss')
    return {s:10*(b-aimed(A[s],D,**k)[0]) for s in A if 'spread' in s or 'all' in s}
for lab,k in (('normal course',{}),('small greens',dict(R=12.,sandshare=.3)),('tight course',dict(wild=25.,trouble=.5,wildcost=1.))):
    for s,v in summary(lab,**k).items(): print(f'    {s:34s} saves {v:.2f} per 10 shots')
D=A['now'][:,0].mean()*1.03; L={s:sg.lost(A[s],D,0.)[0] for s in A if s!='real 22'}
print('\nhow steady is the estimate? 95% range, strokes per 10 shots, by number of shots recorded')
for n in (22,50,100,200,400):
    base=[];sv={s:[] for s in ('start direction spread -20%','curve (sidespin) spread -20%','ball speed spread -20%')}
    for _ in range(3000):
        i=rng.integers(0,1200,n); base.append(10*L['now'][i].mean())
        for s in sv: sv[s].append(10*(L['now'][i]-L[s][i]).mean())
    q=lambda v:'%.1f to %.1f'%tuple(np.percentile(v,[2.5,97.5])); qq=lambda v:'%.2f to %.2f'%tuple(np.percentile(v,[2.5,97.5]))
    print(f'  {n:4d} shots: lost {q(base)} | start line fix {qq(sv["start direction spread -20%"])} | curve fix {qq(sv["curve (sidespin) spread -20%"])} | speed fix {qq(sv["ball speed spread -20%"])}')
def bench(name):
    d=sg.d; add={'tour':0*d,'scratch-like':np.maximum(.06,.0025*(d-48)+.08),'15-handicap-like':np.maximum(.25,.0055*(d-20)+.25)}[name]
    putt={'tour':0,'scratch-like':.03,'15-handicap-like':.14}[name]
    for k in ('rough','sand','fw','rec'): setattr(sg,k,tour[k]+add)
    sg.pp=tour['pp']+putt*np.minimum(1,sg.pf/6)
print('\ndoes the yardstick change the order?')
for n in ('tour','scratch-like','15-handicap-like'):
    bench(n); b=aimed(A['now'],D)[0]; sv={s:10*(b-aimed(A[s],D)[0]) for s in A if 'spread' in s}
    print(f'{n:18s} '+'  '.join(f'{s.replace(" spread -20%","")}: {v:.2f}' for s,v in sv.items()),' order:',' > '.join(s.split(' ')[0] for s,_ in sorted(sv.items(),key=lambda t:-t[1])[1:]))
bench('tour'); x=A['now']; l=sg.lost(x,D,0.)[0]; far=np.abs(x[:,1])>40; print('balls more than 40 yd offline:',round(100*far.mean()),'% of shots,',round(100*l[far].sum()/l.sum()),'% of strokes lost')
r22=A['real 22']; print('real 22 shots: carry mean %.0f sd %.0f, offline mean %.0f sd %.0f'%(r22[:,0].mean(),r22[:,0].std(ddof=1),r22[:,1].mean(),r22[:,1].std(ddof=1)))
