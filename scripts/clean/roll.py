"""Solves the camera positions again, with the drone's movement while the camera reads each picture.

The camera (Mavic 2 Pro) takes 56 ms from the top row to the bottom one: the figure is OpenDroneMap's.
At 2.7 m/s that is 15 cm. python3 roll.py <project>. Writes <project>/roll.npz.
"""
from where import FITTED; import json,struct,sys,time,collections
import numpy as np, scipy.sparse as sp, scipy.linalg as sl, cv2
project=sys.argv[1]; READ=.056; rng=np.random.default_rng(0)
rec=json.load(open(f'{project}/opensfm/reconstruction.json'))[0]; (lens,)=rec['cameras'].values(); shots=rec['shots']; names=sorted(shots); N=len(names); where={n:i for i,n in enumerate(names)}
R=np.array([cv2.Rodrigues(np.array(shots[n]['rotation'],float))[0] for n in names]); C=np.array([-r.T@np.array(shots[n]['translation']) for r,n in zip(R,names)]); C_was=C.copy(); R_was=R.copy()
speed={}
for l in open(FITTED+'speeds.txt'):
    a=l.rstrip('\n').split('\t'); s=[float(x)/10 for x in a[1].replace(',',' ').split()]; speed[a[0]]=s
# the way it moved, from the photos before and after; how fast, from the camera's own notes
move=np.zeros((N,3))
number=np.array([int(n[4:8]) for n in names])
for i in range(N):
    near=[j for j in (i-1,i+1) if 0<=j<N and abs(number[j]-number[i])==1]; best=None
    v=np.linalg.norm(speed[names[i]])
    d=[(C[j]-C[i])*np.sign(j-i) for j in near]
    d=[x for x in d if np.linalg.norm(x)>.2]
    if d and v>0: u=sum(x/np.linalg.norm(x) for x in d); move[i]=u/max(np.linalg.norm(u),1e-6)*v
print('fast photos',(np.linalg.norm(move,axis=1)>2).sum(),'still or unknown',(np.linalg.norm(move,axis=1)==0).sum())
i=[where['DJI_%s.JPG'%k] for k in ('0440','0441','0446','0379','0858')]; print(move[i].round(2).tolist(),[speed[names[k]] for k in i])
# matched features
b=open(f'{project}/opensfm/tracks.csv','rb').read(); at=b.index(b'v102')+5; img=[];trk=[];xy=[]
P=rec['points']; idx={k:i for i,k in enumerate(P)}
while at<len(b):
    n,m=struct.unpack_from('<HH',b,at); at+=4; im=b[at:at+n].decode(); t=b[at+n:at+n+m].decode(); at+=n+m
    if im in where and t in idx: img.append(where[im]); trk.append(idx[t]); xy.append(struct.unpack_from('<ff',b,at+4))
    at+=20
img=np.array(img);trk=np.array(trk);xy=np.array(xy,float); X=np.array([p['coordinates'] for p in P.values()]); print(len(img),'sightings of',len(X))
count=np.bincount(trk,minlength=len(X)); tower=(np.hypot(X[:,0]-.1,X[:,1]-1.08)<6)&(X[:,2]>134.5)
score=rng.random(len(X))*np.minimum(count,12); keep=(tower&(count>=2))|(score>np.sort(score)[-45000]); keep&=count>=2; new=np.cumsum(keep)-1; g=keep[trk]; img,trk,xy=img[g],new[trk[g]],xy[g]; X=X[keep]; tower=tower[keep]; M=len(X); print('used',M,'points,',tower.sum(),'on the tower,',len(img),'sightings')
tau=xy[:,1]*lens['width']/lens['height']
I=np.array([lens['focal_x'],lens['c_x'],lens['c_y'],lens['k1'],lens['k2'],lens['p1'],lens['p2'],lens['k3']]); I0=I.copy()
V=move*READ; V0=V.copy() if len(sys.argv)<3 else V*0; W=np.zeros((N,3)); 
if len(sys.argv)>2: V=V*0
PX=lens['width']; skew=lambda q:np.stack([np.stack([0*q[:,0],-q[:,2],q[:,1]],-1),np.stack([q[:,2],0*q[:,0],-q[:,0]],-1),np.stack([-q[:,1],q[:,0],0*q[:,0]],-1)],1)
def rot(w):
    a=np.linalg.norm(w,axis=1)[:,None,None]+1e-12; K=skew(w)/a; return np.eye(3)+np.sin(a)*K+(1-np.cos(a))*K@K
