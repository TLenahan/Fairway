import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, model as M
from math import comb
rng=np.random.default_rng(202); Phi=M.Phi; n=6
def slip(kind,slipv,tau,keep=10,win=10,small=None,conf=.9,confirm=5,S=100,N=4000,every=5):
    v=tau**2+(.571 if kind=='spread' else 1.)/n; sd=np.sqrt(v); base=sd/np.sqrt(keep)*rng.standard_normal(N)
    Y=slipv+sd*rng.standard_normal((N,S)); cs=np.concatenate([np.zeros((N,1)),np.cumsum(Y,1)],1); flagged=np.full(N,-1); called=np.full(N,-1)
    for d in range(win,S+1,every):
        m=(cs[:,d]-cs[:,d-win])/win-base; s=np.sqrt(v/win+v/keep); hit=Phi((m-small)/s)>=conf
        ok=hit&(flagged>=0)&(d-flagged>=confirm)&(called<0); called[ok]=d; flagged=np.where(hit&(flagged<0),d,np.where(~hit,-1,flagged))
    return called
print('C) SLIP CHECK, 6 morning balls a day. spread: 90% sure at least 10% wider than when parked (last 10 mornings vs the 10 when parked), and the same again a week later')
for tau in (.17,.28):
    for nm,sl in (('nothing slipped',0.),('15% wider',.14),('30% wider',.262),('50% wider',.405)):
        c=slip('spread',sl,tau,small=.095); print(f'   day wobble {tau}: {nm:18s} called within 4 wk {100*np.mean((c>0)&(c<=20)):3.0f}%   8 wk {100*np.mean((c>0)&(c<=40)):3.0f}%   20 wk {100*np.mean(c>0):3.0f}%')
print('   average: 90% sure it has moved back by more than 0.3 shot sds (last 5 mornings), and again a week later')
for tau in (.3,.6,1.0):
    for nm,sl in (('nothing slipped',0.),('half a shot sd',.5),('1 shot sd',1.),('2 shot sds',2.)):
        c=slip('avg',sl,tau,win=5,small=.3); print(f'   day wobble {tau}: {nm:18s} 2 wk {100*np.mean((c>0)&(c<=10)):3.0f}%   4 wk {100*np.mean((c>0)&(c<=20)):3.0f}%   20 wk {100*np.mean(c>0):3.0f}%')
print('   one look only (no second look a week later), nothing slipped, 20 weeks: spread',round(100*np.mean(slip('spread',0.,.17,small=.095,confirm=0)>0)),'%  average',round(100*np.mean(slip('avg',0.,.6,win=5,small=.3,confirm=0)>0)),'%')
print('   weekly club (10 balls on Friday only): spread 30% wider, 20 weeks; window 4 Fridays vs 4 Fridays, confirmed next Friday')
def weekly(sl,tau=.17,nb=10,N=6000,S=20,keep=4,win=4):
    v=tau**2+.571/nb; sd=np.sqrt(v); base=sd/np.sqrt(keep)*rng.standard_normal(N); Y=sl+sd*rng.standard_normal((N,S)); cs=np.concatenate([np.zeros((N,1)),np.cumsum(Y,1)],1); fl=np.full(N,-1); ca=np.full(N,-1)
    for d in range(win,S+1):
        hit=Phi(((cs[:,d]-cs[:,d-win])/win-base-.095)/np.sqrt(v/win+v/keep))>=.9; ok=hit&(fl>=0)&(d-fl>=1)&(ca<0); ca[ok]=d; fl=np.where(hit&(fl<0),d,np.where(~hit,-1,fl))
    return 100*np.mean(ca>0)
print(f'      nothing slipped {weekly(0.):.0f}%   30% wider {weekly(.262):.0f}%   50% wider {weekly(.405):.0f}%')

print('\nD) BIG CHANGE on a 20-day trial. process number should move 2 shot sds (halfway in 3 days). outcome (typical miss) worse first by `dip`, recovering with halfway in 6 days. 10 baseline days')
N=20000
def trial(moves,end,dip=.35,rec=6,W=20,tp=.6,to=.17,base=10,want=2.):
    d=np.arange(1,W+1); proc=moves*(1-2**(-d/3.)); out=end+(dip-end)*2**(-d/rec) if moves else np.full(W,dip*.6)
    vp=tp**2+1/n; vo=to**2+.571/n; P0=np.sqrt(vp/base)*rng.standard_normal(N); O0=np.sqrt(vo/base)*rng.standard_normal(N)
    P=proc+np.sqrt(vp)*rng.standard_normal((N,W)); O=out+np.sqrt(vo)*rng.standard_normal((N,W))
    stop10=Phi((P[:,5:10].mean(1)-P0-.4*want)/np.sqrt(vp/5+vp/base))<.5
    mo=O[:,-5:].mean(1)-O0; bad=Phi(mo/np.sqrt(vo/5+vo/base))>.8; res=np.where(stop10,0,np.where(bad,1,2)); return [100*np.mean(res==k) for k in (0,1,2)]
