"""Rough strokes lost from a landing pattern. Value of a spot = published tour averages (Broadie 2012, Table B.1) + tour average putts.
Example only: the 22 shots are hardware tests with the club label in doubt."""
import json, os, numpy as np
P=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'patterns.json')))
d=np.array([10,20,30,40,50,60,70,80,90,100,120,140,160,180,200,220,240.]); rough=np.array([2.34,2.59,2.70,2.78,2.87,2.91,2.93,2.96,2.99,3.02,3.08,3.15,3.23,3.31,3.42,3.53,3.64]); sand=np.array([2.43,2.53,2.66,2.82,2.92,3.15,3.21,3.24,3.24,3.23,3.21,3.22,3.28,3.40,3.55,3.70,3.84]); fw=np.array([2.18,2.40,2.52,2.60,2.66,2.70,2.72,2.75,2.77,2.80,2.85,2.91,2.98,3.08,3.19,3.32,3.45]); rec=np.array([3.45,3.51,3.57,3.71,3.79,3.83,3.84,3.84,3.82,3.80,3.78,3.80,3.81,3.82,3.87,3.92,3.97])
pf=np.array([0,1,2,3,4,5,6,7,8,9,10,15,20,30,40,50,60,90.]); pp=np.array([1,1.001,1.009,1.053,1.147,1.256,1.357,1.443,1.515,1.575,1.626,1.79,1.878,1.978,2.07,2.14,2.218,2.4])
def lost(xy,D,aim=0.,R=15.,sandshare=.15,wild=35.,wildcost=.5,trouble=.25):
    x=xy[:,1]+aim; y=xy[:,0]*1.03-D; r=np.hypot(x,y); on=r<=R
    off=(1-sandshare)*np.interp(r,d,rough)+sandshare*np.interp(r,d,sand)
    w=np.clip((np.abs(x)-wild)/10,0,1)*trouble                                # far offline: some chance of trees (recovery) or a penalty
    off=(1-w)*off+w*(np.interp(r,d,rec)+wildcost)
    return np.where(on,np.interp(r*3,pf,pp),off)+1-np.interp(D,d,fw), on, r
def best(xy,**k):
    """Pick the distance this club is used for and the aim that cost least, the way a sensible golfer would."""
    o=min((lost(xy,D,a,**k)[0].mean(),D,a) for D in np.arange(185,226,3.) for a in np.arange(-12,13,3.)); return o
def rep(**k):
    b,D,a=best(np.array(P['now']),**k); l,on,r=lost(np.array(P['now']),D,a,**k); print(f'  pattern now: plays best as a {D:.0f} yd club, aimed {a:+.0f} yd. loses {b:.2f} strokes a shot vs tour average; on the green {100*on.mean():.0f}%; median finish {np.median(r):.0f} yd ({100*np.median(r)/D:.0f}% of the distance)')
    for s in P:
        if s in ('now','real 22'): continue
        # same hole distance: with more ball speed you simply club down, so judge it from 5% closer pattern = same distance, next club
        e=best(np.array(P[s]),**k) if s!='+5 mph ball speed' else None
        if e: 
            dd=lost(np.array(P[s]),D,e[2],**k)[0].mean() if abs(e[1]-D)>6 else e[0]
            boot=[]; rng=np.random.default_rng(0)
            print(f'    {s:34s} saves {10*(b-min(e[0],dd)):.2f} strokes per 10 shots')
print('22-shot example, tour values'); rep()
print('smaller green (12 yd radius), more sand'); rep(R=12.,sandshare=.3)
print('tight course: trouble starts 25 yd offline, half of those shots are in it'); rep(wild=25.,trouble=.5,wildcost=1.)
x=np.array(P['now']); r22=np.array(P['real 22'])
rng=np.random.default_rng(2); B=[]
for _ in range(400):
    i=rng.integers(0,len(r22),len(r22)); B.append(best(r22[i])[0])
print('from the real 22 alone: strokes lost per shot',round(best(r22)[0],2),' resampling range (95%)',np.round(np.percentile(B,[2.5,97.5]),2))
