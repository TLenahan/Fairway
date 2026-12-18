"""Step 3 for the small changes a target from the golfer's own good balls gives (half a spread), with the
10-ball check (11 morning balls). Same model and layout as r_steps.py. Also: the spread reading's noise when
misses are measured from the morning's own average, against the model's 0.571/n."""
import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, model as M
rng=np.random.default_rng(505); Phi=M.Phi; pc=lambda a:' / '.join(f'{x:3.0f}%' for x in a); base=10
S=60; d=np.arange(1,S+1); N=20000
def s3(agreed,kept,h,tot,W,conf,nb=11,n1=10,n2=1):
    td=tv=tot/np.sqrt(2); v=td**2+tv**2*(n1*n1+n2*n2)/nb**2+1/nb; lev=np.concatenate([np.zeros(base),kept*agreed*(1-2**(-d/h))]); Y=M.readings('avg',lev,td,tv,rng,N,n1=n1,n2=n2); b=Y[:,:base].mean(1)
    passed=np.zeros(N,bool); out={}
    for k in range(5,S+1,5):
        if k<W: out[k]=0.; continue
        x=Y[:,base+k-W:base+k].mean(1)-b; passed|=Phi((x-.5*agreed)/np.sqrt(v/W+v/10))>=conf; out[k]=100*passed.mean()
    return [out[k] for k in (10,15,20,30,40,60)]
print('STEP 3, last 10 mornings vs 10 baseline mornings, weekly looks from day 10, 11 morning balls. % passed by day 10/15/20/30/40/60')
for agreed in (.5,1.):
    for tot in (.3,.6,1.):
        for conf in (.9,.95):
            for nm,kept,h in (('all kept, halfway in 3 days',1.,3),('all kept, halfway in 8 days',1.,8),('half kept',.5,3),('nothing',0.,3)):
                print(f'  change {agreed} spreads, wobble {tot}, {int(conf*100)}% sure, {nm:28s}: '+pc(s3(agreed,kept,h,tot,10,conf)))
print('\nSPREAD READING NOISE (variance of the log reading, no wobble), misses from the true centre vs from the morning average, and with the sqrt(n/(n-1)) factor')
for n in (6,10,11):
    x=rng.standard_normal((400000,n)); a=np.log(np.abs(x).mean(1)); c=np.log(np.abs(x-x.mean(1,keepdims=True)).mean(1)*np.sqrt(n/(n-1)))
    print(f'  n={n:2d}: model 0.571/n = {.571/n:.3f}   true centre {a.var():.3f}   own average {c.var():.3f}   mean shift with the factor {c.mean()-a.mean():+.3f}')
