"""The rules as adopted after the independent numbers review. Same model and layout as the other final/ scripts unless a line says otherwise.
A step 3 with the adopted windows   B more morning balls (11 instead of 6)   C second-task test against a shot he has owned for years   D big-change trial with three gates   E quick cue pick"""
import os, sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, model as M
rng=np.random.default_rng(404); Phi=M.Phi; pc=lambda a:' / '.join(f'{x:3.0f}%' for x in a); base=10
print('A) STEP 3, adopted rule: weekly look at the last W mornings against the 10 baseline mornings; pass = 90% sure at least half the agreed change is there.')
print('   W = 5 for a change of two spreads or more, W = 10 for a smaller one. % passed by day 10/15/20/30/40/60. 6 morning balls')
S=60; d=np.arange(1,S+1); N=12000
def s3(agreed,kept,h,tot,W,nb=6,n1=5,n2=1):
    td=tv=tot/np.sqrt(2); v=td**2+tv**2*(n1*n1+n2*n2)/nb**2+1/nb; lev=np.concatenate([np.zeros(base),kept*agreed*(1-2**(-d/h))]); Y=M.readings('avg',lev,td,tv,rng,N,n1=n1,n2=n2); b=Y[:,:base].mean(1)
    passed=np.zeros(N,bool); out={}
    for k in range(5,S+1,5):
        if k<W: out[k]=0.; continue
        x=Y[:,base+k-W:base+k].mean(1)-b; passed|=Phi((x-.5*agreed)/np.sqrt(v/W+v/10))>=.9; out[k]=100*passed.mean()
    return [out[k] for k in (10,15,20,30,40,60)]
for tot in (.3,.6,1.0):
    for agreed,W in ((2.,5),(1.,10)):
        for nm,kept,h in (('all kept, halfway in 3 days',1.,3),('all kept, halfway in 8 days',1.,8),('half kept',.5,3),('a quarter kept',.25,3),('nothing',0.,3)):
            print(f'   wobble {tot}, change {agreed:.0f} spreads (last {W:2d} mornings), {nm:28s}: '+pc(s3(agreed,kept,h,tot,W)))
print('\nB) MORE MORNING BALLS: an 10-ball check plus ball 1 of the first work visit = 11 uncued balls before practice, against the usual 6')
print('   average, wobble 0.6, all kept, halfway in 3 days. % passed step 3 by day 10/15/20/30/40/60')
for agreed,W in ((2.,5),(1.,10)):
    print(f'     change {agreed:.0f} spreads:  6 balls '+pc(s3(agreed,1.,3,.6,W))+'    11 balls '+pc(s3(agreed,1.,3,.6,W,nb=11,n1=10,n2=1)))
print('   pattern, "90% sure at least 10% tighter", weekly looks, day wobble .12/.12. % called by day 10/20/30/40/60')
S2=60; dose=np.maximum(0,np.arange(S2+base)-base+1.)
def pat(G,h,nb,n1,n2,reps=3):
    acc=[]
    for _ in range(reps):
        lev=-G*(1-2**(-dose/h)) if h else np.zeros(S2+base); Y=M.readings('spread',lev,.12,.12,rng,1200,n1=n1,n2=n2); p,drop,_=M.posterior('spread',Y,dose,n=nb)
        pi=np.einsum('nks,ks->ns',p,(drop>=.105).astype(float)); looks=[base-1+k for k in range(5,S2+1,5)]; ever=np.maximum.accumulate(pi[:,looks]>=.9,axis=1); acc.append([100*ever[:,i].mean() for i in (1,3,5,7,11)])
    return np.mean(acc,0)
for nm,G,h in (('nothing changed',0.,None),('20% tighter, halfway in 22 days',.223,22),('30% tighter, halfway in 22 days',.357,22),('40% tighter, halfway in 22 days',.511,22),('40% tighter, halfway in 6 days',.511,6)):
    print(f'     {nm:34s}:  6 balls '+pc(pat(G,h,6,5,1))+'    11 balls '+pc(pat(G,h,11,10,1)))
print('\nC) SECOND-TASK TEST against a shot he has owned for years. Once a week: 5 balls of the changed shot and 5 of an owned shot with another club, all with the task.')
print('   Each is compared with its own plain balls that week (changed: 30 morning balls; owned: two 5-ball checks). Tests are pooled and judged at 4, 8 and 12 weeks.')
print('   pass = 90% sure the changed shot loses less than half the change more than the owned shot does; flag = 95% sure it loses more than the owned shot; else "can\'t tell yet"')
def task(agreed,lost,tot,general=0.,N=60000,single=False):
    td=tv=tot/np.sqrt(2); va=1/5+td**2+tv**2; vb=1/30+td**2/5+tv**2*26/36/5; vc=1/5+td**2+tv**2; vd=1/10+(td**2+tv**2)/2
    x=-lost*agreed-general+np.sqrt(va+vb)*rng.standard_normal((N,12)); sd2=va+vb
    if not single: x=x-(-general+np.sqrt(vc+vd)*rng.standard_normal((N,12))); sd2=va+vb+vc+vd
    c=np.cumsum(x,1); res=[]; passed=np.zeros(N,bool); flagged=np.zeros(N,bool)
    for w in (4,8,12):
        m=c[:,w-1]/w; s=np.sqrt(sd2/w); p=(Phi((m+.5*agreed)/s)>=.9)&~flagged&~passed; f=(m/s<-1.645)&~passed&~flagged&~p; passed|=p; flagged|=f; res.append(f'{100*passed.mean():3.0f}/{100*flagged.mean():3.0f}')
    return '   '.join(res)
