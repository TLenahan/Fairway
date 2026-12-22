import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, model as M
rng=np.random.default_rng(101); base=10; S=60; N=1200
dose=np.maximum(0,np.arange(S+base)-base+1.)
print('A) SPREAD. "improved" = 90% sure the pattern is at least 10% tighter. looked at once a week (every 5 practice days). 10 baseline days, 6 morning balls a day')
for td,tv in ((.12,.12),(.2,.2)):
    print(f' whole-day sd {td}, per-visit sd {tv} (log units)')
    for nm,h,G in (('nothing learned',None,0.),('20% tighter, halfway in 12 days',12,.223),('30% tighter, halfway in 12 days',12,.357),('30% tighter, halfway in 30 days',30,.357),('40% tighter, halfway in 6 days',6,.511)):
        lev=-G*(1-2**(-dose/h)) if h else np.zeros(S+base); Y=M.readings('spread',lev,td,tv,rng,N); p,drop,_=M.posterior('spread',Y,dose)
        pi=np.einsum('nks,ks->ns',p,(drop>=.105).astype(float)); looks=[base-1+k for k in range(5,S+1,5)]; ever=np.maximum.accumulate(pi[:,looks]>=.9,axis=1)
        print(f'   {nm:34s} called by day 10/20/30/40/60: '+' / '.join(f'{100*ever[:,i].mean():3.0f}%' for i in (1,3,5,7,11)))
print('\nB) AVERAGE, step 3 gate: mean of the last W mornings minus the 10-day baseline; pass = 90% sure at least half the agreed change is there (day sd known from baseline)')
N2=40000
for tot in (.3,.6,1.0):
    td=tv=tot/np.sqrt(2); v=td**2+tv**2*26/36+1/6
    for agreed in (1.,2.):
        out=[]
        for kept in (0.,.5,1.):
            r=[]
            for W in (5,10,15):
                x=kept*agreed+np.sqrt(v/W)*rng.standard_normal(N2)-np.sqrt(v/10)*rng.standard_normal(N2); r.append(100*np.mean(M.Phi((x-.5*agreed)/np.sqrt(v/W+v/10))>=.9))
            out.append(f'kept {100*kept:3.0f}%: '+'/'.join(f'{q:3.0f}' for q in r))
        print(f'   visit-to-visit wobble {tot} shot sds, agreed change {agreed:.0f} sd | pass % with 5/10/15 mornings | '+' | '.join(out))
print('\nB2) AVERAGE while it is being learned: weekly look at the last 5 mornings. % passed step 3 by day 5/10/15/20')
for tot in (.3,.6,1.0):
    td=tv=tot/np.sqrt(2)
    for agreed in (1.,2.):
        for h in (3,8):
            d=np.arange(1,21); lev=np.concatenate([np.zeros(base),agreed*(1-2**(-d/h))]); Y=M.readings('avg',lev,td,tv,rng,8000); v=td**2+tv**2*26/36+1/6
            b=Y[:,:base].mean(1); res=[]; passed=np.zeros(8000,bool)
            for k in (5,10,15,20):
                x=Y[:,base+k-5:base+k].mean(1)-b; passed|=M.Phi((x-.5*agreed)/np.sqrt(v/5+v/10))>=.9; res.append(100*passed.mean())
            print(f'   wobble {tot}, agreed {agreed:.0f} sd, halfway in {h} days: '+' / '.join(f'{q:3.0f}%' for q in res))
print('\nB3) AVERAGE, false pass when nothing moved, weekly looks over 20 days (5-morning window):')
for tot in (.3,.6,1.0):
    td=tv=tot/np.sqrt(2); Y=M.readings('avg',np.zeros(base+20),td,tv,rng,20000); v=td**2+tv**2*26/36+1/6; b=Y[:,:base].mean(1); passed=np.zeros(20000,bool)
    for k in (5,10,15,20): passed|=M.Phi((Y[:,base+k-5:base+k].mean(1)-b-.5)/np.sqrt(v/5+v/10))>=.9
    print(f'   wobble {tot}: agreed 1 sd, nothing moved: {100*passed.mean():.1f}%')