def model(R,C,V,W,X,I,jac=False):
    Ri=rot(W[img]*tau[:,None])@R[img]; q=np.einsum('nij,nj->ni',Ri,X[trk]-C[img]-V[img]*tau[:,None]); z=q[:,2]; x=q[:,0]/z; y=q[:,1]/z; r=x*x+y*y; f,cx,cy,k1,k2,p1,p2,k3=I
    d=1+r*(k1+r*(k2+r*k3)); u=x*d+2*p1*x*y+p2*(r+2*x*x); v=y*d+2*p2*x*y+p1*(r+2*y*y); e=np.stack([f*u+cx-xy[:,0],f*v+cy-xy[:,1]],-1)*PX
    if not jac: return e
    dd=k1+r*(2*k2+3*k3*r); D=np.empty((len(x),2,2)); D[:,0,0]=d+2*x*x*dd+2*p1*y+6*p2*x; D[:,0,1]=2*x*y*dd+2*p1*x+2*p2*y; D[:,1,0]=2*x*y*dd+2*p2*y+2*p1*x; D[:,1,1]=d+2*y*y*dd+2*p2*x+6*p1*y; D*=f*PX
    A=np.zeros((len(x),2,3)); A[:,0,0]=1/z; A[:,0,2]=-x/z; A[:,1,1]=1/z; A[:,1,2]=-y/z; A=D@A; JR=-A@skew(q); JX=A@Ri; t=tau[:,None,None]
    Jc=np.concatenate([JR,-JX,-JX*t,JR*t],-1); Ji=np.zeros((len(x),2,8)); Ji[:,0,0]=u;Ji[:,1,0]=v;Ji[:,0,1]=1;Ji[:,1,2]=1;Ji[:,0,3]=f*x*r;Ji[:,1,3]=f*y*r;Ji[:,0,4]=f*x*r*r;Ji[:,1,4]=f*y*r*r;Ji[:,0,5]=f*2*x*y;Ji[:,1,5]=f*(r+2*y*y);Ji[:,0,6]=f*(r+2*x*x);Ji[:,1,6]=f*2*x*y;Ji[:,0,7]=f*x*r**3;Ji[:,1,7]=f*y*r**3; return e,Jc,JX,Ji*PX
nc=12*N+8; prior=np.concatenate([np.tile([0,0,0,1/.5**2,1/.5**2,1/.5**2,1/.02**2,1/.02**2,1/.02**2,1/.004**2,1/.004**2,1/.004**2],N),np.full(8,1e-2)]); prior[-7:-5]=1/.002**2
# leave out the wild ones
with np.errstate(all='ignore'): e=np.hypot(*model(R,C,0*V,W,X,I).T); z=np.einsum('nj,nj->n',R[img][:,2],X[trk]-C[img])
g=(e<60)&(z>2)&np.isfinite(e); n=np.bincount(trk[g],minlength=M); g&=n[trk]>1; used=np.unique(trk[g]); new=np.zeros(M,int); new[used]=np.arange(len(used)); img,trk,xy,tau=img[g],new[trk[g]],xy[g],tau[g]; X=X[used]; tower=tower[used]; M=len(X); print('left out',(~g).sum(),'sightings; points',M)
def report(tag):
    e=np.hypot(*model(R,C,V,W,X,I).T); t=tower[trk]; fast=np.linalg.norm(move,axis=1)[img]>2; print(tag,'error px: all %.2f, tower %.2f, tower in fast photos %.2f (nine in ten below %.2f)'%(np.median(e),np.median(e[t]),np.median(e[t&fast]),np.percentile(e[t&fast],90)),flush=True); return e
