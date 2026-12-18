"""Final measurement layout: 6 uncued balls a day hit before any practice = 5 in the check visit + ball 1 of the first work visit.
Day wobble = whole-day part + per-visit part. Readings: average skills = mean of the 6; spread skills = log(mean |miss|)."""
import numpy as np
from math import erf,sqrt
Phi=np.vectorize(lambda x:.5*(1+erf(x/sqrt(2))))
H=np.array([1,2,3,5,8,12,18,27,40,60,100.])
def grid(kind):
    if kind=='spread': G=np.array([0,.1,.2,.3,.45,.6,.8]); pG=np.array([.22,.15,.17,.17,.14,.1,.05]); T=np.array([.1,.15,.2,.3]); pT=np.array([.25,.35,.25,.15]); med,sd=22,.95
    else: G=np.array([-.5,0,.5,1.,1.5,2.,2.5,3.]); pG=np.array([.05,.2,.15,.17,.15,.14,.09,.05]); T=np.array([.2,.4,.6,.8,1.1]); pT=np.array([.2,.3,.25,.15,.1]); med,sd=5,1.0
    pH=np.exp(-.5*((np.log(H)-np.log(med))/sd)**2); pH/=pH.sum()
    g=[(h,G_,t,a*b*c) for h,a in zip(H,pH) for G_,b in zip(G,pG) for t,c in zip(T,pT)]; return map(np.array,zip(*g))
def readings(kind,level,td,tv,rng,N,n1=5,n2=1):
    """level: array of true level per day (spread: log units, negative = tighter; average: shot sds). returns N x days"""
    S=len(level); D=td*rng.standard_normal((N,S,1)); v=tv*rng.standard_normal((N,S,2)); n=n1+n2
    if kind=='spread':
        a=np.exp(D+v[...,:1])*np.abs(rng.standard_normal((N,S,n1))); b=np.exp(D+v[...,1:])*np.abs(rng.standard_normal((N,S,n2)))
        return np.log(np.concatenate([a,b],2).mean(2)*np.sqrt(np.pi/2))+level
    return level+D[...,0]+(n1*v[...,0]+n2*v[...,1])/n+rng.standard_normal((N,S,n)).mean(2)
def posterior(kind,Y,dose,n=6):
    """Y: N x S readings (lower = better for spread; for averages a gain shows as Y falling by G). returns p (N x K x S), drop (K x S), grid"""
    gh,gg,gt,gp=grid(kind); s0=(.571 if kind=='spread' else 1.)/n
    f=1-2**(-dose[None,:]/gh[:,None]); drop=gg[:,None]*f; V=gt[:,None]**2+s0; W=1/V*np.ones_like(drop)
    r=Y[:,None,:]+drop[None]; sw=np.cumsum(W,1)[None]; swr=np.cumsum(W[None]*r,2); swrr=np.cumsum(W[None]*r*r,2)
    ll=-.5*(swrr-swr**2/sw)+.5*np.cumsum(np.log(W),1)[None]-.5*np.log(sw)+np.log(gp)[None,:,None]
    ll-=ll.max(1,keepdims=True); p=np.exp(ll); p/=p.sum(1,keepdims=True); return p,drop,(gh,gg,gt,gp)
