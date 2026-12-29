"""antennas, their pipes, mounts and radio boxes, in the coordinates of each mount: u right as seen from outside, h up, v outwards"""
from where import FITTED; import sys; import numpy as np; import frame as Fm; from sector import frame,world,SEC; from build import tube,prism,out_
from panelfit import ROUND
FAST=16
def W(s,p): return world(s,np.array(float(p[0])),float(p[1]),np.array(float(p[2])))
def pipe(s,a,b,r,kind='mount',n=FAST,name='pipe'): return (name,*tube(W(s,a),W(s,b),r,n),kind)
def square(s,a,b,w,t,kind='mount',name='rail'):          # box section bar, w tall and t deep
    A,B=W(s,a),W(s,b); d=(B-A)/np.linalg.norm(B-A); up=np.array([0,1.,0]) if abs(d[1])<.9 else W(s,(0,0,1))-W(s,(0,0,0)); x=np.cross(d,up); x/=np.linalg.norm(x); y=np.cross(x,d); return (name,*prism([A-x*t/2-y*w/2,A+x*t/2-y*w/2,A+x*t/2+y*w/2,A-x*t/2+y*w/2],B-A),kind)
def anglebar(s,a,b,w,kind='mount'):
    A,B=W(s,a),W(s,b); d=(B-A)/np.linalg.norm(B-A); z=W(s,(0,0,1))-W(s,(0,0,0)); x=np.cross(d,z); x/=np.linalg.norm(x); t=.007; v1,f1=prism([A-x*w/2,A+x*w/2,A+x*w/2+z*t,A-x*w/2+z*t],B-A); v2,f2=prism([A-x*w/2,A-x*w/2-z*w,A-x*w/2+x*t-z*w,A-x*w/2+x*t],B-A); return ('angle',np.r_[v1,v2],np.r_[f1,f2+len(v1)],kind)
def loft(rings,cap=True):       # outlines (k,3) one above the other
    k=len(rings[0]); V=np.concatenate(rings); F=[]; i=np.arange(k); j=(i+1)%k
    for q in range(len(rings)-1): F+=[np.c_[i,j,j+k]+q*k,np.c_[i,j+k,i+k]+q*k]
    n=len(V); V=np.r_[V,[rings[0].mean(0)],[rings[-1].mean(0)]]; m=(len(rings)-1)*k; F+=[np.c_[j,i,i*0+n],np.c_[i+m,j+m,i*0+n+1]]; return out_(V,np.concatenate(F))
def outline(w,d,kind,r=.03):    # x across, y outwards with the front at 0; counted round
    p=[]
    if kind=='round':           # an arched front on a shallow tray
        for a in np.linspace(0,np.pi,19): p.append((w/2*np.cos(a),-d*.55+d*.55*np.sin(a)**.8))
        p+=[(-w/2,-d*.8),(-w*.36,-d),(w*.36,-d),(w/2,-d*.8)]
    elif kind=='flat':
        for cx,cy,a0 in ((w/2-r,-r,0),(-w/2+r,-r,90),(-w/2+r,-d+r,180),(w/2-r,-d+r,270)):
            for a in np.radians(a0+np.array([0,22.5,45,67.5,90])): p.append((cx+r*np.cos(a),cy+r*np.sin(a)))
    return np.array(p)
