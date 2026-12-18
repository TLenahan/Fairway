"""Experiment on fresh targets, FINAL timetable: every practice day has 2 game visits = one pair of new targets (method A on one, B on the other, coin flip; which comes first also by coin flip).
Each target is tested by 2 cold balls at the start of the matching game visit on the next practice day. Score = log(mean |miss|). Day effects are shared inside a pair.
Noise (log units): ball-to-ball, per-visit .12, whole-day .12 (cancels), target difficulty .15, 6% of balls 2.2x as wild. Prior on the true difference: sd .15."""
import numpy as np
from math import erf,sqrt
rng=np.random.default_rng(77); Phi=np.vectorize(lambda x:.5*(1+erf(x/sqrt(2)))); N=40000
def exp(red,days=60,item=.15,tv=.12,k=2,psd=.15,look=(10,20,30,40,60),wild=.06):
    d=-np.log(1-red); n=days
    def score(): z=np.abs(rng.standard_normal((N,n,k))); z*=np.where(rng.random(z.shape)<wild,2.2,1.); return np.log(z.mean(2))+np.sqrt(tv**2+item**2)*rng.standard_normal((N,n))
    b=score()-(score()-d)                                  # A minus B: positive = B better
    m=np.arange(1,n+1); mean=np.cumsum(b,1)/m; raw=(np.cumsum(b*b,1)/m-mean**2)*m/np.maximum(m-1,1); pr=2*(.75/k+item**2+tv**2); s2=(raw*(m-1)+8*pr)/(m+7)
    pv=1/(1/psd**2+m/s2); pb=Phi(pv*m*mean/s2/np.sqrt(pv)); out=[]; done=np.zeros(N,int)
    for L in look:
        i=L-1; done=np.where((done==0)&(pb[:,i]>=.975),1,np.where((done==0)&(pb[:,i]<=.025),-1,done)); out.append((L,100*np.mean(pb[:,i]>.5),100*np.mean(done==1),100*np.mean(done==-1)))
    return out,np.sqrt(s2[:,-1].mean())
for red in (0,.05,.1,.2,.3,.4):
    o,sd=exp(red); print(f'real difference {100*red:2.0f}%: '+'  '.join(f'day {L}: leader right {a:.0f}%, proven {b:.0f}%, proven wrong {c:.1f}%' for L,a,b,c in o)+f'   (pair noise sd {sd:.2f})')
print('same with 4 test balls per target (two cold balls at the start of each of the next two days\' game visits)')
for red in (.1,.2,.3):
    o,sd=exp(red,k=4); print(f'real difference {100*red:2.0f}%: '+'  '.join(f'day {L}: leader right {a:.0f}%, proven {b:.0f}%' for L,a,b,c in o)+f'   (pair noise sd {sd:.2f})')
print('sign test alone (count of pairs won): smallest two-sided p with n pairs all one way: '+', '.join(f'{n}: {2*.5**n:.3f}' for n in (5,6,7,8,10)))
