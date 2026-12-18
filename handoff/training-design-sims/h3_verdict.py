"""Verdicts of one experiment after a FIXED number of pairs (one pair of fresh wedge targets a day, 2 cold test balls per target next day).
Same noise model as h2_exp.py. Verdict from the chance that B is better: >=97.5% 'B better', 75-97.5% 'leaning B', 25-75% 'no clear difference', etc.
Also a plain sign-flip randomisation test on the pair differences (no prior), two-sided 5%."""
import numpy as np
from math import erf,sqrt
rng=np.random.default_rng(78); Phi=np.vectorize(lambda x:.5*(1+erf(x/sqrt(2)))); N=40000
def run(red,n,item=.15,tv=.12,k=2,psd=.15,wild=.06):
    d=-np.log(1-red)
    def score(): z=np.abs(rng.standard_normal((N,n,k))); z*=np.where(rng.random(z.shape)<wild,2.2,1.); return np.log(z.mean(2))+np.sqrt(tv**2+item**2)*rng.standard_normal((N,n))
    b=score()-(score()-d); mean=b.mean(1); raw=b.var(1,ddof=1); pr=2*(.75/k+item**2+tv**2); s2=(raw*(n-1)+8*pr)/(n+7)
    pv=1/(1/psd**2+n/s2); pb=Phi(pv*n*mean/s2/np.sqrt(pv))
    cat=[np.mean(pb>=.975),np.mean((pb>=.75)&(pb<.975)),np.mean((pb>.25)&(pb<.75)),np.mean((pb<=.25)&(pb>.025)),np.mean(pb<=.025)]
    # sign-flip test on a subsample
    M=3000; bb=b[:M]; obs=np.abs(bb.mean(1)); flips=rng.choice([-1.,1.],size=(400,1,n)); null=np.abs((bb[None]*flips).mean(2)); p=(null>=obs[None]).mean(0); sig=np.mean((p<.05)&(bb.mean(1)>0)); sigw=np.mean((p<.05)&(bb.mean(1)<0))
    est=np.exp(-pv*n*mean/s2)  # shrunk ratio
    return [100*c for c in cat],100*sig,100*sigw
for n in (10,20,40):
    print(f'--- {n} pairs ({n} practice days)')
    for red in (0,.1,.2,.3,.4):
        c,sig,sigw=run(red,n); print(f'  real difference {100*red:2.0f}%: B better {c[0]:3.0f}% | leaning B {c[1]:3.0f}% | no clear difference {c[2]:3.0f}% | leaning A {c[3]:3.0f}% | A better {c[4]:4.1f}%   || plain randomisation test p<.05: right {sig:3.0f}%, wrong {sigw:.1f}%')