DEPTH=dict(AN1=.17,AN2=.2,AN3=.14,AN4=.2,AW1=.17,AW2=.2,AW3=.14,AW4=.2,AE1=.19,AE2=.19,AE3=.19,AE4=.15,BN1=.25,BW1=.24,BE1=.24,BE2=.22,CN1=.1,CN2=.2,CN3=.19,CN4=.17,CW1=.11,CW2=.18,CW3=.17,CW4=.15,CE1=.11,CE2=.17,CE3=.16,CE4=.15)
def panel(n):
    x=np.load(FITTED+f'pf-{n}.npy'); uc,v,w,b,t,du,dv,yw=x; s=n[:2]; m=(b+t)/2; k='round' if n in ROUND|{'CW2','CW3','CE2','CE3'} else 'flat'; d=DEPTH[n]; O=outline(w,d,k); C,S_=np.cos(yw),np.sin(yw); o=[]
    def ring(h,g=0.,dz=0.):
        q=O*[1-2*g/w,1]; q=np.c_[q[:,0],np.minimum(q[:,1],-g)]; q[:,1]=np.maximum(q[:,1],-d+g); return np.array([W(s,(uc+du*(h-m)+a*C-c*S_,h+dz,v+dv*(h-m)+a*S_+c*C)) for a,c in q])
    o.append((n,*loft([ring(b,.012),ring(b+.012),ring(t-.012),ring(t,.012)]),'panel'))
    # end caps show as a thin line; sockets below
    for h in (b+.035,t-.035): o.append((n+' cap',*loft([ring(h-.0015,-.0015),ring(h+.0015,-.0015)]),'seam'))
    c=max(4,int(w/.055)); 
    for row in ((-d*.35),(-d*.68)):
        for a in np.linspace(-w*.36,w*.36,c): p=(uc+du*(b-m)+a*C-row*S_,b,v+dv*(b-m)+a*S_+row*C); o.append(('socket',*tube(W(s,(p[0],b-.055,p[2])),W(s,(p[0],b+.004,p[2])),.0125,8),'plate'))
    return o
def back(n,h):
    x=np.load(FITTED+f'pf-{n}.npy'); uc,v,w,b,t,du,dv,yw=x; m=(b+t)/2; d=DEPTH[n]; return (uc+du*(h-m)+d*np.sin(yw),h,v+dv*(h-m)-d*np.cos(yw))
def box(s,u0,u1,v0,v1,h0,h1,yaw=0.,fins='back',kind='radio'):
    """radio box with cooling fins on one face"""
    uc,vc=(u0+u1)/2,(v0+v1)/2; w,d=u1-u0,v1-v0; C,S_=np.cos(yaw),np.sin(yaw); P=lambda a,c,h:W(s,(uc+a*C-c*S_,h,vc+a*S_+c*C)); o=[]
    def block(a0,a1,c0,c1,z0,z1,kind,bev=.012):
        q=np.array([(a0+bev,c0),(a1-bev,c0),(a1,c0+bev),(a1,c1-bev),(a1-bev,c1),(a0+bev,c1),(a0,c1-bev),(a0,c0+bev)]); return (kind,*loft([np.array([P(a,c,z) for a,c in q]) for z in (z0,z1)]),kind)
    f=.035 if fins else 0; sg={'back':-1,'front':1}.get(fins)
    if fins in('back','front'):
        c0,c1=(-d/2+f,d/2) if sg<0 else (-d/2,d/2-f); o.append(block(-w/2,w/2,c0,c1,h0,h1,kind)); 
        for a in np.arange(-w/2+.02,w/2-.01,.024): y=(c0-f,c0) if sg<0 else (c1,c1+f); o.append(block(a-.0025,a+.0025,*y,h0+.02,h1-.02,kind,.0005))
    elif fins in ('left','right'):
        a0,a1=(-w/2+f,w/2) if fins=='left' else (-w/2,w/2-f); o.append(block(a0,a1,-d/2,d/2,h0,h1,kind))
        for c in np.arange(-d/2+.02,d/2-.01,.024): y=(a0-f,a0) if fins=='left' else (a1,a1+f); o.append(block(*y,c-.0025,c+.0025,h0+.02,h1-.02,kind,.0005))
    else: o.append(block(-w/2,w/2,-d/2,d/2,h0,h1,kind,.02))
    if fins:                    # carrying handle and sockets
        for a in (-w*.3,w*.3): o.append(('handle',*tube(P(a,0,h1-.004),P(a,0,h1+.045),.007,8),'plate'))
        o.append(('handle',*tube(P(-w*.3-.007,0,h1+.045),P(w*.3+.007,0,h1+.045),.007,8),'plate'))
        for a in np.linspace(-w*.35,w*.35,5): o.append(('socket',*tube(P(a,0,h0-.045),P(a,0,h0+.004),.0115,8),'plate'))
    return o
