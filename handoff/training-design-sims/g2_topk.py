"""One focus or the best two or three side by side (practice split evenly)? Final layout (6 morning balls, 10 baseline days), research-based speeds."""
import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, policy as P, model as M
H=np.array([2,3,5,8,12,18,27,40,60,100.]); cells=[(h,g,t) for h in H for g in P.G for t in P.T]; gh,gg,gt=map(np.array,zip(*cells)); K=len(gh)
def prior(m): a=np.exp(-.5*((np.log(gh)-np.log(m))/.95)**2); p=a*P.pG[np.searchsorted(P.G,gg)]; return p/p.sum()
def run(k,S=60,N=900,M_=6,base=10,n=6,review=10,fade=.004,sg_err=.3,margin=1.25,seed=1,cost=0.,spread=1.,oracle=False):
    r=np.random.default_rng(seed)
    cls=r.random((N,M_))<.35; medH=np.where(cls,5.,22.); Ht=medH*np.exp(np.where(cls,1.0,.9)*r.standard_normal((N,M_))); Gt=np.clip(np.where(cls,.5,.3)*np.exp(.7*r.standard_normal((N,M_))),0,1.2)
    w=r.gamma(2.,.35,(N,M_)); west=w*np.exp(sg_err*r.standard_normal((N,M_))); tau=.15
    lp=np.log(np.where(cls[...,None],prior(5.)[None,None],prior(22.)[None,None])+1e-12); sw=np.zeros((N,M_,K)); swr=sw.copy(); swrr=sw.copy(); lw=sw.copy(); V=gt**2+.571/n
    dose=np.zeros((N,M_)); ed=dose.copy(); foc=np.zeros((N,M_))
    for s in range(S+base):
        true=w*np.exp(-Gt*(1-2**(-dose/Ht))); Y=np.log(np.abs(r.standard_normal((N,M_,n))).mean(2)*np.sqrt(np.pi/2))+np.log(true/w)+tau*r.standard_normal((N,M_))
        drop=gg*(1-2**(-ed[...,None]/gh)); rr=Y[...,None]+drop; sw+=1/V; swr+=rr/V; swrr+=rr*rr/V; lw-=.5*np.log(V)
        if s>=base-1 and (s-base+1)%review==0:
            ll=lp+lw-.5*(swrr-swr**2/sw)-.5*np.log(sw); ll-=ll.max(2,keepdims=True); p=np.exp(ll); p/=p.sum(2,keepdims=True)
            idx=west*(p*np.exp(-drop)).sum(2)*(p*(1-np.exp(-gg*(2**(-ed[...,None]/gh)-2**(-(ed[...,None]+review/k)/gh))))).sum(2)
            if oracle: idx=true*(1-np.exp(-Gt*(2**(-dose/Ht)-2**(-(dose+review/k)/Ht))))
            score=idx*np.where(foc>0,margin,1.); top=np.argsort(-score,1)[:,:k]; foc=np.zeros((N,M_)); np.put_along_axis(foc,top,1./k,1)
        if s>=base-1: dose*=1-2*fade; dose+=foc*(1-(cost if k>1 else 0))*(spread if k>1 else 1.); ed+=foc
    true=w*np.exp(-Gt*(1-2**(-dose/Ht))); return (w-true).sum(1).mean()
def line(lab,S,**kw):
    o=np.mean([run(1,S=S,seed=q,oracle=True) for q in (1,2,3)]); print(f'{lab:64s} '+'  '.join(f'{k} at once {100*np.mean([run(k,S=S,seed=q,**kw) for q in (1,2,3)])/o:3.0f}%' for k in (1,2,3)))
for S_ in (15,30,60,120): line(f'{S_} practice days, changes do not disturb each other',S_)
for c in (.1,.2,.3): line(f'60 days, {int(c*100)}% of practice wasted when mixed',60,cost=c)
line('60 days, mixing makes each ball worth 20% more',60,spread=1.2)
rng=np.random.default_rng(404); base=10; S=60; N=1200
print('time to proof (spread, weekly looks) when practice is split:')
for nm,h,G in (('30% tighter, halfway in 12 days of full practice',12,.357),('40% tighter, halfway in 6',6,.511)):
    for k in (1,2,3):
        dose=np.maximum(0,np.arange(S+base)-base+1.)/k; Y=M.readings('spread',-G*(1-2**(-dose/h)),.12,.12,rng,N); p,drop,_=M.posterior('spread',Y,dose)
        pi=np.einsum('nks,ks->ns',p,(drop>=.105).astype(float)); looks=[base-1+q for q in range(5,S+1,5)]; ever=np.maximum.accumulate(pi[:,looks]>=.9,axis=1)
        print(f'   {nm:48s} split over {k}: proven by day 20/30/40/60: '+' / '.join(f'{100*ever[:,i].mean():3.0f}%' for i in (3,5,7,11)))
print('time to pass step 3 (average, 2 sd agreed, halfway in 3 days of full practice, wobble .6) when split:')
for k in (1,2,3):
    d=np.arange(1,31)/k; lev=np.concatenate([np.zeros(base),2*(1-2**(-d/3.))]); td=tv=.6/np.sqrt(2); Y=M.readings('avg',lev,td,tv,rng,8000); v=td**2+tv**2*26/36+1/6; b=Y[:,:base].mean(1); passed=np.zeros(8000,bool); res=[]
    for q in (5,10,15,20,25,30): passed|=M.Phi((Y[:,base+q-5:base+q].mean(1)-b-1.)/np.sqrt(v/5+v/10))>=.9; res.append(100*passed.mean())
    print(f'   split over {k}: passed by day 5/10/15/20/25/30: '+' / '.join(f'{x:3.0f}%' for x in res))
