"""pose.py photos...: moves and turns each photo until the clean model's edges lie on its own. Writes clean/pose/NAME.npz"""
import sys,os,time; from fit import *; import tower,ladders,antennas
cv2.setNumThreads(1); W,H=2736,1824; GOOD={'tube','brace','panel','rail'}
def mesh():
    f='clean/pose/mesh.npz'
    if os.path.exists(f): d=np.load(f); return d['a'],d['g'],d['part']
    a=[];g=[];q=[]
    for i,(n,V,F_,k) in enumerate(tower.frame_parts()+ladders.ladder_parts()+antennas.antenna_parts()[0]): t=np.asarray(V)[np.asarray(F_)]; a.append(t); g.append(np.full(len(t),k in GOOD)); q.append(np.full(len(t),i))
    a,g,q=np.concatenate(a),np.concatenate(g),np.concatenate(q)
    for _ in range(12):
        L=np.linalg.norm(a-np.roll(a,-1,1),axis=2); m=L.max(1)>.35
        if not m.any(): break
        t=a[m]; j=L[m].argmax(1); r=np.arange(len(t)); A,B,Q=t[r,j],t[r,(j+1)%3],t[r,(j+2)%3]; M=(A+B)/2; a=np.r_[a[~m],np.stack([A,M,Q],1),np.stack([M,B,Q],1)]; g=np.r_[g[~m],g[m],g[m]]; q=np.r_[q[~m],q[m],q[m]]
    np.savez(f,a=a,g=g,part=q); return a,g,q
A_,G_,Q_=mesh(); A_=A_.astype(np.float32); del Q_; N_=np.cross(A_[:,1]-A_[:,0],A_[:,2]-A_[:,0]).astype(np.float32); N_/=np.linalg.norm(N_,axis=1)[:,None]+1e-12; M_=A_.mean(1); f=S._F*W; K=np.array([[f,0,(W-1)/2],[0,f,(H-1)/2],[0,0,1]]); Ki=np.linalg.inv(K)
def samp(im,u):
    n=len(u); m=-n%4096; q=np.pad(u.astype(np.float32),((0,m),(0,0)),constant_values=-9).reshape(-1,4096,2)
    return cv2.remap(im,q,None,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0).ravel()[:n]
def start(n):
    p=S.ph[n]; P=S.camera(p,W,H); C=np.array(p['position']); R=Ki@P[:,:3]; R/=np.cbrt(np.linalg.det(R)); q=K@R; assert np.allclose(q/q[2,2],P[:,:3]/P[2,2],rtol=2e-3,atol=2),(q/q[2,2],P[:,:3]/P[2,2]); return R,C
def outlines(R,C):
    """points on the model's visible edges: where, the way across the edge in the picture"""
    v=C-M_; k=(N_*v).sum(1)>0; ids=np.flatnonzero(k); q=(A_[ids].reshape(-1,3)-C)@(K@R).T; z=q[:,2].reshape(-1,3); ok=(z>1.5).all(1); u=np.full((len(q),2),-1e4); g=q[:,2]>1.5; u[g]=q[g,:2]/q[g,2:]; u=u.reshape(-1,3,2); ok&=(u[...,0].max(1)>0)&(u[...,0].min(1)<W)&(u[...,1].max(1)>0)&(u[...,1].min(1)<H); ids,u,z=ids[ok],u[ok],z[ok].mean(1)
    im=np.zeros((H,W,3),np.uint8); o=np.argsort(-z); T=np.round(u*16).astype(np.int32); c1=ids+1
    for i in o: x=int(c1[i]); cv2.fillConvexPoly(im,T[i],(x&255,x>>8&255,x>>16),cv2.LINE_8,4)
    idm=im[...,0].astype(np.int32)|im[...,1].astype(np.int32)<<8|im[...,2].astype(np.int32)<<16; on=idm>0; j=np.maximum(idm-1,0); y,x=np.nonzero(on); ray=(np.c_[x,y,np.ones(len(x))].astype(np.float32)@(Ki.T@R).astype(np.float32)); t=((M_[j[y,x]]-C)*N_[j[y,x]]).sum(1)/((ray*N_[j[y,x]]).sum(1)+1e-12); D=np.full((H,W),99.,np.float32); D[y,x]=np.clip(t,0,99)
    nm=np.zeros((H,W,3),np.float32); nm[y,x]=N_[j[y,x]]; e=np.zeros((H,W),bool)
    for ax in (0,1):
        a=[slice(None)]*2; b=[slice(None)]*2; a[ax]=slice(0,-1); b[ax]=slice(1,None); a,b=tuple(a),tuple(b); dd=D[b]-D[a]; bend=(nm[a]*nm[b]).sum(-1)<.85; far=np.abs(dd)>.04; near_a=far&(dd>0)|(~far&bend&on[a]&on[b]); near_b=far&(dd<0); e[a]|=near_a; e[b]|=near_b
    good=np.zeros((H,W),bool); good[y,x]=G_[j[y,x]]; e&=good&on; e[:4]=e[-4:]=False; e[:,:4]=e[:,-4:]=False
    sh=np.where(on,70+60*(nm@np.array([.5,.3,.81],np.float32)),0).astype(np.float32); sh[on]+=40; b=cv2.GaussianBlur(sh,(0,0),1.); gx,gy=cv2.Sobel(b,cv2.CV_32F,1,0),cv2.Sobel(b,cv2.CV_32F,0,1); m=np.hypot(gx,gy); e&=m>25; y,x=np.nonzero(e); d=np.c_[gx[y,x],gy[y,x]]/m[y,x][:,None]; X=C+((np.c_[x,y,np.ones(len(x))]@Ki.T)@R)*D[y,x][:,None]; return X.astype(np.float32),d,None,D[y,x]