def can(x,z,h0=58.54,h1=59.06,r=.122):    # ribbed white cylinder with a domed top, on a foot, held off the leg by a bar; x,z in the viewer's metres
    k=32; t=np.arange(k)*2*np.pi/k; hs=[(h0-.03,r*1.08),(h0,r*1.08),(h0+.002,r*.97),(h0+.03,r)]
    n=6; a0=h0+.05; e=(h1-.1-a0)/n
    for i in range(n): a=a0+i*e; hs+=[(a,r),(a+e*.45,r),(a+e*.55,r*.95),(a+e*.9,r*.95)]
    hs+=[(h1-.1,r)]+[(h1-.1+.1*np.sin(q),r*np.cos(q)) for q in np.radians((20,40,58,72,82))]
    o=[('can',*loft([np.array([[x+q*np.cos(a),h,z+q*np.sin(a)] for a in t]) for h,q in hs]),'radio')]
    T=Fm.tubes(h0-.09); c=min(T.values(),key=lambda c:np.hypot(c[0]-x,c[2]-z)); foot=np.array([x,h0-.09,z]); o.append(('can stem',*tube(foot-[0,.12,0],foot+[0,.07,0],.024,12),'mount')); o.append(('can arm',*tube(foot,c,.024,12),'mount')); return o
def clamp(s,p,q,r=.034):        # block between a pipe and what it carries
    A,B=W(s,p),W(s,q); d=B-A; L=np.linalg.norm(d); d=d/L; x=np.cross(d,[0,1,0]); x/=np.linalg.norm(x); y=np.array([0,1.,0]); return ('clamp',*prism([A-x*.05-y*.035,A+x*.05-y*.035,A+x*.05+y*.035,A-x*.05+y*.035],B-A),'plate')
def hoop(s,c,r,h):               # U-bolt round a pipe, drawn as a short collar
    return ('collar',*tube(W(s,(c[0],h-.022,c[1])),W(s,(c[0],h+.022,c[1])),r,16),'plate')
def tie(s,a,b,r=.03):           # a pipe that runs on in this direction to the leg it meets
    A,B=W(s,a),W(s,b); d=(B-A)/np.linalg.norm(B-A); T=Fm.tubes(A[1]); own=min(Fm.G,key=lambda g:np.linalg.norm(T[g+'c']-W(s,(0,A[1],-1)))); best=None
    for g in Fm.G:
        m=np.mean([T[k] for k in T if k[:2]==g],0); q=(m-A)*[1,0,1]; f=q@(d*[1,0,1]); off=np.linalg.norm(q-f*d*[1,0,1])
        if f>1.0 and off<.6 and (best is None or off<best[0]): best=(off,f)
    L=(best[1]-.14) if best else np.linalg.norm(B-A)
    return ('tie',*tube(A,A+d*L,r,FAST),'mount'),best
