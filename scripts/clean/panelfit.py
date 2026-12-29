# panelfit.py NAME...: each panel's upright and level edges fitted to the photos of the slow flights -> clean/pf-NAME.npy (uc, v front, width, bottom, top, du/dh, dv/dh, yaw)
from where import FITTED; import sys; from fit import *; from sector import frame,world; from panels0 import P0
ROUND={'AN2','AN4','AW2','AW4','AE1','AE2','AE3','CN1','CN2','CN3','CN4','CW1','CW4','CE1','CE4'}
def corners(n,x):
    uc,v,w,b,t,du,dv,yw=x; m=(b+t)/2; s=n[:2]; c_,s_=np.cos(yw),np.sin(yw)
    def P(a,h,back=0.): u=uc+du*(h-m)+a*c_-back*s_*-1*-1; vv=v+dv*(h-m)+a*s_-back*c_; return world(s,np.array(u),h,np.array(vv))
    return P
def views(n,x,fast=False,num=16):
    s=n[:2]; o,a,d,_=frame(s); uc,v,w,b,t=x[:5]; M=world(s,np.array(uc),(b+t)/2,np.array(v)); r=[]
    for k,p in S.ph.items():
        i=int(k[4:]); 
        if not fast and (347<=i<=502 or 859<=i<=871 or 100<=i<=185): continue
        q=np.array(p['position'])-M; L=np.linalg.norm(q); h=np.hypot(q[0],q[2]); az=np.degrees(np.arccos(np.clip((q[0]*d[0]+q[2]*d[1])/h,-1,1))); el=np.degrees(np.arctan2(abs(q[1]),h))
        if az>56 or el>50 or L>24: continue
        P=S.camera(p,2736,1824); X=np.array([world(s,np.array(uc),hh,np.array(v)) for hh in (b,t)]); z=np.c_[X,[1,1]]@P.T; u=z[:,:2]/z[:,2:]
        if (z[:,2]<2).any() or (u<15).any() or (u>[2720,1808]).any(): continue
        r.append((L+az*.12+el*.05,k,P,q/L))
    r.sort(key=lambda g:g[0]); keep=[]; r=sorted(r,key=lambda g:-abs(g[3]@np.array([a[0],0,a[1]])))[:5]+r
    for g in r:
        if all(g[3]@z[3]<np.cos(np.radians(4)) for z in keep): keep.append(g)
        if len(keep)==num: break
    return keep
def fitone(n,fast=False):
    u,v,b,t,w=P0[n]; x0=np.array([u,v,w,b,t,0,0,0.]); back=.07 if n in ROUND else .0; C=views(n,x0,fast)
    if len(C)<3: return x0,0,len(C),[]
    def lines(x):
        P=corners(n,x); W=x[2]/2; b,t=x[3:5]; return [(P(-W,b+.05,back),P(-W,t-.05,back)),(P(W,b+.05,back),P(W,t-.05,back)),(P(-W*.85,t),P(W*.85,t)),(P(-W*.85,b),P(W*.85,b))]
    pen=lambda x:.6*abs(x[5])+.5*abs(x[6])+.15*abs(x[7])+.3*abs(x[1]-v)+.15*abs(x[2]-w)
    x=x0.copy(); sc=np.array([1,1,1,1,1,.8,.8,3.])
    for blur,steps in ((3.,(.06,.03)),(1.6,(.02,.01)),(.9,(.006,.003))):
        f=lambda y:sum(q*edges(C,*l,0,blur,40) for q,l in zip((1,1,.7,.7),lines(y*sc)))/3.4-pen(y*sc); y,b=solve(f,x/sc,steps); x=y*sc
    return x,b,len(C),[round(float(edges(C,*l,0,.9,40)),2) for l in lines(x)]
if __name__=='__main__':
    for n in sys.argv[1:]:
        x,b,k,e=fitone(n); np.save(FITTED+f'pf-{n}.npy',x); print(n,k,'photos',round(float(b),3),e,np.round(x,3),flush=True)
