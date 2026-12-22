import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, model as M
rng=np.random.default_rng(303)
def q(v,w,p): o=np.argsort(v); c=np.cumsum(w[o]); return v[o][np.searchsorted(c,p*c[-1])]
def study(kind,h,Gt,td,tv,base=10,S=60,N=300):
    dose=np.maximum(0,np.arange(S+base)-base+1.); lev=-Gt*(1-2**(-dose/h)); Y=M.readings(kind,lev,td,tv,rng,N); p,drop,(gh,gg,gt,gp)=M.posterior(kind,Y,dose)
    for k in (0,10,20,40,60):
        r=[]
        for i in range(N):
            w=p[i,:,base-1+k]; use=w*(gg!=0); nxt=gg*(2**(-k/gh)-2**(-(k+10)/gh)); r.append((q(gh,use,.1),q(gh,use,.5),q(gh,use,.9),q(nxt,w,.1),q(nxt,w,.5),q(nxt,w,.9)))
        a=np.median(np.array(r),0); tr=Gt*(2**(-k/h)-2**(-(k+10)/h))
        print(f'   after {k:2d} focus days: halfway in {a[1]:.0f} days (80% range {a[0]:.0f} to {a[2]:.0f}) | next 10 days bring {a[4]:.2f} ({a[3]:.2f} to {a[5]:.2f}), truth {tr:.2f}')
for lab,kind,h,G,td,tv in (('SPREAD, true: 30% tighter, halfway in 12 days','spread',12,.357,.12,.12),('SPREAD, true: 30% tighter, halfway in 30 days','spread',30,.357,.12,.12),('SPREAD, true: 40% tighter, halfway in 6 days','spread',6,.511,.12,.12),('AVERAGE, true: moves 2 shot sds, halfway in 3 days','avg',3,2.,.42,.42),('AVERAGE, true: moves 2 shot sds, halfway in 12 days','avg',12,2.,.42,.42),('AVERAGE, true: moves 1 shot sd, halfway in 3 days','avg',3,1.,.42,.42)): print(lab); study(kind,h,G,td,tv)