PIPES={}                        # section: [(bottom u,h,v),(top u,h,v),radius, panel it carries]
PIPES['AN']=[((-1.6,57.2,.24),(-1.56,60.12,.2),.03,'AN1'),((-.8,57.3,.2),(-.76,60.2,.18),.03,'AN2'),((.86,57.2,.1),(.85,60.15,.1),.035,'AN3'),((1.66,57.1,.08),(1.76,60.5,.06),.035,'AN4'),((-.25,56.95,.36),(-.2,59.3,.18),.03,None)]
PIPES['AW']=[((-1.68,57.25,-.02),(-1.63,60.05,-.04),.03,'AW1'),((-.85,57.2,-.08),(-.8,60.2,-.1),.03,'AW2'),((.72,57.0,-.18),(.8,59.95,-.18),.035,'AW3'),((1.55,57.0,-.24),(1.62,60.35,-.26),.035,'AW4'),((-.56,57.15,-.02),(-.44,60.0,-.1),.03,None)]
PIPES['AE']=[((-1.62,57.2,-.26),(-1.6,60.05,-.26),.03,'AE1'),((-.25,56.95,-.27),(-.3,60.15,-.27),.035,'AE2'),((.58,57.1,-.26),(.52,60.0,-.22),.03,'AE3'),((1.58,56.65,-.24),(1.54,59.95,-.24),.035,'AE4'),((.26,56.95,-.27),(.16,59.7,-.24),.03,None),((-.15,59.3,-.43),(-.17,60.15,-.43),.03,None)]
PIPES['BN']=[((-2.0,47.4,.12),(-2.04,49.9,.03),.036,None),((-.79,47.4,.12),(-.82,49.9,.02),.036,None),((-.18,47.4,.12),(-.2,49.92,.02),.036,None),((.44,47.4,.12),(.4,49.93,.02),.036,None),((1.7,47.3,.07),(1.66,50.0,.04),.036,'BN1')]
PIPES['BW']=[((-1.87,47.4,.03),(-1.81,49.85,.03),.036,None),((-.66,47.35,.05),(-.57,49.85,.03),.036,None),((-.04,47.35,.05),(.03,49.85,.03),.036,None),((.57,47.35,.05),(.68,49.85,.03),.036,None),((1.86,47.3,.0),(1.92,49.9,.03),.036,'BW1')]
PIPES['BE']=[((-1.73,47.3,-.16),(-1.79,49.8,-.18),.036,'BE1'),((-.53,47.35,-.18),(-.58,49.8,-.18),.036,None),((.68,47.35,-.15),(.64,49.8,-.18),.036,None),((1.92,47.3,-.2),(1.88,49.95,-.12),.036,'BE2')]
PIPES['CN']=[((-1.52,38.85,-.02),(-1.82,41.72,-.1),.03,'CN1'),((-.6,38.7,.0),(-.82,42.3,-.09),.03,'CN2'),((.67,39.05,.04),(.43,42.1,-.1),.03,'CN3'),((1.67,39.1,.02),(1.42,42.1,-.07),.03,'CN4')]
PIPES['CW']=[((-1.67,39.0,.04),(-1.64,42.0,-.03),.03,'CW1'),((-.67,39.0,.06),(-.7,42.3,-.1),.03,'CW2'),((.61,39.0,.07),(.53,42.15,-.12),.03,'CW3'),((1.6,39.0,-.03),(1.54,42.0,-.11),.03,'CW4')]
PIPES['CE']=[((-1.48,38.95,-.22),(-1.61,41.85,-.21),.03,'CE1'),((-.49,39.0,-.12),(-.53,42.35,-.32),.03,'CE2'),((.72,39.0,-.1),(.64,42.1,-.24),.03,'CE3'),((1.74,38.95,-.13),(1.63,42.0,-.17),.03,'CE4')]
RADIO=[('AN',.62,1.02,-.38,-.03,59.08,59.86,0,'back'),('AN',.57,.92,-.35,-.1,57.98,58.6,0,'back'),('AN',1.83,1.99,-.2,.3,59.45,59.97,0,'right'),('AN',1.45,1.66,-.45,-.05,58.75,59.3,0,'left'),('AN',-.92,-.62,-.1,.1,58.75,59.55,0,'back'),('AN',-.23,-.11,-.1,.28,58.8,59.25,0,None),('AN',-.23,.2,-1.1,-.88,58.75,59.28,0,'back'),
 ('AW',.55,1.0,-.65,-.34,59.03,59.77,0,'back'),('AW',.5,.85,-.62,-.38,58.02,58.55,0,'back'),('AW',1.84,2.0,-.48,.0,59.35,59.9,0,'right'),('AW',1.45,1.67,-.72,-.34,58.75,59.3,0,'left'),('AW',-1.02,-.7,-.35,-.14,58.75,59.55,0,'back'),('AW',-.53,-.13,-.05,.05,58.65,59.12,-1.15,None),('AW',-.35,.1,-1.36,-1.13,58.75,59.3,0,'back'),
 ('AE',1.29,1.7,-.75,-.4,59.0,59.75,0,'back'),('AE',1.46,1.82,-.73,-.48,57.98,58.55,0,'back'),('AE',-.31,.11,-.72,-.48,59.42,59.95,.62,'back'),('AE',-.5,-.27,-.78,-.4,58.72,59.25,0,'left'),('AE',-1.74,-1.41,-.55,-.34,58.68,59.42,0,'back'),('AE',.01,.15,-.46,-.33,58.68,59.1,0,None),('AE',.2,.34,-.46,-.33,58.66,59.08,0,None),('AE',-.28,.16,-1.51,-1.28,58.75,59.3,0,'back'),
 ('BN',1.33,1.55,-.2,.13,48.68,49.4,0,'left'),('BN',1.79,1.97,-.18,.13,48.68,49.4,0,'right'),('BW',1.57,1.79,-.24,.12,48.62,49.32,.05,'left'),('BW',2.03,2.21,-.16,.2,48.62,49.32,.2,'right'),('BE',-2.08,-1.9,-.54,-.14,48.52,49.35,0,'left'),('BE',-1.67,-1.45,-.46,-.14,48.52,49.35,0,'right'),('BE',1.5,1.77,-.41,-.04,48.65,49.4,.05,'left'),('BW',.0,.38,-1.58,-1.42,48.72,49.2,0,'back'),
 ('CN',.46,.77,-.56,-.36,39.95,40.52,0,'back'),('CN',-.86,-.64,-.46,-.27,39.86,40.24,0,'back'),('CN',.0,.23,-1.46,-1.2,41.22,41.6,0,'front'),('CW',.49,.8,-.55,-.34,39.95,40.52,0,'back'),('CW',-.84,-.61,-.41,-.22,39.88,40.24,0,'back'),('CW',.03,.27,-1.52,-1.26,41.22,41.62,0,'front'),('CE',.6,.9,-.69,-.42,39.95,40.55,0,'back'),('CE',-.76,-.51,-.6,-.41,39.9,40.3,0,'back'),('CE',.12,.36,-1.61,-1.35,41.2,41.57,0,'front')]
