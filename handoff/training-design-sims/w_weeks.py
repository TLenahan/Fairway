"""Why not compare weeks on the swing change itself? One slowly improving skill (a spread, 30% tighter in the end, halfway in 12 practice days).
The better method teaches TWICE as fast as the poorer one (a very large difference). 8 morning balls a day, day wobble 0.15 log units, 40 practice days (8 weeks).
(a) methods alternate by day, compare next-day scores; (b) methods alternate in blocks of 5 (weeks), 10 or 20 days, compare the slopes of improvement under each."""
import numpy as np
rng=np.random.default_rng(4); N=20000; n=8; tau=.15; H=12; G=.357; S=40
def sim(order):
    x=np.cumsum(np.where(order,1.333,.667),1); lev=-G*(1-2**(-x/H))
    return np.log(np.abs(rng.standard_normal((N,S,n))).mean(2)*np.sqrt(np.pi/2))+lev+tau*rng.standard_normal((N,S))
first=rng.random((N,S//2))<.5; alt=np.empty((N,S),bool); alt[:,0::2]=first; alt[:,1::2]=~first
Y=sim(alt); a=np.where(alt,Y,np.nan); b=np.where(~alt,Y,np.nan)
print(f'alternate by day, compare next-day scores: the leader is the better method {100*np.mean(np.nanmean(b,1)>np.nanmean(a,1)):.0f}% of the time after 40 days (50% = a coin flip)')
for blk in (5,10,20):
    o=np.empty((N,S),bool); f=rng.random(N)<.5
    for k in range(S//blk): o[:,k*blk:(k+1)*blk]=(f if k%2==0 else ~f)[:,None]
    Y=sim(o); da=np.cumsum(o,1).astype(float); db=np.cumsum(~o,1).astype(float); X=np.stack([np.ones((N,S)),da,db],2)
    beta=np.linalg.solve(np.einsum('nsi,nsj->nij',X,X),np.einsum('nsi,ns->ni',X,Y)[...,None])[...,0]
    print(f'alternate in blocks of {blk:2d} days, compare slopes: the leader is the better method {100*np.mean(beta[:,1]<beta[:,2]):.0f}% of the time after 40 days')
