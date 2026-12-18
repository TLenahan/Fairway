"""Does protecting a change in progress cost much? Same simulated golfers and final layout as g_policy.py (6 morning balls, 10 baseline days, research-based speeds).
Variants of the switching rule at each 10-day review:
  plain      : switch when another focus is worth >= margin x the current one (g_policy.py rule)
  twice      : the same focus must lead by the margin at two reviews running before it takes over
  twice+done : as 'twice', except that when the current focus is nearly finished (expected gain over the next 10 days under `done`) one review is enough
Scored as % of what a picker who knows the truth saves on the same timetable, and number of switches."""
import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, policy as P, inspect
src=inspect.getsource(P.run)
src=src.replace("medH=np.where(cls,5.,16.)","medH=np.where(cls,5.,22.)").replace("np.exp(.7*r.standard_normal((N,M)))","np.exp(np.where(cls,1.0,.9)*r.standard_normal((N,M)))").replace("np.exp(.6*r.standard_normal((N,M)))","np.exp(.7*r.standard_normal((N,M)))")
src=src.replace("prior(16.)[None,None]","prior(22.)[None,None]").replace("prior(11.)","prior(14.)")
old="best=idx.argmax(1); cur=idx[np.arange(N),foc]; go=(idx[np.arange(N),best]>margin*cur)|(k==0); sw_n+=go&(best!=foc); foc=np.where(go,best,foc)"
assert old in src
new=("best=idx.argmax(1); cur=idx[np.arange(N),foc]; lead=(idx[np.arange(N),best]>margin*cur)\n"
"                if policy=='oracle' or mode=='plain': go=lead|(k==0)\n"
"                else:\n"
"                    fin=((p*fut).sum(2)[np.arange(N),foc]<done) if mode=='twice+done' else np.zeros(N,bool)\n"
"                    go=(lead&((pend==best)|fin))|(k==0); pend=np.where(lead,best,-1)\n"
"                sw_n+=go&(best!=foc); foc=np.where(go,best,foc)")
src=src.replace(old,new).replace("minstay=10):","minstay=10,mode='plain',done=.05):").replace("edose=np.zeros((N,M))","edose=np.zeros((N,M)); pend=np.full(N,-1)")
H=np.array([2,3,5,8,12,18,27,40,60,100.]); cells=[(h,g,t) for h in H for g in P.G for t in P.T]; gh,gg,gt=map(np.array,zip(*cells)); K=len(gh)
def prior(m): a=np.exp(-.5*((np.log(gh)-np.log(m))/.95)**2); p=a*P.pG[np.searchsorted(P.G,gg)]; return p/p.sum()
ns=dict(np=np,H=H,G=P.G,T=P.T,pG=P.pG,gh=gh,gg=gg,gt=gt,K=K,prior=prior); exec(src,ns); run=ns['run']
kw=dict(n=6,base=10,N=900)
for S_ in (60,120):
    o={q:run('oracle',S=S_,seed=q,**kw)[0] for q in (1,2,3)}
    print(f'\n{S_} practice days')
    for lab,k in (('plain, margin 1.25',dict(mode='plain',margin=1.25)),('plain, margin 2.0',dict(mode='plain',margin=2.0)),
                  ('leads twice, margin 1.25',dict(mode='twice',margin=1.25)),('leads twice, margin 1.25, one review if nearly finished (<5%)',dict(mode='twice+done',margin=1.25,done=.05)),
                  ('leads twice, margin 1.25, one review if nearly finished (<10%)',dict(mode='twice+done',margin=1.25,done=.10)),('leads twice, margin 1.0',dict(mode='twice',margin=1.0))):
        r=[run('index',S=S_,seed=q,**kw,**k) for q in o]
        print(f'  {lab:66s} {100*np.mean([r[i][0]/o[q] for i,q in enumerate(o)]):3.0f}% of perfect   switches {np.mean([x[2] for x in r]):.1f}')
    for e in (.3,.6):
        r1=[run('index',S=S_,seed=q,sg_err=e,**kw)[0]/o[q] for q in o]; r2=[run('index',S=S_,seed=q,sg_err=e,mode='twice+done',**kw)[0]/o[q] for q in o]
        print(f'  strokes misjudged by {int(e*100)}%: plain {100*np.mean(r1):.0f}%, leads twice (one review if nearly finished) {100*np.mean(r2):.0f}%')