BOXES=[('AE',1.82,58.58,-.25),('AW',.05,58.6,.17)]          # small white ones on the inside of two legs
CANS=[(2.09,-.64),(.11,-1.48),(.40,.63),(-.01,-2.57)]
def along(a,b,u): f=(u-a[0])/(b[0]-a[0]); return tuple(np.array(a)+(np.array(b)-np.array(a))*f)
def on(p,h): a,b=p[0],p[1]; f=(h-a[1])/(b[1]-a[1]); return a[0]+(b[0]-a[0])*f,a[2]+(b[2]-a[2])*f
def mounts():
    o=[]; info=[]
    def rails(s,a,b,r,kind='pipe',w=.09,t=.08,ext=True):
        o.append(pipe(s,a,b,r,name='rail') if kind=='pipe' else square(s,a,b,w,t))
        for p in PIPES[s]:       # a clamp wherever a pipe crosses
            h=a[1]; u,v=on(p,h); 
            if min(p[0][1],p[1][1])+.05<h<max(p[0][1],p[1][1]) and min(a[0],b[0])-.05<u<max(a[0],b[0])+.05: q=along(a,b,u); o.append(clamp(s,(u,q[1],q[2]),(u,q[1],v+(.045 if v>q[2] else -.045)))); 
    A={'AN':dict(top=((-1.88,59.74,.17),(1.98,59.72,-.05)),mid=((-1.92,58.6,.2),(1.92,58.6,-.05)),low=((-1.97,57.87,.0),(1.9,57.87,-.25)),arm=(.02,-.1),pole=(0.,-1.18)),
       'AW':dict(top=((-2.1,59.68,-.08),(1.95,59.62,-.35)),mid=((-1.95,58.6,-.1),(1.85,58.6,-.27)),low=((-1.95,57.88,-.35),(1.85,57.86,-.49)),arm=(-.08,-.12),pole=(-.13,-1.45)),
       'AE':dict(top=((-1.82,59.6,-.31),(1.88,59.62,-.29)),mid=((-1.88,58.53,-.41),(1.86,58.53,-.41)),low=((-1.85,57.79,-.56),(1.86,57.83,-.6)),arm=(-.07,-.1),pole=(-.07,-1.6))}
    for s,m in A.items():
        rails(s,*m['top'],.043); rails(s,*m['mid'],0,'square'); rails(s,*m['low'],0,'square')
        T=Fm.tubes(58.6); leg=min(Fm.G,key=lambda g:np.linalg.norm(T[g+'c']-W(s,(0,58.6,-1.7)))); 
        for u,rail in zip(m['arm'],('mid','low')):
            q=along(*m[rail],u); c=Fm.tubes(q[1])[leg+'c']; oo,a_,d_,_=frame(s); L=np.array([c[0],c[2]])-oo; o.append(pipe(s,q,(L@a_,q[1],L@d_-.02),.057));  
            for z in (-.07,.07): o.append(('plate',*prism([W(s,(L@a_-.17,q[1]+z,L@d_+.1)),W(s,(L@a_+.17,q[1]+z,L@d_+.1)),W(s,(L@a_+.17,q[1]+z,L@d_-.28)),W(s,(L@a_-.17,q[1]+z,L@d_-.28))],np.array([0,.015,0])),'plate'))
        u,v=m['pole']; o.append(pipe(s,(u,57.3,v+.02),(u,59.55,v),.05)); info.append((s,'pole'))
        for i in (0,1): # uprights between the two level arms
            q=(-.55,.55)[i]; o.append(square(s,along(*m['mid'],q),along(*m['low'],q),.06,.06))
    for s,a,b in (('AN',(-1.66,57.87,-.03),(-1.64,57.9,-1.6)),('AN',(1.76,58.3,-.1),(1.6,58.35,-1.)),('AW',(-1.87,57.88,-.36),(-1.86,57.9,-1.7)),('AW',(1.38,58.6,-.3),(1.02,58.6,-1.75)),('AE',(-1.68,57.8,-.58),(-1.69,57.85,-1.8)),('AE',(1.66,58.58,-.6),(1.24,58.6,-1.8))):
        p,i=tie(s,a,b); o.append(p); info.append((s,i))
    B={'BN':dict(top=((-2.1,49.55,-.03),(1.72,49.52,-.03)),low=((-2.1,48.47,.03),(.88,48.47,.03)),on=((.86,48.47,.03),(1.9,48.47,.0)),L=(-1.13,-.03,-.34,-.67),R=(.82,-.03,-.08,-.72),ring=(-.18,-.9),ties=(((-1.33,49.6,-.08),(-2.12,49.7,-1.75)),((-1.3,48.52,-.02),(-2.0,48.6,-1.35)))),
       'BW':dict(top=((-1.88,49.52,-.02),(1.95,49.4,-.03)),low=((-1.92,48.42,-.02),(1.02,48.38,-.02)),on=((1.0,48.38,-.02),(1.78,48.36,-.05)),L=(-.93,-.07,-.12,-.67),R=(.98,-.07,.16,-.72),ring=(.03,-.92),ties=(((-1.1,49.58,-.08),(-1.58,49.68,-1.65)),((-1.1,48.48,-.05),(-1.58,48.6,-1.6)))),
       'BE':dict(top=((-1.86,49.45,-.22),(1.92,49.46,-.18)),low=((-1.02,48.33,-.25),(1.04,48.33,-.25)),on=((1.02,48.33,-.25),(1.82,48.35,-.22)),L=(-.9,-.32,-.08,-.9),R=(.99,-.29,.2,-.92),ring=(.06,-1.13),ties=(((-1.08,49.5,-.28),(-1.62,49.62,-1.75)),((-1.1,48.42,-.3),(-1.62,48.52,-1.75))))}
    for s,m in B.items():
        rails(s,*m['top'],0,'square',.095,.08); rails(s,*m['low'],0,'square',.095,.08); rails(s,*m['on'],.045)
        if s=='BE': rails(s,(-1.82,48.36,-.24),(-1.0,48.33,-.25),.045)
        for (u0,v0,u1,v1) in (m['L'],m['R']):
            ht=along(*m['top'],u0)[1]; hb=along(*m['low'],np.clip(u0,m['low'][0][0],m['low'][1][0]))[1]; P=lambda f,h:(u0+(u1-u0)*f,h,v0+(v1-v0)*f)
            o.append(square(s,P(-.02,ht),P(1.05,ht),.075,.06)); o.append(square(s,P(-.02,hb),P(1.05,hb),.075,.06))
            for f in (.03,.97): o.append(square(s,P(f,hb+.03),P(f,ht-.03),.06,.06))
            o.append(anglebar(s,P(.06,hb+.06),P(.94,ht-.06),.05)); o.append(anglebar(s,P(.06,ht-.06),P(.94,hb+.06),.05))
        cu,cv=m['ring']; hs=[along(*m['top'],0)[1],along(*m['low'],0)[1]]
        T=Fm.tubes(hs[0]); leg=min(Fm.G,key=lambda g:np.linalg.norm(T[g+'c']-W(s,(cu,hs[0],cv-.1))))
        for h in hs:             # what holds the frame to the leg: a plate at the point of the V, and a bracket round the leg
            c=Fm.tubes(h); oo,a_,d_,_=frame(s); M=np.mean([c[k] for k in c if k[:2]==leg],0); L=np.array([M[0],M[2]])-oo; lu,lv=L@a_,L@d_
            for z in (-.055,.043): o.append(('plate',*prism([W(s,q) for q in ((cu-.12,h+z,cv+.2),(cu+.12,h+z,cv+.2),(lu+.2,h+z,lv+.17),(lu-.2,h+z,lv+.17))],np.array([0,.012,0])),'plate'))
            for g in (.17,-.2): o.append(square(s,(lu-.24,h,lv+g),(lu+.24,h,lv+g),.12,.02,'plate','bracket'))
            for q in (-.19,.19): o.append(pipe(s,(lu+q,h,lv-.24),(lu+q,h,lv+.21),.011,'plate',8,'stud'))
        o.append(pipe(s,(cu,hs[1]-.1,cv+.12),(cu,hs[0]+.12,cv+.12),.045))
        for a,b in m['ties']: p,i=tie(s,a,b,.032); o.append(p); info.append((s,i))
    C={'CN':dict(top=((-1.88,40.32,-.13),(1.86,40.58,-.05)),low=((-1.72,39.6,-.36),(1.82,39.84,-.28)),arm=(-.05,.03),pole=((.09,39.05,-1.33),(-.1,41.25,-1.37)),ties=(((-1.7,39.64,-.4),(-2.38,39.67,-1.22)),((1.5,40.2,-.2),(.6,39.93,-1.15)))),
       'CW':dict(top=((-1.88,40.5,-.06),(1.95,40.48,-.15)),low=((-1.92,39.73,-.28),(1.85,39.74,-.35)),arm=(-.03,-.0),pole=((-.05,39.15,-1.33),(-.03,41.25,-1.36)),ties=(((-1.75,40.22,-.22),(-2.4,40.23,-.68)),((1.5,40.27,-.22),(.2,40.28,-1.45)))),
       'CE':dict(top=((-1.82,40.44,-.28),(1.98,40.46,-.21)),low=((-1.72,39.7,-.52),(1.98,39.7,-.42)),arm=(.08,.05),pole=((.11,39.05,-1.52),(.14,41.25,-1.5)),ties=(((-1.65,39.76,-.52),(-2.4,39.82,-1.2)),((1.55,39.9,-.38),(.7,39.87,-1.18))))}
    for s,m in C.items():
        rails(s,*m['top'],.045); rails(s,*m['low'],.045); a,b=m['pole']; o.append(pipe(s,a,b,.057))
        for u,r in zip(m['arm'],('top','low')):
            q=along(*m[r],u); pu,pv=on((a,b),q[1]); o.append(square(s,q,(pu,q[1],pv),.1,.1)); c=Fm.tubes(q[1]); leg=min(Fm.G,key=lambda g:np.linalg.norm(c[g+'c']-W(s,(pu,q[1],pv)))); o.append(('bracket',*tube(W(s,(pu,q[1],pv)),c[leg+'c'],.045,12),'mount')); o.append(hoop(s,(pu,pv),.075,q[1]))
        for a,b in m['ties']: p,i=tie(s,a,b,.03); o.append(p); info.append((s,i))
    return o,info
def antenna_parts():
    o=[]
    for s,ps in PIPES.items():
        for a,b,r,n in ps:
            o.append(pipe(s,a,b,r))
            if n:
                x=np.load(FITTED+f'pf-{n}.npy')
                for h in (x[3]+.22,x[4]-.22):
                    if a[1]<h<b[1]: u,v=on((a,b),h); o.append(clamp(s,(u,h,v),back(n,h))); o.append(hoop(s,(u,v),r+.012,h))
    for n in DEPTH: o+=panel(n)
    for s,*b in RADIO: o+=box(s,*b)
    for c in CANS: o+=can(*c)
    from sector import local
    for s,x,h,z in BOXES: u,_,v=local(s,np.array([[x,h,z]]))[0]; o+=box(s,u-.14,u+.14,v-.09,v+.09,h-.17,h+.16,0,None)
    m,i=mounts(); return o+m,i
if __name__=='__main__':
    p,i=antenna_parts(); print(len(p),'parts',sum(len(x[2]) for x in p),'triangles'); print(i)