def solve_(n,say=True):
    R0,C0=start(n); im=grey(n,2).astype(np.float32); bl=cv2.GaussianBlur(im,(0,0),1.1); gx,gy=cv2.Sobel(bl,cv2.CV_32F,1,0,scale=1/8),cv2.Sobel(bl,cv2.CV_32F,0,1,scale=1/8); loc=np.sqrt(cv2.GaussianBlur(gx*gx+gy*gy,(0,0),25))+1.5; gx/=loc; gy/=loc
    rng=np.random.default_rng(1); R,C=R0.copy(),C0.copy()
    def proj(R,C,X): q=(X-C)@(K@R).T; return q[:,:2]/q[:,2:],q[:,2]
    def across(u,d): return np.minimum(np.abs(samp(gx,u)*d[:,0]+samp(gy,u)*d[:,1]),3)
    def score(R,C,X,d): return float(across(proj(R,C,X)[0],d).mean())
    X,d,t,z=outlines(R0,C0)
    if len(X)<800: return None
    before=score(R0,C0,X,d); s=rng.choice(len(X),min(5000,len(X)),False); Xs,ds=X[s],d[s]; u,_=proj(R0,C0,Xs); zz=np.median(z); r=int(min(45,.22*f/zz)); rr=np.arange(-r,r+1,3); g=np.array([[across(u+[a,b],ds).mean() for b in rr] for a in rr]); g-=(rr[:,None]**2+rr[None]**2)*.03/r/r; starts=[]
    for i in np.argsort(-g,axis=None):          # the few best places that are not next to each other
        a,b=rr[i//len(rr)],rr[i%len(rr)]
        if all(np.hypot(a-x,b-y)>5 for x,y in starts): starts.append((a,b))
        if len(starts)==4: break
    def settle(R,C,X,d,reaches):
        for reach in reaches:
            u,q=proj(R,C,X); off=np.arange(-reach,reach+.01,.5); g=np.stack([across(u+o*d,d) for o in off],1)*np.exp(-.5*(off/reach)**2*.8); k=g.argmax(1); top=g[np.arange(len(g)),k]; ok=(top>.8)&(k>0)&(k<len(off)-1)
            a,b,c_=g[np.arange(len(g)),np.maximum(k-1,0)],top,g[np.arange(len(g)),np.minimum(k+1,len(off)-1)]; e=off[k]+.25*(a-c_)/np.minimum(a-2*b+c_,-1e-3); e=e[ok]; do=d[ok]
            Y=(X[ok]-C)@R.T; x_,y_,z_=Y.T; Ju=np.stack([f/z_,0*z_,-f*x_/z_**2],1); Jv=np.stack([0*z_,f/z_,-f*y_/z_**2],1); J=do[:,:1]*Ju+do[:,1:]*Jv; JJ=np.c_[np.cross(Y,J),-J@R]        # turn in the camera's frame, move in the world
            w=1/(1+(e/(reach*.35))**2)**2; dof=max(w.sum()/40,1); A=(JJ*w[:,None]).T@JJ/dof; b_=(JJ*w[:,None]).T@e/dof
            pr=np.r_[np.full(3,1/np.radians(.12)**2),np.full(3,1/.15**2)]/4; dr=cv2.Rodrigues(R@R0.T)[0].ravel(); A+=np.diag(pr); b_-=pr*np.r_[dr,C-C0]; s_=np.linalg.solve(A,b_); R=cv2.Rodrigues(s_[:3])[0]@R; C=C+s_[3:]
        return R,C,np.median(np.abs(e))
    ends=[]
    for a,b in starts:
        C=C0-(R0.T@np.array([a,b,0.]))*zz/f; R,C,_=settle(R0,C,X[s],d[s],(8,6,5,4,4)); ends.append((score(R,C,X[s],d[s]),R,C))
    ends.sort(key=lambda e:-e[0]); lead=ends[0][0]-max([e[0] for e in ends[1:] if np.linalg.norm(e[2]-ends[0][2])>.03] or [0]); _,R,C=ends[0]
    for _ in range(2): X,d,t,z=outlines(R,C); s=rng.choice(len(X),min(9000,len(X)),False); R,C,left=settle(R,C,X[s],d[s],(5,4,3,3,2.5,2.5))
    X,d,_,z=outlines(R,C); after=score(R,C,X,d); mv=proj(R0,C0,X)[0]-proj(R,C,X)[0]; cm=np.median(mv,0)*np.median(z)/f*100; out=dict(R=R,C=C,R0=R0,C0=C0,before=before,after=after,cm=cm,lead=lead,off=left,dist=np.median(z))
    if say: print(n[4:],f"{out['dist']:.0f} m  on the tower {cm.round(1)} cm  moved {np.round((C-C0)*100,1)} cm  turned {np.degrees(np.linalg.norm(cv2.Rodrigues(R@R0.T)[0])):.2f}  match {before:.2f} -> {after:.2f}  ahead by {lead:.3f}  left {left:.2f} px",flush=True)
    return out
if __name__=='__main__':
    names=sys.argv[1:]
    for n in [x for x in names if not os.path.exists(f"clean/pose/{x}.npz") or os.environ.get("AGAIN")]:
        t=time.time(); o=solve_('DJI_'+n)
        if o: np.savez(f'clean/pose/{n}.npz',**o)
        if len(names)<9: print('   ',round(time.time()-t,1),'s')
