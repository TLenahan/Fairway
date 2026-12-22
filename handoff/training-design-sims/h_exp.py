"""Experiment on fresh targets, final timetable. Baseline days 1-10: 3 game visits a day (3 new targets). After that: 1 new target a day Monday to Thursday (pairs Mon/Tue and Wed/Thu), none on Friday.
Each target: practised once under method A or B (coin flip inside each pair), tested by 2 cold balls on the next practice day. Score = log(mean |miss|).
Noise: ball-to-ball, per-visit .12, whole-day .12, target difficulty .15 (all log units), 6% of balls 2.2x as wild, Monday tests of Friday targets 10% worse."""
import numpy as np
from math import erf,sqrt
rng=np.random.default_rng(55); Phi=np.vectorize(lambda x:.5*(1+erf(x/sqrt(2)))); N=20000
def timetable(extra_per_day=1):
    day=[]; 
    for d in range(10): day+= [d]*3
    for d in range(10,60):
        if d%5!=4: day+=[d]*extra_per_day
    return np.array(day)
def exp(red,day,item=.15,tv=.12,td=.12,k=2,psd=.15,look=(10,20,30,40,60),monday=.10):
    n=len(day)//2*2; day=day[:n]; d=-np.log(1-red)
    c=rng.random((N,n//2))<.5; A=np.empty((N,n),bool); A[:,0::2]=c; A[:,1::2]=~c
    z=np.abs(rng.standard_normal((N,n,k))); z*=np.where(rng.random(z.shape)<.06,2.2,1.)
    D=td*rng.standard_normal((N,61)); wk=np.where(day%5==4,np.log(1+monday),0.)       # practised Friday -> tested Monday
    y=np.log(z.mean(2))+D[:,day+1]+wk+np.sqrt(tv**2+item**2)*rng.standard_normal((N,n))-d*A
    b=np.where(c,y[:,1::2]-y[:,0::2],y[:,0::2]-y[:,1::2]); m=np.arange(1,n//2+1); mean=np.cumsum(b,1)/m; raw=(np.cumsum(b*b,1)/m-mean**2)*m/np.maximum(m-1,1); pr=2*(.75/k+item**2+tv**2+td**2); s2=(raw*(m-1)+8*pr)/(m+7)
    pv=1/(1/psd**2+m/s2); pb=Phi(pv*m*mean/s2/np.sqrt(pv)); out=[]; done=np.zeros(N,int)
    for L in look:
        i=np.searchsorted(day[1::2],L-1,side='right')-1; done=np.where((done==0)&(pb[:,i]>=.975),1,np.where((done==0)&(pb[:,i]<=.025),-1,done)); out.append((L,i+1,100*np.mean(pb[:,i]>.5),100*np.mean(done==1),100*np.mean(done==-1)))
    return out
for lab,e in (('1 game visit a day after the baseline (Mon-Thu)',1),('2 game visits a day after the baseline (Mon-Thu)',2)):
    print(lab); day=timetable(e)
    for red in (0,.1,.2,.3,.4): print(f'  real difference {100*red:2.0f}%: '+'  '.join(f'day {L} ({p} pairs): leader right {a:.0f}%, proven {b:.0f}%, proven wrong {c:.0f}%' for L,p,a,b,c in exp(red,day)))
print('later experiments without the 3-a-day start: 1 a day Mon-Thu from day 1')
day=np.array([d for d in range(60) if d%5!=4])
for red in (0,.2,.3,.4): print(f'  real difference {100*red:2.0f}%: '+'  '.join(f'day {L} ({p} pairs): leader right {a:.0f}%, proven {b:.0f}%, wrong {c:.0f}%' for L,p,a,b,c in exp(red,day,look=(10,20,40,60))))
print('same, 2 a day Mon-Thu')
day=np.array([d for d in range(60) if d%5!=4 for _ in range(2)])
for red in (0,.2,.3,.4): print(f'  real difference {100*red:2.0f}%: '+'  '.join(f'day {L} ({p} pairs): leader right {a:.0f}%, proven {b:.0f}%, wrong {c:.0f}%' for L,p,a,b,c in exp(red,day,look=(10,20,40,60))))
print('\nwhy not test on the swing change itself: alternate the method by week on ONE skill that is improving (spread, halfway in 12 days, 30% total), compare next-morning readings')
def naive(red,weeks=8):
    # method B makes each practice day worth (1+red/(1-red))x; readings next morning; compare mean day-to-day change under A vs B days
    S=weeks*5; A=(np.arange(S)//5)%2==0; A=np.where(rng.random((N,1))<.5,A,~A); gain=np.where(A,1.,1/(1-red)); dose=np.cumsum(gain,1); lev=-.357*(1-2**(-dose/12.))
    Y=lev+np.sqrt(.17**2+.571/6)*rng.standard_normal((N,S)); dY=np.diff(np.concatenate([np.zeros((N,1)),Y],1),axis=1)
    a=np.where(A,dY,np.nan); b=np.where(~A,dY,np.nan); return 100*np.mean(np.nanmean(b,1)<np.nanmean(a,1))
for red in (.2,.4): print(f'  method really {100*red:.0f}% better: after 8 weeks the better one looks better in {naive(red):.0f}% of cases (50% = coin flip)')
