"""Looking early at a wedge-target experiment. No real difference between the options. One pair of targets a day, 2 cold test balls per target, noise as in h4_verdict.py.
Test: the pre-set sign-flip test on the pair differences, two-sided 5%. False 'better' verdicts when the test is run once at 20 pairs, once a week, or after every pair from pair 6.
Also the textbook figure for repeated looks with a plain z-test (independent increments), for comparison."""
import numpy as np
rng=np.random.default_rng(31); N=6000; n=20; item=.15; tv=.12; k=2; wild=.06
def score(): z=np.abs(rng.standard_normal((N,n,k))); z*=np.where(rng.random(z.shape)<wild,2.2,1.); return np.log(z.mean(2))+np.sqrt(tv**2+item**2)*rng.standard_normal((N,n))
b=score()-score(); P=np.ones((N,n))
flips=rng.choice([-1.,1.],size=(2000,n)); cnt=np.arange(1,n+1)
for i in range(N):
    obs=np.abs(np.cumsum(b[i])/cnt); perm=np.abs(np.cumsum(flips*b[i],1)/cnt); P[i]=(perm>=obs-1e-12).mean(0)
sig=P<.05
print(f'one look at 20 pairs: {100*sig[:,19].mean():.0f}% false "better"')
print(f'a look each week (after 5, 10, 15 and 20 pairs): {100*sig[:,[4,9,14,19]].any(1).mean():.0f}%')
print(f'a look after every pair from pair 6: {100*sig[:,5:].any(1).mean():.0f}%')
Z=np.cumsum(rng.standard_normal((200000,20)),1)/np.sqrt(np.arange(1,21))
for looks,idx in (('2 equally spaced looks',[9,19]),('3',[6,13,19]),('4 (weekly)',[4,9,14,19]),('5',[3,7,11,15,19]),('10',list(range(1,20,2))),('20',list(range(20)))):
    print(f'textbook z-test, {looks}: {100*(np.abs(Z[:,idx])>1.96).any(1).mean():.0f}%')
