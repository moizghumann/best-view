"""joint.py: all photos at once. Neighbours are held together by what they both see, and the model pulls each group into place. Writes clean/pose/use.json"""
import sys,glob,json; import numpy as np,cv2; from fit import S
W,H=2736,1824; f=S._F*W; PULL=float(sys.argv[1]) if len(sys.argv)>1 else 6.   # px: how loosely the model holds one photo
G={g[-8:-4]:dict(np.load(g)) for g in glob.glob('clean/pose/[0-9][0-9][0-9][0-9].npz')}; ids=sorted(G); I={n:i for i,n in enumerate(ids)}; N=len(ids)
R0=np.stack([G[n]['R0'] for n in ids]); C0=np.stack([G[n]['C0'] for n in ids]); Rm=np.stack([G[n]['R'] for n in ids]); Cm=np.stack([G[n]['C'] for n in ids]); c0=np.array([(W-1)/2,(H-1)/2])
rng=np.random.default_rng(0); A=[];B=[];p=[];q=[];held=[]
for g in sorted(glob.glob('clean/pose/m/*.npy')):
    m=np.load(g).astype(float); a,b=g[-13:-4].split('-')
    if len(m)<8: continue
    if len(m)>150: m=m[rng.choice(len(m),150,False)]
    A+=[I[a]]*len(m); B+=[I[b]]*len(m); p.append(m[:,:2]); q.append(m[:,2:]); held.append(rng.random(len(m))<.2)
A,B=np.array(A),np.array(B); p,q=np.concatenate(p),np.concatenate(q); test=np.concatenate(held); x=np.c_[(p-c0)/f,np.ones(len(p))]; y=np.c_[(q-c0)/f,np.ones(len(q))]
def ray(R,x): return np.einsum('nji,nj->ni',R,x)
def epi(R,C,A,B,x,y):          # signed distance to each other's line, px
    t=C[B]-C[A]; ra,rb=ray(R[A],x),ray(R[B],y); n=np.cross(t,ra); v=(rb*n).sum(1); la=np.einsum('nij,nj->ni',R[B],n); n2=np.cross(rb,t); lb=np.einsum('nij,nj->ni',R[A],n2); return v/np.sqrt((la[:,:2]**2).sum(1)/2+(lb[:,:2]**2).sum(1)/2+1e-18)*f
e=np.abs(epi(R0,C0,A,B,x,y)); ok=e<25; print(N,'photos',len(e),'matches',ok.sum(),'plausible'); A,B,x,y,test=A[ok],B[ok],x[ok],y[ok],test[ok]; tr=~test
# points of the tower as each photo sees them, to compare places by
hs=np.array([G[n]['dist'] for n in ids]); u=np.array([(a,b) for a in (.3,.5,.7) for b in (.15,.5,.85)]); anc=[]
for i in range(N): r=np.c_[(u*[W,H]-c0)/f,np.ones(len(u))]@R0[i]; z=np.array([hs[i]*(.85+.3*((k*7)%3)/2) for k in range(len(u))]); anc.append(C0[i]+r*z[:,None])
anc=np.array(anc)
def pro(R,C): Y=np.einsum('nij,nkj->nki',R,anc-C[:,None]); return Y[...,:2]/Y[...,2:]*f,Y
want,_=pro(Rm,Cm); was,_=pro(R0,C0)
def step(R,C,w): return np.stack([cv2.Rodrigues(w[i,:3])[0]@R[i] for i in range(len(R))]),C+w[:,3:]
def report(R,C,tag):
    e=np.abs(epi(R,C,A[test],B[test],x[test],y[test])); d=np.median(np.linalg.norm(pro(R,C)[0]-want,axis=2),1)/f*hs*100; print(f'{tag}: matches kept aside off by {np.median(e):.2f} px, within 1.5 px {(e<1.5).mean()*100:.0f}%, within 3 px {(e<3).mean()*100:.0f}%; from the model\'s place, median {np.median(d):.1f} cm, 90% within {np.quantile(d,.9):.1f}'); return d
