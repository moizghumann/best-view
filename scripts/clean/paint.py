"""paint.py: a point cloud whose fitted parts lie on the clean model's surface, in the photos' colours. Everything else stays as measured.
paint.py places in.ply : which points to lay and which measured ones they replace -> clean/pol/places.npz, stay.npy  (after polish.py)
paint.py colour J N    : photos J, J+N, ... -> clean/pol/pc{J}.npz
paint.py merge N in.ply out.ply"""
from where import FITTED; import sys,os,json,time; a_=sys.argv; import numpy as np
LAID=('tube','brace','rod','rail','cable','panel','bolt','plate','seam'); CELL=.009; TOP=5; G=132.0566; t0=time.time()
def say(*x): print(round(time.time()-t0),'s',*x,flush=True)
if a_[1]=='places':
    src=open(FITTED+'../polish.py').read(); head=src[:src.index('c0=np.array')]; sys.argv=['x',a_[2]]; exec(head)       # P, T, K, N, Q, qk, tri, kinds
    rng=np.random.default_rng(1); f=np.isin(qk,[kinds.index(k) for k in LAID]); i=np.flatnonzero(f)
    c=np.floor(Q[i]/CELL).astype(np.int64)+2**20; side=(np.abs(N[tri[i]]).argmax(1)*2+(np.take_along_axis(N[tri[i]],np.abs(N[tri[i]]).argmax(1)[:,None],1)[:,0]>0)).astype(np.int64); h=((c[:,0]<<42|c[:,1]<<21|c[:,2])*7+side)      # one per cell and per side, so thin steel keeps both faces
    _,u=np.unique(h,return_index=True); i=i[u]; del c,h,side,u; say(len(i),'places on fitted parts')
    F=np.load('clean/pol/fill.npz'); e=~np.isin(F['k'],[kinds.index(k) for k in LAID]); X=np.r_[Q[i],F['X'][e]]; n_=np.r_[N[tri[i]].astype(np.float32),F['N'][e]]; k_=np.r_[qk[i],F['k'][e]]; o=np.argsort(X[:,1]//.5*1000+X[:,0],kind='stable'); np.savez('clean/pol/places.npz',X=X[o],N=n_[o],k=k_[o]); say(int(e.sum()),'places on parts set by eye'); del F
    keep=np.load('clean/pol/keep.npy'); q=Q[f]; face=(qk[f]==kinds.index('panel')); del Q; R=.01; c0=np.array([1.2,-.8]); H=5.6; stay=keep.copy()
    def dil(b,r):
        for ax in range(3):
            o=b.copy()
            for s in range(1,r+1):
                sl=[slice(None)]*3; sr=[slice(None)]*3; sl[ax]=slice(s,None); sr[ax]=slice(0,-s); o[tuple(sl)]|=b[tuple(sr)]; o[tuple(sr)]|=b[tuple(sl)]
            b=o
        return b
    op,oq=np.argsort(P[:,1]),np.argsort(q[:,1]); sp,sq=P[op,1],q[oq,1]; strict=lambda h:(3.6<h<36.5)|(43.4<h<46.6)|(51.2<h<56.0)
    for lo in np.arange(-1,63,1.):
        ip=op[np.searchsorted(sp,lo):np.searchsorted(sp,lo+1)]; iq=oq[np.searchsorted(sq,lo-.08):np.searchsorted(sq,lo+1.08)]
        if not len(iq) or not len(ip): continue
        org=np.array([c0[0]-H,lo-.08,c0[1]-H]); dim=np.array([int(2*H/R),int(1.16/R)+1,int(2*H/R)]); a=((P[ip]-org)/R).astype(int); b=((q[iq]-org)/R).astype(int); ga=((a>=0)&(a<dim)).all(1); gb=((b>=0)&(b<dim)).all(1); m=np.zeros(dim,bool); m[tuple(b[gb].T)]=True; m=dil(m,4 if strict(lo+.5) else 3)
        fb=face[iq]&gb
        if fb.any(): m2=np.zeros(dim,bool); m2[tuple(b[fb].T)]=True; m|=dil(m2,8); del m2      # haze in front of the plain antenna faces
        stay[ip[ga]]&=~m[tuple(a[ga].T)]
    np.save('clean/pol/stay.npy',stay); say('measured points kept',int(stay.sum()),'; replaced',int((keep&~stay).sum()),'; stray',int((~keep).sum()))
elif a_[1]=='colour':
    j_,n_=int(a_[2]),int(a_[3]); sys.argv=['x']; import pose; from pose import *; cv2.setNumThreads(1)
    d=np.load('clean/pol/places.npz'); X,N=d['X'],d['N']; use=json.load(open('clean/pose/use.json')); names=sorted(use)[j_::n_]; w=np.zeros((len(X),TOP),np.float32); c=np.zeros((len(X),TOP,3),np.uint8); KR=lambda R:(K@R).astype(np.float32)
    def depth(R,C):
        v=C-M_; ids=np.flatnonzero((N_*v).sum(1)>0); q=(A_[ids].reshape(-1,3)-C)@(K@R).T; z=q[:,2].reshape(-1,3); ok=(z>1.5).all(1); u=np.full((len(q),2),-1e4); g=q[:,2]>1.5; u[g]=q[g,:2]/q[g,2:]; u=u.reshape(-1,3,2); ok&=(u[...,0].max(1)>0)&(u[...,0].min(1)<W)&(u[...,1].max(1)>0)&(u[...,1].min(1)<H); ids,u,z=ids[ok],u[ok],z[ok].mean(1); T=np.round(u*16).astype(np.int32); im=np.zeros((H,W,3),np.uint8); c1=ids+1
        for i in np.argsort(-z): x=int(c1[i]); cv2.fillConvexPoly(im,T[i],(x&255,x>>8&255,x>>16),cv2.LINE_8,4)
        idm=im[...,0].astype(np.int32)|im[...,1].astype(np.int32)<<8|im[...,2].astype(np.int32)<<16; y,x=np.nonzero(idm); j=idm[y,x]-1; ray=np.c_[x,y,np.ones(len(x))].astype(np.float32)@(Ki.T@R).astype(np.float32); t=((M_[j]-C)*N_[j]).sum(1)/((ray*N_[j]).sum(1)+1e-12); zm=np.zeros(len(N_),np.float32); zm[ids]=z; t=np.clip(t,zm[j]-.4,zm[j]+.4); D=np.full((H,W),99.,np.float32); D[y,x]=t; return D      # the depth of each pixel, on its triangle's plane
    for n in names:
        R,C=np.array(use[n]['R']),np.array(use[n]['C']); D=cv2.erode(depth(R,C),np.ones((3,3),np.uint8)); im=cv2.resize(cv2.imread(f'straight/flat/DJI_{n}.jpg'),(W,H),interpolation=cv2.INTER_AREA)
        for j in range(0,len(X),1_000_000):
            x=X[j:j+1_000_000]-C.astype(np.float32); q=x@KR(R).T; z=q[:,2]; f_=np.flatnonzero(z>2); u=np.round(q[f_,:2]/z[f_,None]).astype(int); k=(u>=2).all(1)&(u[:,0]<W-2)&(u[:,1]<H-2); f_,u=f_[k],u[k]; L=np.linalg.norm(x[f_],axis=1); cos=-(N[j+f_]*x[f_]).sum(1)/L; k=(cos>.2)&(z[f_]<D[u[:,1],u[:,0]]+.07); f_,u,L,cos=f_[k],u[k],L[k],cos[k]; s=cos/L; g=j+f_; m=w[g].argmin(1); b=s>w[g,m]; g,m,u,s=g[b],m[b],u[b],s[b]; w[g,m]=s; c[g,m]=im[u[:,1],u[:,0]]
    np.save(f'clean/pol/pw{j_}.npy',w); np.save(f'clean/pol/pc{j_}.npy',c); say(j_,len(names),'photos done')
else:
    from cloud import read; n_=int(a_[2]); d=np.load('clean/pol/places.npz'); X,kk=d['X'],d['k']; ws=[np.load(f'clean/pol/pw{j}.npy',mmap_mode='r') for j in range(n_)]; cs=[np.load(f'clean/pol/pc{j}.npy',mmap_mode='r') for j in range(n_)]; col=np.zeros((len(X),3),np.uint8); seen=np.zeros(len(X),np.int8)
    for i in range(0,len(X),500_000):
        s=slice(i,i+500_000); w=np.concatenate([x[s] for x in ws],1); c=np.concatenate([x[s] for x in cs],1); o=np.argsort(-w,1)[:,:TOP]; w=np.take_along_axis(w,o,1); c=np.take_along_axis(c,o[...,None],1).astype(np.float32); seen[s]=(w>0).sum(1); y=c.sum(2); y[w<=0]=np.inf; r=np.argsort(y,1); m=np.maximum((seen[s]-1)//2,0); col[s]=np.take_along_axis(c,np.take_along_axis(r,m[:,None],1)[...,None],1)[:,0]      # the photo of middle brightness, whole, so colours stay true
    ok=seen>=2; a=read(a_[3]); stay=np.load('clean/pol/stay.npy'); h=a['z'][:]-G; low=(h<3)|(np.hypot(a['x'][:]-1.2,-a['y'][:]+.8)>6); stay&=~low|(np.random.default_rng(0).random(len(a))<.3);      # the ground needs fewer
    t=np.dtype([('x','<f4'),('y','<f4'),('z','<f4'),('red','u1'),('green','u1'),('blue','u1')]); n=int(stay.sum())+int(ok.sum()); os.makedirs(os.path.dirname(a_[4]),exist_ok=True)
    with open(a_[4],'wb') as o:
        o.write(('ply\nformat binary_little_endian 1.0\nelement vertex %d\n'%n+''.join(f'property float {v}\n' for v in 'xyz')+''.join(f'property uchar {v}\n' for v in ('red','green','blue'))+'end_header\n').encode())
        for j in range(0,len(a),2_000_000):
            b=a[j:j+2_000_000][stay[j:j+2_000_000]]; m=np.empty(len(b),t)
            for v in t.names: m[v]=b[v]
            o.write(m.tobytes())
        x,c=X[ok],col[ok]; m=np.empty(len(x),t); m['x'],m['y'],m['z']=x[:,0],-x[:,2],x[:,1]+G; m['blue'],m['green'],m['red']=c.T; o.write(m.tobytes())
    say('measured',int(stay.sum()),'laid on the model',int(ok.sum()),'unseen',round(float((~ok).mean()),3))
