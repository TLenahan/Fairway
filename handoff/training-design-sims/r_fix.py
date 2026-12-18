"""Re-runs asked for by the independent numbers review. Same model and layout as the other final/ scripts (6 morning balls, 10 baseline days).
1 step 1 (new rule: cued balls past halfway)   2 step 2   3 step 3 rule variants with weekly looks   4 pattern rows at the usual speed
5 slip check with and without the second look, and a club checked twice a week   6 second-task test with planned looks   7 big-change trial at other speeds   8 share of the gain expected in 10 days"""
import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, model as M
rng=np.random.default_rng(303); Phi=M.Phi; n=6; pc=lambda a:' / '.join(f'{x:3.0f}%' for x in a)
print('1) STEP 1, new rule: at least 12 of the 24 cued balls are past halfway to the target. 2 days x 3 visits x 4 balls. Rows: how much of the change is really there with the cue')
def step1(agreed,there,tot,N=40000):
    td=tv=tot/np.sqrt(2); x=there*agreed+td*rng.standard_normal((N,2,1,1))+tv*rng.standard_normal((N,2,3,1))+rng.standard_normal((N,2,3,4)); return 100*np.mean((x>.5*agreed).sum((1,2,3))>=12)
for agreed in (2.,1.):
    for tot in (.3,.6,1.0): print(f'   change {agreed:.0f} spreads, wobble {tot}: all / three quarters / half / a quarter / none of it there: '+pc([step1(agreed,t,tot) for t in (1,.75,.5,.25,0)]))
print('   old rule for comparison (12 of 24 inside target +-1 spread), change 1 spread, wobble .6: all / half / none: '+pc([100*np.mean(((np.abs((t-1)*1.+.424*rng.standard_normal((40000,2,1,1))+.424*rng.standard_normal((40000,2,3,1))+rng.standard_normal((40000,2,3,4)))<1).sum((1,2,3)))>=12) for t in (1,.5,0)]))
print('\n2) STEP 2: mean of 10 uncued first balls (2 a day for 5 days, each in a different visit) is at least halfway to the target')
def step2(agreed,there,tot,N=40000):
    td=tv=tot/np.sqrt(2); x=(there*agreed+td*rng.standard_normal((N,5,1))+tv*rng.standard_normal((N,5,2))+rng.standard_normal((N,5,2))).mean((1,2)); return 100*np.mean(x>=.5*agreed)
for agreed in (2.,1.):
    for tot in (.3,.6,1.0): print(f'   change {agreed:.0f} spreads, wobble {tot}: all / three quarters / half / a quarter / none there: '+pc([step2(agreed,t,tot) for t in (1,.75,.5,.25,0)]))
print('\n3) STEP 3 while the change is being learned, weekly looks. Pass = 90% sure at least half the agreed change is there. % passed by day 10/15/20/30/40/60')
base=10; S=60; N=12000; d=np.arange(1,S+1)
def s3(agreed,kept,h,tot,rule):
    td=tv=tot/np.sqrt(2); v=td**2+tv**2*26/36+1/6; lev=np.concatenate([np.zeros(base),kept*agreed*(1-2**(-d/h))]); Y=M.readings('avg',lev,td,tv,rng,N); b=Y[:,:base].mean(1)
    if rule=='adapt':
        W=15
        for w in (5,10,15):
            if float(Phi(.5*agreed/np.sqrt(v/w+v/10)-1.2816))>=.9: W=w; break
    else: W={'W5':5,'W10':10,'W5x2':5}[rule]
    passed=np.zeros(N,bool); prev=np.zeros(N,bool); out={}
    for k in range(5,S+1,5):
        w=min(W,k) if rule!='adapt' else W
        if k<w: out[k]=0.; continue
        x=Y[:,base+k-w:base+k].mean(1)-b; hit=Phi((x-.5*agreed)/np.sqrt(v/w+v/10))>=.9
        passed|=(hit&prev) if rule=='W5x2' else hit; prev=hit; out[k]=100*passed.mean()
    return [out[k] for k in (10,15,20,30,40,60)]
for rule,lab in (('W5','last 5 mornings'),('W10','last 10 mornings'),('W5x2','last 5 mornings, passed at two looks running'),('adapt','shortest window that gives a full change a 90% chance, else 15')):
    print(f'  rule: {lab}')
    for tot in (.6,):
        for agreed in (2.,1.):
            for nm,kept,h in (('all kept, halfway in 3 days',1.,3),('all kept, halfway in 8 days',1.,8),('half kept, halfway in 3 days',.5,3),('a quarter kept',.25,3),('nothing',0.,3)):
                print(f'     wobble {tot}, change {agreed:.0f} spreads, {nm:30s}: '+pc(s3(agreed,kept,h,tot,rule)))
print('  wobble 0.3 and 1.0, rule "last 5 mornings", all kept, halfway in 3 days / nothing:')
for tot in (.3,1.0):
    for agreed in (2.,1.): print(f'     wobble {tot}, change {agreed:.0f} spreads: kept '+pc(s3(agreed,1.,3,tot,'W5'))+'   nothing '+pc(s3(agreed,0.,3,tot,'W5')))
