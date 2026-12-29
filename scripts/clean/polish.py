"""polish.py in.ply : what of the measured points to drop, and where surfaces are missing. Works in slices of height.
Writes clean/pol/keep.npy (bool), clean/pol/fill.npz (places, ways out, sort)"""
import sys,os; import numpy as np,time,cv2
import tower,ladders,antennas
os.makedirs('clean/pol',exist_ok=True); G=132.0566; t0=time.time(); 
def read(p):
    r=open(p,'rb'); h=b''
    while not h.endswith(b'end_header\n'): h+=r.readline()
    n=int(h.split(b'element vertex ')[1].split()[0]); k={b'float32':'<f4',b'uint8':'u1',b'float':'<f4',b'uchar':'u1'}; f=[l.split() for l in h.split(b'\n') if l.startswith(b'property')]
    return np.memmap(p,np.dtype([(x[2].decode(),k[x[1]]) for x in f]),'r',len(h),(n,))
a=read(sys.argv[1]); P=np.empty((len(a),3),np.float32); P[:,0]=a['x']; P[:,1]=a['z']-np.float32(G); P[:,2]=-a['y']; del a
print(len(P),'points')
FIT={'tube','brace','rod','rail','cable','panel','bolt'}      # fitted to photos; the rest was placed by eye
T=[];K=[];kinds=sorted({'tube','brace','rod','rail','cable','panel','bolt','plate','mount','radio','seam'})
for n,V,F,k in tower.frame_parts()+ladders.ladder_parts()+antennas.antenna_parts()[0]: t=np.asarray(V)[np.asarray(F)]; T.append(t); K.append(np.full(len(t),kinds.index(k)))
T,K=np.concatenate(T).astype(np.float64),np.concatenate(K)
N=np.cross(T[:,1]-T[:,0],T[:,2]-T[:,0]); A=np.linalg.norm(N,axis=1)/2; ok=A>1e-10; T,K,N,A=T[ok],K[ok],N[ok],A[ok]; N/=2*A[:,None]
rng=np.random.default_rng(0); STEP=.007; n=np.floor(A/STEP**2*1.5+rng.random(len(A))).astype(np.int64); tri=np.repeat(np.arange(len(T),dtype=np.int32),n); Q=np.empty((len(tri),3),np.float32); print(len(Q),'samples of the model',flush=True)
for j in range(0,len(tri),2_000_000):
    i=tri[j:j+2_000_000]; a=rng.random((len(i),2)); m=a.sum(1)>1; a[m]=1-a[m]; Q[j:j+len(i)]=T[i,0]+(T[i,1]-T[i,0])*a[:,:1]+(T[i,2]-T[i,0])*a[:,1:]
qk=K[tri].astype(np.int8); print(round(time.time()-t0),'s',flush=True)
c0=np.array([1.2,-.8]); keep=np.ones(len(P),bool); fill=np.zeros(len(Q),bool)
def dil(b,r):      # grow a block of cells by a ball of r cells, cheaply: a few boxes along the axes
    for ax in range(3):
        o=b.copy()
        for s in range(1,r+1):
            sl=[slice(None)]*3; sr=[slice(None)]*3; sl[ax]=slice(s,None); sr[ax]=slice(0,-s); o[tuple(sl)]|=b[tuple(sr)]; o[tuple(sr)]|=b[tuple(sl)]
        b=o
    return b
hp,hq=P[:,1],Q[:,1]; op,oq=np.argsort(hp).astype(np.int32),np.argsort(hq).astype(np.int32); sp,sq=hp[op],hq[oq]; dropped=0; spared=0; DENSE=60; far=[]
strict=lambda h:(3.6<h<36.5)|(43.4<h<46.6)|(51.2<h<56.0)
CELL=.01; HALF=5.6
for lo in np.arange(-1,63,1.):
    pad=.08; ip=op[np.searchsorted(sp,lo-pad):np.searchsorted(sp,lo+1+pad)]; iq=oq[np.searchsorted(sq,lo-pad):np.searchsorted(sq,lo+1+pad)]
    if not len(iq): continue
    org=np.array([c0[0]-HALF,lo-pad,c0[1]-HALF]); dim=np.array([int(2*HALF/CELL),int((1+2*pad)/CELL)+1,int(2*HALF/CELL)]); cel=lambda X:((X-org)/CELL).astype(int)
    a=cel(P[ip]); a_ok=((a>=0)&(a<dim)).all(1); b=cel(Q[iq]); b_ok=((b>=0)&(b<dim)).all(1)
    model=np.zeros(dim,bool); model[tuple(b[b_ok].T)]=True; wide=dil(model,4 if strict(lo+.5) else 7); inn=np.zeros(len(ip),bool); inn[a_ok]=wide[tuple(a[a_ok].T)]
    mid=(hp[ip]>=lo)&(hp[ip]<lo+1)
    if strict(lo+.5):
        halo=dil(wide,10); h_=np.zeros(len(ip),bool); h_[a_ok]=halo[tuple(a[a_ok].T)]; del halo      # within 14 cm of a known part
        big=np.maximum(dim//4+2,1); o=a//4; cnt=np.zeros(big,np.int32); np.add.at(cnt,tuple(o[a_ok].T),1); tot=cv2.blur(np.moveaxis(cnt,1,2).reshape(big[0],-1).astype(np.float32),(1,3),borderType=cv2.BORDER_CONSTANT).reshape(big[0],big[2],big[1])*3; dn=np.zeros(len(ip)); dn[a_ok]=tot[o[a_ok][:,0],o[a_ok][:,2],o[a_ok][:,1]]
        out=mid&a_ok&~inn&(h_|(dn<DENSE)); keep[ip[out]]=False; dropped+=out.sum(); spared+=(mid&a_ok&~inn&~out).sum()
    del wide,model
    meas=np.zeros(dim,bool); g=a_ok&keep[ip]; meas[tuple(a[g].T)]=True; near1=dil(meas,1); near3=dil(near1,2); f=np.isin(qk[iq],[kinds.index(k) for k in FIT]); m=np.zeros(len(iq),bool); bb=b[b_ok]; m[b_ok]=~np.where(f[b_ok],near1[tuple(bb.T)],near3[tuple(bb.T)]); m&=(hq[iq]>=lo)&(hq[iq]<lo+1); fill[iq[m]]=True
print('spared away from the model',spared,'; dropped',dropped,'of',len(P),'; to fill',fill.sum(),'of',len(Q),{k:(int((fill&(qk==i)).sum()),int((qk==i).sum())) for i,k in enumerate(kinds)},round(time.time()-t0),'s')
np.save('clean/pol/keep.npy',keep); np.savez('clean/pol/fill.npz',X=Q[fill],N=N[tri[fill]].astype(np.float32),k=qk[fill],kinds=kinds)