print('   columns: passed/flagged (%) by week 4, by week 8, by week 12. wobble 0.6')
for agreed in (2.,1.):
    for lost in (0,.25,.5,1.): print(f'     change {agreed:.0f} spreads, loses {100*lost:3.0f}% of it under the task:  '+task(agreed,lost,.6))
print('   wobble 1.0, change 2 spreads: nothing lost '+task(2.,0,1.0)+' | half lost '+task(2.,.5,1.0)+' | all lost '+task(2.,1.,1.0))
print('   why the owned shot is needed: if the task costs him 0.5 spreads on EVERY shot and the change loses nothing extra (change 2 spreads):')
print('     judged against his own plain balls only: '+task(2.,0,.6,general=.5,single=True)+'      judged against the owned shot: '+task(2.,0,.6,general=.5))
print('   spread-type skill: the changed shot\'s misses are w times as wide under the task as the owned shot\'s are. flagged (95% sure wider than the owned shot) by week 4 / 8 / 12')
for w in (1.,1.25,1.5,2.):
    nn=20000; z=lambda k,s:np.log(np.mean(np.abs(rng.standard_normal((nn,k)))*s,1)); out=[]; acc=np.zeros(nn); fl=np.zeros(nn,bool); k=0
    for wk in range(1,13):
        dd=(z(5,w*1.2)+.17*rng.standard_normal(nn)-z(30,1.)-.17/np.sqrt(5)*rng.standard_normal(nn))-(z(5,1.2)+.17*rng.standard_normal(nn)-z(10,1.)-.17/np.sqrt(2)*rng.standard_normal(nn)); acc+=dd
        if wk in (4,8,12):
            ref=np.sqrt((.571/5+.17**2+.571/30+.17**2/5+.571/5+.17**2+.571/10+.17**2/2)/wk); fl|=(acc/wk+0.0)/ref>1.645; out.append(100*fl.mean())
    print(f'     {w:.2f} times as wide: '+pc(out))
print('\nD) BIG-CHANGE TRIAL with three gates. The move should shift 2 spreads. Shots start `dip` worse and recover. 10 baseline days.')
print('   gate 1, day 10: stop if 80% sure under 40% of the move is there (days 6-10).  gate 2, day 20: stop if more likely than not under 40% is there (days 16-20).')
print('   gate 3: if 80% sure the shots are worse on days 16-20, run 10 more days; go back if still 80% sure worse on days 21-30 (10 mornings). Otherwise keep.')
print('   columns: % stopped at day 10 / stopped at day 20 / sent back at day 30 / kept   (and % that needed the extra 10 days)')
N=30000; n=6
def trial(moves,end,hm=3.,rec=6.,dip=.35,tp=.6,to=.17,want=2.):
    W=30; dd=np.arange(1,W+1); proc=moves*(1-2**(-dd/hm)); out=end+(dip-end)*2**(-dd/rec) if moves else np.full(W,dip*.6)
    vp=tp**2+1/n; vo=to**2+.571/n; P0=np.sqrt(vp/base)*rng.standard_normal(N); O0=np.sqrt(vo/base)*rng.standard_normal(N)
    P=proc+np.sqrt(vp)*rng.standard_normal((N,W)); O=out+np.sqrt(vo)*rng.standard_normal((N,W))
    under=lambda a,b_:1-Phi((P[:,a:b_].mean(1)-P0-.4*want)/np.sqrt(vp/(b_-a)+vp/base))
    worse=lambda a,b_:Phi((O[:,a:b_].mean(1)-O0)/np.sqrt(vo/(b_-a)+vo/base))
    g1=under(5,10)>=.8; g2=~g1&(under(15,20)>.5); ext=~g1&~g2&(worse(15,20)>.8); back=ext&(worse(20,30)>.8); kept=~g1&~g2&~back
    return f'{100*g1.mean():3.0f} / {100*g2.mean():3.0f} / {100*back.mean():3.0f} / {100*kept.mean():3.0f}  ({100*ext.mean():2.0f})'
cases=(('move happens, shots end 25% tighter',2.,-.29),('move happens, shots end the same',2.,0.),('move happens, shots end 20% wider',2.,.18),('move happens, shots end 35% wider',2.,.30),('move does not happen',0.,0.),('a third of the move happens',.7,0.))
for hm,rec in ((3,6),(8,6),(3,18),(8,18)):
    print(f'   move halfway in {hm} days, shots recover halfway in {rec} days')
    for nm,mv,e in cases: print(f'     {nm:38s} {trial(mv,e,hm,rec)}')
print('   noisier move number (wobble 1.0), default speeds')
for nm,mv,e in cases: print(f'     {nm:38s} {trial(mv,e,3,6,tp=1.0)}')
print('   deeper dip (first days 60% worse), default speeds: '+trial(2.,-.29,dip=.47)+'   | shots end 25% tighter')
print('\nE) QUICK CUE PICK: two candidate cues on alternate work visits for 2 days, 12 cued balls each. The cue whose balls average closer to the target wins if 80% sure; else his choice.')
def cue(diff,tot=.6,N=60000):
    tv=tot/np.sqrt(2); a=diff+tv*rng.standard_normal((N,3,1))+rng.standard_normal((N,3,4)); b=tv*rng.standard_normal((N,3,1))+rng.standard_normal((N,3,4)); dm=a.mean((1,2))-b.mean((1,2)); s=np.sqrt(2*(tv**2/3+1/12)); z=dm/s
    return f'picks the better cue {100*np.mean(Phi(z)>=.8):3.0f}%, the worse one {100*np.mean(Phi(-z)>=.8):3.0f}%, leaves it to him {100*np.mean((Phi(z)<.8)&(Phi(-z)<.8)):3.0f}%'
for diff in (0,.5,1.,1.5): print(f'   one cue really gets {diff} spreads closer: '+cue(diff))