for tp in (.6,1.0):
    print(f'   process day wobble {tp} shot sds:   % stopped at day 10 / % sent back at day 20 / % kept')
    for nm,mv,e in (('move happens, shots end 25% tighter',2.,-.29),('move happens, shots end 10% tighter',2.,-.105),('move happens, shots end the same',2.,0.),('move happens, shots end 20% wider',2.,.18),('move happens, shots end 35% wider',2.,.30),('move does not happen at all',0.,0.),('only a third of the move happens',.7,0.)):
        r=trial(mv,e,tp=tp); print(f'     {nm:38s} {r[0]:4.0f} {r[1]:4.0f} {r[2]:4.0f}')
print('   dip size check (move happens, shots end 25% tighter): kept % when the first-day dip is 20% / 35% / 60% worse: '+' / '.join(f'{trial(2.,-.29,dip=x)[2]:.0f}' for x in (.18,.30,.47)))
vo=.17**2+.571/n
for day in (5,10):
    mo=(-.29+(.35+.29)*2**(-np.arange(day-4,day+1)/6.)).mean(); z=mo+np.sqrt(vo/5+vo/10)*rng.standard_normal(N); print(f'   judged on days {day-4}-{day} instead: a change that ends 25% tighter looks worse than before in {100*np.mean(z>0):.0f}% of cases, "80% sure worse" in {100*np.mean(Phi(z/np.sqrt(vo/5+vo/10))>.8):.0f}%')

print('\nE) AUTOMATIC? 5 balls a week with a second task (or pressure) against that week\'s 30 plain morning balls')
for tot in (.6,1.0):
    td=tv=tot/np.sqrt(2)
    for lost in (0,.25,.5,1.):
        out=[]
        for weeks in (1,2,4,8):
            va=(1/5+td**2+tv**2)/weeks; vb=(1/30+td**2/5+tv**2*26/36/5)/weeks; a=-2*lost+np.sqrt(va)*rng.standard_normal(40000); b=np.sqrt(vb)*rng.standard_normal(40000); out.append(100*np.mean((a-b)/np.sqrt(va+vb)<-1.645))
        print(f'   average, change was 2 shot sds, wobble {tot}: loses {100*lost:3.0f}% under the task: flagged after 1/2/4/8 weekly tests '+' / '.join(f'{x:3.0f}%' for x in out))
for w in (1.,1.25,1.5,2.):
    out=[]
    for weeks in (1,2,4,8):
        nn=20000; z=lambda k,s:np.log(np.mean(np.abs(rng.standard_normal((nn,k)))*s,1))
        d=np.mean([z(5,w)+.17*rng.standard_normal(nn)-z(30,1.)-.17/np.sqrt(5)*rng.standard_normal(nn) for _ in range(weeks)],0); ref=np.sqrt((.571/5+.17**2+.571/30+.17**2/5)/weeks); out.append(100*np.mean((d+.04)/ref>1.645))
    print(f'   spread: misses {w:.2f}x as wide under the task: flagged after 1/2/4/8 weekly tests '+' / '.join(f'{x:3.0f}%' for x in out))
print('\nF) "CAN DO IT": at least half of 24 cued balls inside target +-1 shot sd')
for off,lab in ((0,'on target'),(.5,'a quarter short'),(1,'half way'),(1.5,'a quarter of the way'),(2,'has not moved')):
    p=float(Phi(1-off)-Phi(-1-off)); print(f'   {lab:22s} in window {100*p:.0f}%  passes {100*sum(comb(24,k)*p**k*(1-p)**(24-k) for k in range(12,25)):.0f}%')
print('   step 2, "turns up without the cue": mean of 10 first balls (2 a day over 5 days... or 3 a day) at least halfway (point estimate), change 2 sd, wobble .6')
for kept in (0,.25,.5,.75,1.):
    x=2*kept+np.sqrt(.6**2/4+1/10)*rng.standard_normal(40000); print(f'      really there {100*kept:3.0f}%: passes {100*np.mean(x>=1):3.0f}%')
