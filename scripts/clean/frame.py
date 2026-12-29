"""the whole frame as one: a straight centre line, legs that lean in evenly from 12.75 m up and stand parallel below"""
from where import FITTED; import sys; from fit import *; import skel
G=skel.G; SEC=['1.2','6.9','13.05','19.15','25.4','31.6','37.8','44','50.2']
H=[];M=[];R=[]; _,_,PH,ST=skel.frame(30.)
for s in SEC:
    d=np.load(FITTED+f'sk-{s}.npz')
    for i in (0,3):
        q=np.array([np.mean([d[k][i:i+3] for k in d.files if k[:2]==g],0) for g in G]); H.append(q[0,1]); M.append(q.mean(0)[[0,2]]); R.append(np.linalg.norm(q-q.mean(0),axis=1).mean())
H,M,R=map(np.array,(H,M,R)); A=np.c_[np.ones(len(H)),H-30]; w=np.ones(len(H))
for _ in range(20): CO=np.linalg.lstsq(A*w[:,None],M*w[:,None],rcond=None)[0]; e=np.linalg.norm(M-A@CO,axis=1); w=1/np.sqrt(np.maximum(e,.005))
u=H>12.75; B=np.c_[np.ones(u.sum()),H[u]-30]; RO=np.linalg.lstsq(B,R[u],rcond=None)[0]; RL=R[~u].mean(); KNEE=30+(RL-RO[0])/RO[1]
def tubes(h,low=None):
    low=h<12.75 if low is None else low; r=RL if low else RO[0]+RO[1]*(h-30); return skel.tubes(CO[0]+CO[1]*(h-30),r,PH,ST,h,.464 if low else .312)
def side(k,h,low=None):
    """corner tubes of a side, left and right seen from outside, and the way out"""
    t=tubes(h,low); a,b=[t[g+'c'] for g in G if str(k) in g]; n,s=axes(k)
    if (b-a)@np.array([s[0],0,s[1]])<0: a,b=b,a
    d=(b-a)/np.linalg.norm(b-a); t2=tubes(h+1 if h<11.7 or h>=12.75 else h-1,low); a2=[t2[g+'c'] for g in G if str(k) in g]; m2=sum(a2)/2; up=(m2-(a+b)/2)*(1 if m2[1]>h else -1); N=np.cross(up,d); N/=np.linalg.norm(N); N*=np.sign(N@np.array([n[0],0,n[1]])); return a,b,d,N
if __name__=='__main__':
    print('centre off cm',np.round(np.linalg.norm(M-A@CO,axis=1)*100,1)); print('leg distance off cm',np.round((R[u]-B@RO)*100*np.sqrt(3),1),'low',np.round(R[~u]*np.sqrt(3),3),'knee at',round(KNEE,2))
    from collections import defaultdict
    best=[]
    for h0 in (6.66,12.75,18.87,25.05,31.2,37.4,43.6,49.75,55.95):
        hs=np.arange(h0-.35,h0+.351,.01); tot=np.zeros(len(hs))
        for g in G:
            t=tubes(h0); A0=t[g+'c']; m=np.mean([t[k] for k in t if k[:2]==g],0); w_=A0-m; w_/=np.linalg.norm(w_); C=cams(A0-[0,.3,0],A0+[0,.3,0],10,away=w_,least=1.5)
            for i,h in enumerate(hs):
                t=tubes(h,h0<12.76 and h<12.75); ks=[k for k in t if k[:2]==g]; 
                for a,b in ((0,1),(0,2),(1,2)):
                    p,q=t[ks[a]],t[ks[b]]; d=(q-p)/np.linalg.norm(q-p); o=(p+q)/2-m; o[1]=0; o/=np.linalg.norm(o); tot[i]+=edges(C,p+o*.075-d*.05,q+o*.075+d*.05,0,1.,24)
        j=np.argsort(-tot)[:6]; print(h0,'best heights',[(round(float(hs[x]),2),round(float(tot[x]/9),2)) for x in j],'middle',round(float(np.median(tot/9)),2),flush=True)