cost=lambda e:np.where(e<1.5,e*e,3*e-2.25).sum(); V,V_=0*V,V; report('as it was, standing still'); V=V_; e=report('start'); lam=1e-3
off=lambda:np.concatenate([np.concatenate([0*C,C-C_was,V-V0,W],1).ravel(),I-I0])
best=cost(e)+(prior*off()**2).sum()
for it in range(14):
    t0=time.time(); r,Jc,JX,Ji=model(R,C,V,W,X,I,True); s=np.hypot(*r.T); w=np.where(s<1.5,1,1.5/np.maximum(s,1e-9)); w[s>60]=0
    J=np.concatenate([Jc,Ji],-1); ids=np.concatenate([img[:,None]*12+np.arange(12),np.broadcast_to(12*N+np.arange(8),(len(img),8))],1); jw=J*w[:,None,None]
    H=np.zeros((M,3,3)); 
    for a in range(3):
        for c in range(3): H[:,a,c]=np.bincount(trk,((JX[:,:,a]*JX[:,:,c]).sum(1)*w),M)
    gx=np.stack([np.bincount(trk,((JX[:,:,a]*r).sum(1)*w),M) for a in range(3)],1); H+=np.eye(3)*1e-3; H*=1+np.eye(3)*lam; Hi=np.linalg.inv(H)
    rows=np.repeat(np.arange(len(img)*2),20); Jm=sp.csr_matrix((J.reshape(-1),(rows,np.repeat(ids,2,0).reshape(-1))),(len(img)*2,nc)); W2=np.repeat(w,2); Jw=sp.diags(W2)@Jm
    Hcc=(Jm.T@Jw).toarray(); gc=np.asarray(Jw.T@r.reshape(-1)).ravel()+prior*off(); Xm=sp.csr_matrix((JX.reshape(-1),(np.repeat(np.arange(len(img)*2),3),(np.repeat(trk,2)[:,None]*3+np.arange(3)).ravel())),(len(img)*2,3*M)); E=(Jw.T@Xm).tocsr()
    Hb=sp.bsr_matrix((Hi,np.arange(M),np.arange(M+1))).tocsr(); EH=E@Hb; S=Hcc+np.diag(prior)-(EH@E.T).toarray(); S[np.diag_indices(nc)]+=lam*np.diag(Hcc); g=gc-EH@gx.ravel()
    dc=-sl.cho_solve(sl.cho_factor(S,overwrite_a=True,check_finite=False),g); dx=-(Hb@(gx.ravel()+E.T@dc)).reshape(M,3); q=dc[:12*N].reshape(N,12); keepit=(R,C,V,W,X,I)
    R=rot(q[:,:3])@R; C=C+q[:,3:6]; V=V+q[:,6:9]; W=W+q[:,9:]; I=I+dc[-8:]; X=X+dx; e=np.hypot(*model(R,C,V,W,X,I).T); now=cost(e)+(prior*off()**2).sum()
    print(it,round(time.time()-t0),'s cost',round(best),'->',round(now),'lambda',lam,flush=True)
    if now<best:
        done=best-now<best*2e-4; best=now; lam=max(lam/5,1e-7)
        if done: break
    else: R,C,V,W,X,I=keepit; lam*=10
e=report('end'); fast=np.linalg.norm(move,axis=1)>2; m=move[fast]; print('read time from the fast photos: %.1f ms'%(1000*np.median((V[fast]*m).sum(1)/(m*m).sum(1))),'cameras moved',np.median(np.linalg.norm(C-C_was,axis=1)).round(3),'fast ones',np.median((C-C_was)[fast],0).round(3)); print('lens',I0.round(5),I.round(5)); print('turn while reading, median rad',np.median(abs(W),0).round(4))
np.savez(f'{project}/roll{"" if len(sys.argv)<3 else sys.argv[2]}.npz',names=names,R=R,C=C,V=V,W=W,I=I,X=X,tower=tower,move=move); print('done')