report(R0,C0,'before'); report(Rm,Cm,'one by one')
R,C=R0.copy(),C0.copy(); lam=1e-6; h=1e-5
for it in range(30):
    r=epi(R,C,A[tr],B[tr],x[tr],y[tr]); s=max(.8,4*.7**it); w=1/(1+(r/s)**2)**2*(1/.6**2); M=np.zeros((6*N,6*N)); v=np.zeros(6*N); J=np.zeros((len(r),12)); At,Bt=A[tr],B[tr]
    for k in range(6):
        d=np.zeros((N,6)); d[:,k]=h; R2,C2=step(R,C,d)
        Rx=np.concatenate([R,R2]); Cx=np.concatenate([C,C2]); J[:,k]=(epi(Rx,Cx,At+N,Bt,x[tr],y[tr])-r)/h; J[:,6+k]=(epi(Rx,Cx,At,Bt+N,x[tr],y[tr])-r)/h
    idx=np.c_[At[:,None]*6+np.arange(6),Bt[:,None]*6+np.arange(6)]; key=At.astype(np.int64)*N+Bt; o=np.argsort(key,kind='stable'); st=np.r_[0,np.flatnonzero(np.diff(key[o]))+1,len(o)]
    for a,b in zip(st[:-1],st[1:]):
        j=o[a:b]; many=min(1,40/len(j)); Jw=J[j]*(w[j]*many)[:,None]; ii=idx[j[0]]; M[np.ix_(ii,ii)]+=Jw.T@J[j]; v[ii]-=Jw.T@r[j]
    # the model, softly and with a deaf ear for single photos that landed wrong; and the old turn, which the ground had fixed well
    pr,Y=pro(R,C); 
    for i in range(N):
        X=Y[i]; z=X[:,2]; Ju=np.stack([f/z,0*z,-f*X[:,0]/z**2],1); Jv=np.stack([0*z,f/z,-f*X[:,1]/z**2],1); JJ=np.r_[np.c_[np.cross(X,Ju),-Ju@R[i]],np.c_[np.cross(X,Jv),-Jv@R[i]]]; rr=np.r_[pr[i,:,0]-want[i,:,0],pr[i,:,1]-want[i,:,1]]; m=np.hypot(rr[:9],rr[9:]).mean(); ww=1/PULL**2/(1+(m/max(2.5*PULL,14))**2)/9; ii=slice(6*i,6*i+6); M[ii,ii]+=JJ.T@JJ*ww; v[ii]-=JJ.T@rr*ww
        dr=cv2.Rodrigues(R[i]@R0[i].T)[0].ravel(); g=np.r_[np.full(3,1/np.radians(.15)**2),np.full(3,1/.3**2)]; M[ii,ii]+=np.diag(g); v[ii]-=g*np.r_[dr,C[i]-C0[i]]
    M[np.diag_indices(6*N)]*=1+lam; d=np.linalg.solve(M,v).reshape(N,6); R,C=step(R,C,d)
    if np.abs(d[:,3:]).max()<2e-4 and it>10: break
print(it+1,'rounds'); d=report(R,C,'together'); mv=(pro(R,C)[0]-was); cm=np.median(mv,1)/f*hs[:,None]*100; names=np.array([int(n) for n in ids])
for lo,hi in ((0,106),(107,192),(193,346),(347,439),(440,502),(850,858),(859,873),(874,929)):
    k=(names>=lo)&(names<=hi); print(lo,hi,'moved on the tower, median cm',np.median(cm[k],0).round(1),'size',np.median(np.hypot(*cm[k].T)).round(1),'most',np.hypot(*cm[k].T).max().round(1),' left to the model',np.median(d[k]).round(1),'most',d[k].max().round(1))
json.dump({n:dict(R=R[i].tolist(),C=C[i].tolist()) for i,n in enumerate(ids)},open('clean/pose/use.json','w'))
