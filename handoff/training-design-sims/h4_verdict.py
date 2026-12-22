"""Combined verdict of one experiment at ONE fixed look (no peeking). One pair of fresh wedge targets a day; 2 cold test balls per target the next practice day.
Verdict: 'proven' = pre-set sign-flip randomisation test on the pair differences, two-sided 5%. Otherwise 'leaning' = chance the option is better >= 75%
(sceptical starting guess: true difference sd .15 in log units), otherwise 'no clear difference'. Noise as in h2_exp.py."""
import numpy as np
from math import erf,sqrt
rng=np.random.default_rng(79); Phi=np.vectorize(lambda x:.5*(1+erf(x/sqrt(2)))); N=6000
def run(red,n,item=.15,tv=.12,k=2,psd=.15,wild=.06):
    d=-np.log(1-red)
    def score(): z=np.abs(rng.standard_normal((N,n,k))); z*=np.where(rng.random(z.shape)<wild,2.2,1.); return np.log(z.mean(2))+np.sqrt(tv**2+item**2)*rng.standard_normal((N,n))
    b=score()-(score()-d); mean=b.mean(1); raw=b.var(1,ddof=1); pr=2*(.75/k+item**2+tv**2); s2=(raw*(n-1)+8*pr)/(n+7)
    pv=1/(1/psd**2+n/s2); pb=Phi(pv*n*mean/s2/np.sqrt(pv))
    flips=rng.choice([-1.,1.],size=(1000,1,n)); p=np.zeros(N)
    for i in range(0,N,500): bb=b[i:i+500]; p[i:i+500]=(np.abs((bb[None]*flips).mean(2))>=np.abs(bb.mean(1))[None]-1e-12).mean(0)
    sig=p<.05; right=mean>0
    v=[np.mean(sig&right),np.mean(~sig&(pb>=.75)),np.mean(~sig&(pb>.25)&(pb<.75)),np.mean(~sig&(pb<=.25)),np.mean(sig&~right)]
    return [100*x for x in v], 100*np.mean(pb>.5)
for k in (2,3):
  for n in (20,40):
    print(f'--- {n} pairs, {k} test balls per target')
    for red in (0,.1,.2,.3,.4):
        v,lead=run(red,n,k=k); print(f'  real difference {100*red:2.0f}%: proven right {v[0]:3.0f}% | leaning right {v[1]:3.0f}% | no clear difference {v[2]:3.0f}% | leaning wrong {v[3]:3.0f}% | proven wrong {v[4]:4.1f}%   (leader right {lead:.0f}%)')