print('\n4) PATTERN rows at the usual speed. "improved" = 90% sure at least 10% tighter, weekly looks. By day 10/20/30/40/60')
S2=60; dose=np.maximum(0,np.arange(S2+base)-base+1.)
for td,tv in ((.12,.12),):
    for nm,h,G in (('30% tighter, halfway in 12 days (check)',12,.357),('20% tighter, halfway in 22 days',22,.223),('30% tighter, halfway in 22 days',22,.357),('40% tighter, halfway in 22 days',22,.511),('40% tighter, halfway in 12 days',12,.511)):
        acc=[]
        for rep in range(3):
            lev=-G*(1-2**(-dose/h)); Y=M.readings('spread',lev,td,tv,rng,1200); p,drop,_=M.posterior('spread',Y,dose)
            pi=np.einsum('nks,ks->ns',p,(drop>=.105).astype(float)); looks=[base-1+k for k in range(5,S2+1,5)]; ever=np.maximum.accumulate(pi[:,looks]>=.9,axis=1); acc.append([100*ever[:,i].mean() for i in (1,3,5,7,11)])
        print(f'   {nm:42s}: '+pc(np.mean(acc,0)))
print('\n5) SLIP CHECK, false alarms when nothing slipped, with the second look a week later and without it')
def slip(kind,slipv,tau,keep=10,win=10,small=None,conf=.9,confirm=5,S=100,N=8000,every=5,nb=6):
    v=tau**2+(.571 if kind=='spread' else 1.)/nb; sd=np.sqrt(v); b=sd/np.sqrt(keep)*rng.standard_normal(N)
    Y=slipv+sd*rng.standard_normal((N,S)); cs=np.concatenate([np.zeros((N,1)),np.cumsum(Y,1)],1); flagged=np.full(N,-1); called=np.full(N,-1)
    for dd in range(win,S+1,every):
        m=(cs[:,dd]-cs[:,dd-win])/win-b; s=np.sqrt(v/win+v/keep); hit=Phi((m-small)/s)>=conf
        ok=(hit if confirm==0 else hit&(flagged>=0)&(dd-flagged>=confirm))&(called<0); called[ok]=dd; flagged=np.where(hit&(flagged<0),dd,np.where(~hit,-1,flagged))
    return called
f=lambda c,w:100*np.mean((c>0)&(c<=w))
for nm,kw in (('spread, day wobble .17',dict(kind='spread',tau=.17,small=.095)),('spread, day wobble .28',dict(kind='spread',tau=.28,small=.095)),('average, wobble .3',dict(kind='avg',tau=.3,win=5,small=.3)),('average, wobble .6',dict(kind='avg',tau=.6,win=5,small=.3)),('average, wobble 1.0',dict(kind='avg',tau=1.,win=5,small=.3))):
    a=slip(slipv=0.,**kw); b0=slip(slipv=0.,confirm=0,**kw); print(f'   {nm:24s} nothing slipped, called within 4 / 20 weeks: two looks {f(a,20):.0f}% / {f(a,100):.0f}%   one look {f(b0,20):.0f}% / {f(b0,100):.0f}%')
print('   average on a club checked twice a week (5 balls each time): last 4 checks against the 10 mornings at parking; 90% sure back by more than 0.3 spreads, and again a week later. Called within 4 / 8 / 20 weeks')
def twice(sl,tot,N=8000,S=40):
    td=tv=tot/np.sqrt(2); v5=td**2+tv**2+1/5; v6=td**2+tv**2*26/36+1/6; b=np.sqrt(v6/10)*rng.standard_normal(N); Y=sl+np.sqrt(v5)*rng.standard_normal((N,S)); cs=np.concatenate([np.zeros((N,1)),np.cumsum(Y,1)],1); fl=np.full(N,-1); ca=np.full(N,-1)
    for k in range(4,S+1,2):
        hit=Phi(((cs[:,k]-cs[:,k-4])/4-b-.3)/np.sqrt(v5/4+v6/10))>=.9; ok=hit&(fl>=0)&(k-fl>=2)&(ca<0); ca[ok]=k; fl=np.where(hit&(fl<0),k,np.where(~hit,-1,fl))
    return [100*np.mean((ca>0)&(ca<=w)) for w in (8,16,40)]
for tot in (.6,):
    for nm,sl in (('nothing',0.),('half a spread',.5),('one spread',1.),('two spreads',2.)): print(f'      wobble {tot}: back by {nm:14s}: '+pc(twice(sl,tot)))
