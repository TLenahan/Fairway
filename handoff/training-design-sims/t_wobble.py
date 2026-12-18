"""Step 3 when the day-to-day wobble is NOT known but estimated from the 10 baseline mornings.
Nothing has changed. Agreed change 2 spreads (last 5 mornings) or 1 spread (last 10 mornings). 6 morning balls a day. Weekly looks.
Pass = 90% sure at least half the agreed change is there. 'known' uses the true day variance; 'estimated' plugs in the variance of the 10 baseline mornings;
'estimated, cautious' also uses the wider t allowance for 9 degrees of freedom (1.383 instead of 1.2816). False passes by day 20 / 60."""
import numpy as np
rng=np.random.default_rng(17); N=200000
for tau in (.3,.6,1.0):
    v=tau**2+1/6
    for agreed,win in ((2.,5),(1.,10)):
        B=np.sqrt(v)*rng.standard_normal((N,10)); base=B.mean(1); vhat=B.var(1,ddof=1)
        Y=np.sqrt(v)*rng.standard_normal((N,60)); c=np.cumsum(np.concatenate([np.zeros((N,1)),Y],1),1); m=(c[:,win:]-c[:,:-win])/win   # windows ending day win..60
        d=m-base[:,None]-.5*agreed; looks=[i for i in range(0,61-win) if (i+win)%5==0]
        out=[]
        for name,var,q in (('known',np.full(N,v),1.2816),('estimated',vhat,1.2816),('estimated, cautious',vhat,1.383)):
            hit=d[:,looks]/np.sqrt(var*(1/win+1/10))[:,None]>q; days=np.array(looks)+win
            out.append(f'{name}: {100*hit[:,days<=20].any(1).mean():.1f}% / {100*hit.any(1).mean():.1f}%')
        print(f'wobble {tau}, agreed change {agreed:.0f} spreads (last {win} mornings): '+' | '.join(out))
