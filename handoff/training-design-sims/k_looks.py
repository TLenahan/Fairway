"""How much does looking every day inflate false alarms? A number that has NOT changed; 6 morning balls a day; day wobble 0.6 shot sds; 10 baseline days.
Check: '90% sure the last-5-morning average differs from baseline in the watched direction'. Looked at daily vs weekly over 20 and 60 practice days."""
import numpy as np
from math import erf,sqrt
rng=np.random.default_rng(11); N=40000; n=6
for tau in (.3,.6,1.0):
    v=tau**2+1/n; base=np.sqrt(v/10)*rng.standard_normal(N); Y=np.sqrt(v)*rng.standard_normal((N,60))
    c=np.cumsum(np.concatenate([np.zeros((N,1)),Y],1),1); m=(c[:,5:]-c[:,:-5])/5   # windows ending day 5..60
    z=(m-base[:,None])/np.sqrt(v/5+v/10); hit=z>1.2816
    out=[]
    for days in (20,60):
        k=days-4; daily=hit[:,:k].any(1).mean(); weekly=hit[:,:k][:,::5].any(1).mean(); out.append(f'{days} days: daily looks {100*daily:.0f}%, weekly looks {100*weekly:.0f}%')
    print(f'day wobble {tau}: single look {100*hit[:,0].mean():.0f}% | '+' | '.join(out))
