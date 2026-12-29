"""turns the fitted parts into triangles; parts() -> list of (name, vertices, faces, colour)"""
import numpy as np
def out_(V,F):      # every face of a convex piece turned to look outwards
    a=V[F]; n=np.cross(a[:,1]-a[:,0],a[:,2]-a[:,0]); m=((a.mean(1)-V.mean(0))*n).sum(1)<0; F=F.copy(); F[m]=F[m][:,::-1]; return V,F
def tube(A,B,r,n=14):
    A,B=np.array(A,float),np.array(B,float); d=(B-A)/np.linalg.norm(B-A); x=np.cross(d,[0,1,0] if abs(d[1])<.9 else [1,0,0]); x/=np.linalg.norm(x); y=np.cross(d,x); t=np.arange(n)*2*np.pi/n; R=r*(np.cos(t)[:,None]*x+np.sin(t)[:,None]*y)
    V=np.r_[A+R,B+R,[A],[B]]; i=np.arange(n); j=(i+1)%n; return out_(V,np.r_[np.c_[i,j,j+n],np.c_[i,j+n,i+n],np.c_[j,i,i*0+2*n],np.c_[i+n,j+n,i*0+2*n+1]])
def prism(poly,e):      # flat outline (k,3) pushed along e; outline convex or star-shaped about its mean
    p=np.array(poly,float); k=len(p); V=np.r_[p,p+e,[p.mean(0)],[p.mean(0)+e]]; i=np.arange(k); j=(i+1)%k; return out_(V,np.r_[np.c_[i,j,j+k],np.c_[i,j+k,i+k],np.c_[j,i,i*0+2*k],np.c_[i+k,j+k,i*0+2*k+1]])
def angle(A,B,V,N,a,b,g,t=.0095):       # heel line A-B, one leg down -V, one leg along g*N
    v1,f1=prism([A,A-a*V,A-a*V+g*t*N,A+g*t*N],B-A); v2,f2=prism([A,A+g*b*N,A+g*b*N-t*V,A-t*V],B-A); return np.r_[v1,v2],np.r_[f1,f2+len(v1)]
def parts():
    L=np.load('clean/legs.npz'); R=np.load('clean/rods.npz'); B=np.load('clean/braces.npz'); out=[]; h0,h1=12.95,18.65; lo,hi=12.83,18.80; r=.0302
    at=lambda k,h:L[k][:3]+(L[k][3:6]-L[k][:3])*(h-h0)/(h1-h0)
    for k in L.files: out.append(('leg '+k,*tube(at(k,lo),at(k,hi),r,20),'tube'))
    for key in R.files:
        x,y=key.split('|'); p,s,par,q=R[key]; P0,P1=(L[k][3:6] for k in (x,y)); d=[(L[k][:3]-L[k][3:6]) for k in (x,y)]; ln=np.linalg.norm(sum(d)/2); m=np.arange(-1,17); m=m[(s+m*p>-.12)&(s+m*p<ln+.1)]
        pt=lambda w,i:(P0+d[0]*(s+i*p)/ln) if w==0 else (P1+d[1]*(s+i*p)/ln)
        for i in m:
            out.append(('rod',*tube(pt(0,i),pt(1,i),.0095,8),'rod'))
            if i+1 in m: w=0 if (i+int(par))%2==0 else 1; out.append(('rod',*tube(pt(w,i),pt(1-w,i+1),.0095,8),'rod'))
    for k in B.files:
        b=B[k]; out.append(('brace '+k,*angle(b[:3],b[3:6],b[10:13],b[13:16],b[6],b[7],b[8]),'brace'))
    # plates: places seen in the photos, sizes read off them by eye, thickness assumed
    for i,j in ('01','12','20'):
        g=i+j; ks=(g+'c',g+i,g+j)
        for h,sg in ((12.80,1),(12.765,-1),(18.865,1),(18.83,-1)):
            T=np.array([at(k,h) for k in ks]); m=T.mean(0); o=(T-m); u=o/np.linalg.norm(o,axis=1)[:,None]; cor=[]
            for q in range(3):
                n=u[q]; t=np.cross([0,1,0],n); cor+= [T[q]+n*.075-t*.075,T[q]+n*.075+t*.075]
            ang=[np.arctan2((p-m)[2],(p-m)[0]) for p in cor]; cor=[cor[x] for x in np.argsort(ang)]; out.append(('flange',*prism(cor,np.array([0,.03,0])),'plate'))
            if sg>0:
                for q in range(3):
                    n=u[q]; t=np.cross([0,1,0],n)
                    for w in (-1,1): p=T[q]+n*.045+t*w*.058; out.append(('bolt',*tube(p-[0,.075,0],p+[0,.075,0],.0125,6),'bolt'))
    for k,(a,b) in {0:('200','010'),1:('011','121'),2:('122','202')}.items():
        N=B[f'{k} fall top'][13:16]
        for leg,oth in ((a,b),(b,a)):
            for h,w,t in ((15.80,.27,.40),(13.0,.24,.26),(18.60,.24,.26)):
                p=at(leg,h); up=at(leg,h+1)-at(leg,h); up/=np.linalg.norm(up); s=at(oth,h)-p; s=s-up*(s@up); s/=np.linalg.norm(s); q=p+s*.022-N*.006; out.append(('gusset',*prism([q-up*t/2,q+up*t/2,q+up*t/2*.8+s*w,q-up*t/2*.8+s*w],N*.012),'plate'))
    return out,L,B,at
if __name__=='__main__':
    p=parts()[0]; print(len(p),'parts',sum(len(x[2]) for x in p),'triangles')
