"""Focus rules with the final layout: 6 morning balls a day, 10 baseline days. Learning speeds from the research notes (averages halfway in ~5 days, spreads ~22, wide)."""
import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, policy as P, inspect
src=inspect.getsource(P.run)
src=src.replace("medH=np.where(cls,5.,16.)","medH=np.where(cls,5.,22.)").replace("np.exp(.7*r.standard_normal((N,M)))","np.exp(np.where(cls,1.0,.9)*r.standard_normal((N,M)))").replace("np.exp(.6*r.standard_normal((N,M)))","np.exp(.7*r.standard_normal((N,M)))")
src=src.replace("prior(16.)[None,None]","prior(22.)[None,None]").replace("prior(11.)","prior(14.)")
H=np.array([2,3,5,8,12,18,27,40,60,100.]); cells=[(h,g,t) for h in H for g in P.G for t in P.T]; gh,gg,gt=map(np.array,zip(*cells)); K=len(gh)
def prior(m): a=np.exp(-.5*((np.log(gh)-np.log(m))/.95)**2); p=a*P.pG[np.searchsorted(P.G,gg)]; return p/p.sum()
ns=dict(np=np,H=H,G=P.G,T=P.T,pG=P.pG,gh=gh,gg=gg,gt=gt,K=K,prior=prior); exec(src,ns); run=ns['run']
kw=dict(n=6,base=10,N=900)
names={'fixed':'fixed order, 20 days each','rotate':'a different skill every day','biggest':'always the biggest weakness','prior-index':'strokes x usual speed for that kind of skill','index':'strokes x usual speed, updated with his own data'}
for S_ in (30,60,120):
    o={q:run('oracle',S=S_,seed=q,**kw) for q in (1,2,3)}; print(f'\n{S_} practice days: perfect knowledge saves {np.mean([o[q][0] for q in o]):.2f} of {o[1][1]:.2f} strokes lost')
    for p in names: r=[run(p,S=S_,seed=q,**kw) for q in o]; print(f'  {names[p]:52s} {100*np.mean([r[i][0]/o[q][0] for i,q in enumerate(o)]):3.0f}%   switches {r[0][2]:.1f}')
    r=[run('index',S=S_,seed=q,known_class=False,**kw) for q in o]; print(f'  {"strokes x his own data only (no usual speeds)":52s} {100*np.mean([r[i][0]/o[q][0] for i,q in enumerate(o)]):3.0f}%')
o60={q:run('oracle',S=60,seed=q,**kw)[0] for q in (1,2,3)}
print('\nswitching margin (60 days): '+'  '.join(f'{m}: {100*np.mean([run("index",S=60,seed=q,margin=m,**kw)[0]/o60[q] for q in o60]):.0f}% ({run("index",S=60,seed=1,margin=m,**kw)[2]:.1f} switches)' for m in (1.0,1.25,1.5,2.0)))
print('review every (60 days): '+'  '.join(f'{rv} days: {100*np.mean([run("index",S=60,seed=q,review=rv,**kw)[0]/run("oracle",S=60,seed=q,review=rv,**kw)[0] for q in o60]):.0f}% of a perfect picker on the same timetable, saves {np.mean([run("index",S=60,seed=q,review=rv,**kw)[0] for q in o60]):.3f}' for rv in (5,10,15,20)))
print('strokes misjudged by (60 days): '+'  '.join(f'{int(e*100)}%: {100*np.mean([run("prior-index",S=60,seed=q,sg_err=e,**kw)[0]/o60[q] for q in o60]):.0f}%' for e in (.15,.3,.6,1.0)))
print('parked skills fade faster (60 days, x5 fade): '+'  '.join(f'{p}: {100*np.mean([run(p,S=60,seed=q,fade=.02,**kw)[0]/run("oracle",S=60,seed=q,fade=.02,**kw)[0] for q in o60]):.0f}%' for p in ('fixed','rotate','biggest','prior-index','index')))
