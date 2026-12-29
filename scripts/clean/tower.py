"""the clean tower: every fitted part as triangles. parts() -> [(name, vertices, faces, kind)]"""
from where import FITTED; import sys; from bracesall import *; import build
from build import tube,prism,angle,out_
def bracefit():
    """a side's braces, each pulled to its usual place where one fit strays"""
    nom=np.load(FITTED+'nominal.npz'); lo2,hi2=FL[2]; mid2=(lo2+hi2)/2; raw={}
    for s in range(2,9):
        d=np.load(FITTED+f'braces-n{s}.npz'); lo,hi=FL[s]; mid=(lo+hi)/2
        for key in d.files:
            v=d[key]; k=int(key[0]); n=nom[key[2:]]; ref=lambda h:(lo2 if abs(h-lo2)<1 else hi2 if abs(h-hi2)<1 else mid2); real=lambda h:(lo if abs(h-lo2)<1 else hi if abs(h-hi2)<1 else mid); a,b=loc(v[:3],k),loc(v[3:6],k); raw.setdefault(key,{})[s]=np.array([a[0],a[1]-real(n[1]),a[2],b[0],b[1]-real(n[4]),b[2]]),real(n[1]),real(n[4]),v
    out={}
    for key,t in raw.items():
        M=np.median([x[0] for x in t.values()],0)
        for s,(x,ha,hb,v) in t.items():
            e=x-M; lim=np.array([9,.035,.03,9,.035,.03]); y=M+np.clip(e,-lim,lim); k=int(key[0]); 
            # height at a fixed distance in from the leg, so that only the line matters
            y[0]=M[0]; y[3]=M[3]; A,B=put(k,True,y[0],ha+y[1],y[2]),put(k,False,y[3],hb+y[4],y[5]); d_=(B-A)/np.linalg.norm(B-A); N=Fm.side(k,(A[1]+B[1])/2)[3]; V=np.cross(N,d_); V*=np.sign(V[1]); out[(s,k,key[2:])]=(A,B,V,N,-1 if 'fall' in key else 1)
    return out
def rods(s):
    lo,hi=FL[s]; lo+=.08; hi-=.08; low=s<2; T0,T1=Fm.tubes(lo,low),Fm.tubes(hi,low); p=.3692; o=[]
    try: R=np.load(FITTED+f'rods-n{s}.npz')
    except FileNotFoundError: R=None
    for g in Fm.G:
        for q,(x,y) in enumerate(((g+'c',g+g[0]),(g+'c',g+g[1]),(g+g[0],g+g[1]))):
            par=(0,1,0)[q]; a=.10
            if R is not None and f'{x}|{y}' in R.files:
                r=R[f'{x}|{y}']; f=r[1]+(7*r[0]-7*p); f=(f+p/2)%p-p/2
                if r[3]>.9: a=float(np.clip(f,-.02,.23))
            L=np.linalg.norm(T1[x]-T0[x]); m=np.arange(-1,int(L/p)+2); m=m[(a+m*p>-.05)&(a+m*p<L+.03)]; pt=lambda w,i:(T1[x]+(T0[x]-T1[x])*(a+i*p)/L) if w==0 else (T1[y]+(T0[y]-T1[y])*(a+i*p)/L)
            for i in m:
                o.append(('rod',*tube(pt(0,i),pt(1,i),.0095,8),'rod'))
                if i+1 in m: w=0 if (i+par)%2==0 else 1; o.append(('rod',*tube(pt(w,i),pt(1-w,i+1),.0095,8),'rod'))
    return o
def flange(h,below,above):
    o=[]
    for g in Fm.G:
        tb,ta=Fm.tubes(h-.02,below),Fm.tubes(h+.02,above); use=tb if below else ta; ks=[k for k in use if k[:2]==g]; T=np.array([use[k] for k in ks]); T[:,1]=h; m=T.mean(0); u=T-m; u/=np.linalg.norm(u,axis=1)[:,None]
        for z,t in ((h-.032,.03),(h+.002,.03)):
            cor=[]
            for q in range(3): s=np.cross([0,1,0],u[q]); cor+=[T[q]+u[q]*.075-s*.08,T[q]+u[q]*.075+s*.08]
            an=[np.arctan2((p-m)[2],(p-m)[0]) for p in cor]; cor=[cor[i]+np.array([0,z-h,0]) for i in np.argsort(an)]; o.append(('flange',*prism(cor,np.array([0,t,0])),'plate'))
        for q in range(3):
            s=np.cross([0,1,0],u[q])
            for w in (-1,1): p=T[q]+u[q]*.045+s*w*.058; o+=[('bolt',*tube(p-[0,.07,0],p+[0,.07,0],.0105,6),'bolt'),('bolt',*tube(p+[0,.032,0],p+[0,.056,0],.020,6),'bolt'),('bolt',*tube(p-[0,.056,0],p-[0,.032,0],.020,6),'bolt')]
    return o