print('\n6) SECOND-TASK TEST. 5 balls once a week with the task, against that week\'s 30 plain morning balls. Tests are pooled and judged at 4 weeks and again at 8.')
print('   pass = 90% sure less than half the change is lost; flag = 95% sure there is a drop; otherwise "can\'t tell yet". Columns: pass at 4 wk / flag at 4 wk || passed by 8 wk / flagged by 8 wk')
def task(agreed,lost,tot,N=60000,daily=False):
    td=tv=tot/np.sqrt(2); res=[]
    va,vb=((1.,1/5) if daily else (1/5+td**2+tv**2, 1/30+td**2/5+tv**2*26/36/5)); per=5 if daily else 1
    x=-lost*agreed+np.sqrt((va+vb)/per)*rng.standard_normal((N,8)); c=np.cumsum(x,1)
    d4=c[:,3]/4; d8=c[:,7]/8; s4=np.sqrt((va+vb)/per/4); s8=np.sqrt((va+vb)/per/8)
    p4=Phi((d4+.5*agreed)/s4)>=.9; f4=(d4/s4<-1.645)&~p4; p8=p4|(~f4&(Phi((d8+.5*agreed)/s8)>=.9)); f8=f4|(~p4&(d8/s8<-1.645)&~(Phi((d8+.5*agreed)/s8)>=.9))
    return f'{100*p4.mean():3.0f}% / {100*f4.mean():3.0f}% || {100*p8.mean():3.0f}% / {100*f8.mean():3.0f}%'
for daily,lab in ((False,'5 balls once a week'),(True,'option: 1 ball at the end of each morning check (5 a week), compared with that visit\'s 5 plain balls')):
    print(f'  {lab}')
    for tot in ((.6,1.0) if not daily else (.6,)):
        for agreed in (2.,1.):
            for lost in (0,.25,.5,1.): print(f'     change {agreed:.0f} spreads, wobble {tot}, loses {100*lost:3.0f}% under the task: '+task(agreed,lost,tot,daily=daily))
td=tv=.6/np.sqrt(2); va=1/5+td**2+tv**2; vb=1/30+td**2/5+tv**2*26/36/5; x=np.sqrt(va+vb)*rng.standard_normal((60000,8)); c=np.cumsum(x,1)/np.arange(1,9); z=c/np.sqrt((va+vb)/np.arange(1,9))
print(f'   if a drop were called at ANY weekly look (95% sure), false alarms over 4 / 8 weeks, nothing lost: {100*np.mean((z[:,:4]<-1.645).any(1)):.0f}% / {100*np.mean((z<-1.645).any(1)):.0f}%')
print('\n7) BIG-CHANGE TRIAL at other speeds. Move should shift 2 spreads. Shots start 35% worse.  % stopped at day 10 / sent back / kept')
N=30000
def trial(moves,end,hm=3.,rec=6.,rule='old',dip=.35,tp=.6,to=.17,want=2.):
    W=30; dd=np.arange(1,W+1); proc=moves*(1-2**(-dd/hm)); out=end+(dip-end)*2**(-dd/rec) if moves else np.full(W,dip*.6)
    vp=tp**2+1/n; vo=to**2+.571/n; P0=np.sqrt(vp/base)*rng.standard_normal(N); O0=np.sqrt(vo/base)*rng.standard_normal(N)
    P=proc+np.sqrt(vp)*rng.standard_normal((N,W)); O=out+np.sqrt(vo)*rng.standard_normal((N,W))
    pm=Phi((P[:,5:10].mean(1)-P0-.4*want)/np.sqrt(vp/5+vp/base)); stop=(pm<.5) if rule=='old' else (pm<.2)
    bad=lambda a,b_:Phi((O[:,a:b_].mean(1)-O0)/np.sqrt(vo/5+vo/base))>.8
    back=bad(15,20) if rule=='old' else (bad(15,20)&bad(25,30)); res=np.where(stop,0,np.where(back,1,2)); return ' / '.join(f'{100*np.mean(res==k):3.0f}' for k in (0,1,2))
for rule,lab in (('old','day 10: stop if more likely than not under 40% of the move is there. day 20: back if 80% sure worse'),('new','day 10: stop only if 80% sure under 40% of the move is there. day 20: if 80% sure worse, 10 more days, then back if still 80% sure worse')):
    print(f'  rule: {lab}')
    for hm,rec in ((3,6),(5,6),(8,6),(3,12),(3,18),(8,18)):
        print(f'    move halfway in {hm} days, shots recover halfway in {rec} days: '+' | '.join(f'{nm} {trial(mv,e,hm,rec,rule)}' for nm,mv,e in (('25% tighter',2.,-.29),('same',2.,0.),('35% wider',2.,.30),('no move',0.,0.),('a third of the move',.7,0.))))
print('  new rule, wobble 1.0 on the move, default speeds: '+' | '.join(f'{nm} {trial(mv,e,3,6,"new",tp=1.0)}' for nm,mv,e in (('25% tighter',2.,-.29),('same',2.,0.),('35% wider',2.,.30),('no move',0.,0.),('a third of the move',.7,0.))))
print('\n8) SHARE OF THE AVAILABLE GAIN expected in the next 10 practice days, before any of his own data')
for kind in ('avg','spread'):
    gh,gg,gt,gp=M.grid(kind); w=gp/gp.sum(); sh=1-2**(-10/gh); med=5 if kind=='avg' else 22
    print(f'   {kind}: at the middle guess alone ({med} days) {100*(1-2**(-10/med)):.0f}%   averaged over the whole starting guess {100*np.sum(w*sh):.0f}%   (20 days: {100*np.sum(w*(1-2**(-20/gh))):.0f}%)')
