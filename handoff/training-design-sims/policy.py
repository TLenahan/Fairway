"""Which focus rule saves most strokes? Synthetic learners, 6 candidate skills, 5 sessions a week, one focus a session.
True learning: loss_j = w_j * exp(-G_j*(1-2^(-dose/H_j))), dose fades a little when a skill is left alone.
Every test ball measures every skill, so all six get a noisy reading each session. Strokes lost is itself misjudged by ~30%."""
import numpy as np
rng=np.random.default_rng(8)
H=np.array([3,5,8,12,18,27,40,60.]); G=np.array([0,.1,.2,.3,.45,.6,.8]); T=np.array([.1,.15,.2])
pG=np.array([.2,.15,.18,.18,.14,.1,.05])
cells=[(h,g,t) for h in H for g in G for t in T]; gh,gg,gt=map(np.array,zip(*cells)); K=len(gh)
def prior(medH): 
    a=np.exp(-.5*((np.log(gh)-np.log(medH))/.8)**2); b=pG[np.searchsorted(G,gg)]; p=a*b; return p/p.sum()
def run(policy,N=1500,M=6,S=60,base=5,n=8,review=10,fade=.004,sg_err=.3,margin=1.25,seed=1,known_class=True,minstay=10):
    r=np.random.default_rng(seed)
    cls=r.random((N,M))<.35                                            # 35% "shift the average" skills: quick; rest "tighten the spread": slow
    medH=np.where(cls,5.,16.); Ht=medH*np.exp(.7*r.standard_normal((N,M))); Gt=np.clip(np.where(cls,.5,.3)*np.exp(.6*r.standard_normal((N,M))),0,1.2)
    w=r.gamma(2.,.35,(N,M)); west=w*np.exp(sg_err*r.standard_normal((N,M)))
    tau=.15; day=lambda:tau*r.standard_normal((N,M))
    dose=np.zeros((N,M)); pr=np.where(cls[...,None],prior(5.)[None,None],prior(16.)[None,None]) if known_class else np.broadcast_to(prior(11.),(N,M,K)).copy()
    lp=np.log(pr+1e-12); sw=np.zeros((N,M,K)); swr=sw.copy(); swrr=sw.copy(); lw=sw.copy(); V=gt**2+.571/n
    foc=np.argmax(west,1) if policy!='fixed' else np.zeros(N,int); stay=np.zeros(N,int); sw_n=np.zeros(N); saved=[]; cum=np.zeros(N)
    edose=np.zeros((N,M))                                                # the estimator counts focus sessions; it does not know about fading
    for s in range(S+base):
        true=w*np.exp(-Gt*(1-2**(-dose/Ht))); cum+=(w-true).sum(1)
        m=np.abs(r.standard_normal((N,M,n))).mean(2)*np.sqrt(np.pi/2); Y=np.log(m)+np.log(true/w)+day()
        drop=gg*(1-2**(-edose[...,None]/gh)); rr=Y[...,None]+drop
        sw+=1/V; swr+=rr/V; swrr+=rr*rr/V; lw-=.5*np.log(V)
        if s>=base-1 and (s-base+1)%review==0:
            k=s-base+1
            if policy=='fixed': foc=np.full(N,min(k//20,M-1))
            elif policy=='rotate': pass
            else:
                ll=lp+lw-.5*(swrr-swr**2/sw)-.5*np.log(sw); ll-=ll.max(2,keepdims=True); p=np.exp(ll); p/=p.sum(2,keepdims=True)
                now=west*(p*np.exp(-drop)).sum(2)
                fut=1-np.exp(-gg*(2**(-edose[...,None]/gh)-2**(-(edose[...,None]+review)/gh)))
                if policy=='biggest': idx=now
                elif policy=='index': idx=now*(p*fut).sum(2)
                elif policy=='prior-index': idx=now*(pr*fut).sum(2)      # class knowledge only, never updated from this learner
                elif policy=='oracle': idx=true*(1-np.exp(-Gt*(2**(-dose/Ht)-2**(-(dose+review)/Ht))))
                best=idx.argmax(1); cur=idx[np.arange(N),foc]; go=(idx[np.arange(N),best]>margin*cur)|(k==0); sw_n+=go&(best!=foc); foc=np.where(go,best,foc)
        if s>=base-1:
            f=foc if policy!='rotate' else np.full(N,(s-base+1)%M)
            dose*=1-fade*2; dose[np.arange(N),f]+=1; edose[np.arange(N),f]+=1
    true=w*np.exp(-Gt*(1-2**(-dose/Ht))); return (w-true).sum(1).mean(), w.sum(1).mean(), sw_n.mean()
if __name__=='__main__':
    for S in (30,60,120):
        o=run('oracle',S=S)[0]; print(f'\n{S} focus sessions (~{S/5:.0f} weeks). Strokes lost at start {run("oracle",S=S)[1]:.2f}. Perfect knowledge saves {o:.2f}')
        for p in ('fixed','rotate','biggest','prior-index','index'):
            v=np.mean([run(p,S=S,seed=q)[0]/run('oracle',S=S,seed=q)[0] for q in (1,2,3)]); x=run(p,S=S)
            print(f'  {p:12s} saves {x[0]:.2f}  = {100*v:3.0f}% of perfect   switches {x[2]:.1f}')
        v=np.mean([run('index',S=S,seed=q,known_class=False)[0]/run('oracle',S=S,seed=q)[0] for q in (1,2,3)]); print(f'  index, no idea which skills are usually quick = {100*v:.0f}%')