def plate(k,left,h,w,t,low):
    a,b,d,N=Fm.side(k,h,low); g=[x for x in Fm.G if str(k) in x]; T=Fm.tubes(h,low); T2=Fm.tubes(h+.5,low); c0=a if left else b; g=min(g,key=lambda x:np.linalg.norm(T[x+'c']-c0)); p=T[g+str(k)]; up=T2[g+str(k)]-p; up/=np.linalg.norm(up); s=d if left else -d; s=s-up*(s@up); s/=np.linalg.norm(s); q=p+s*.02-N*.006
    return ('gusset',*prism([q-up*t/2,q+up*t/2,q+up*t/2*.8+s*w,q-up*t/2*.8+s*w],N*.012),'plate')
def crown():
    """the top half section: one cross a side, the ring of angles, a plate on each leg and the lightning rod"""
    o=[]; nom=np.load(FITTED+'nominal.npz'); lo2,hi2=FL[2]; mid2=(lo2+hi2)/2; lo,hi=FL[9]; mid=(lo+hi)/2
    for k in (0,1,2):
        for name in ('fall low','rise low'):
            n=nom[name]; sh=lambda h:h-lo2+lo if abs(h-lo2)<1 else h-mid2+mid
            A,B=put(k,True,n[0],sh(n[1]),n[2]),put(k,False,n[3],sh(n[4]),n[5]); d=(B-A)/np.linalg.norm(B-A); N=Fm.side(k,(A[1]+B[1])/2)[3]; V=np.cross(N,d); V*=np.sign(V[1]); o.append((f'brace 9 {k} {name}',*angle(A,B,V,N,.089,.089,-1 if 'fall' in name else 1),'brace'))
        a,b,d,N=Fm.side(k,TOP-.02); o.append((f'ring {k}',*angle(a+d*.17,b-d*.17,np.array([0,-1.,0]),-N,.089,.089,1),'brace'))
        for left in (True,False): o.append(plate(k,left,lo+.22,.24,.26,False)); o.append(plate(k,left,TOP-.16,.24,.24,False))
    T=Fm.tubes(TOP); 
    for g in Fm.G:
        t=np.array([T[k] for k in T if k[:2]==g]); m=t.mean(0); u=t-m; u/=np.linalg.norm(u,axis=1)[:,None]; c=[]
        for q in range(3): s=np.cross([0,1,0],u[q]); c+=[t[q]+u[q]*.035-s*.03,t[q]+u[q]*.035+s*.03]
        c=[c[i] for i in np.argsort([np.arctan2((p-m)[2],(p-m)[0]) for p in c])]; o.append(('top plate',*prism(c,np.array([0,.014,0])),'plate'))
        for q in range(3): o.append(('bolt',*tube(t[q]+[0,.012,0],t[q]+[0,.03,0],.017,6),'bolt'))
        if g=='20': o+=[('whip',*tube(m+[0,.01,0],m+[0,.12,0],.02,12),'plate'),('whip',*tube(m+[0,.1,0],m+[0,3.03,0],.0065,8),'rod')]
    return o
TOP=59.165
def frame_parts(top=TOP):
    o=crown(); secs=list(range(0,10))
    for s in secs:
        lo,hi=FL[s]; hi=min(hi,top); low=s<2; a,b=Fm.tubes(lo,low),Fm.tubes(hi,low)
        for k in a: o.append((f'leg {k} {s}',*tube(a[k],b[k],.0302,16),'tube'))
        FL_=FL[s]
        if s==9: FL[9]=(lo,hi)
        o+=rods(s); FL[s]=FL_
        if s>0: o+=flange(lo,s-1<2,low)
        if s>=2 and s<9:
            for k in (0,1,2):
                for left in (True,False):
                    for h,w,t in ((lo+.22,.24,.26),((lo+hi)/2-.03,.27,.40),(hi-.22,.24,.26)): o.append(plate(k,left,h,w,t,low))
        if s<2:
            for k in (0,1,2):
                for left in (True,False):
                    for h in (lo+.28,hi-.28): o.append(plate(k,left,h,.42,.24,True))
    for (s,k,n),(A,B,V,N,g) in bracefit().items(): o.append((f'brace {s} {k} {n}',*angle(A,B,V,N,.089,.089,g),'brace'))
    for s in (0,1):
        d=np.load(FITTED+f'braces-n{s}.npz')
        for key in d.files:
            v=d[key]; A,B,V,N=v[:3],v[3:6],v[10:13],v[13:16]; split=key in ('0 fall','1 fall','2 fall'); m=(A+B)/2; u=(B-A)/np.linalg.norm(B-A)
            for P,Q in (((A,m-u*.16),(m+u*.16,B)) if split else ((A,B),)):
                for g in (-1,1): o.append((f'brace {s} {key}',*angle(P+N*g*.004,Q+N*g*.004,V,N,.102,.102,g),'brace'))
            if split: o.append(('splice',*prism([m-u*.5-V*.09,m-u*.5-V*.012,m+u*.5-V*.012,m+u*.5-V*.09],N*.008),'plate'))
    return o
if __name__=='__main__':
    p=frame_parts(); print(len(p),'parts',sum(len(x[2]) for x in p),'triangles')
