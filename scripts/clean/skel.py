"""skel.py: the three legs as one symmetrical frame. dir angles and taper from the fitted lines; sections fitted as a whole."""
from where import FITTED; import sys; from fit import *
Z=np.load(FITTED+'line.npz'); G=('01','12','20'); at=lambda g,h:Z[g][0]+Z[g][1]*(h-34)
def frame(h):
    q=np.array([at(g,h) for g in G]); m=q.mean(0); r=np.linalg.norm(q-m,axis=1).mean(); a=np.unwrap(np.arctan2((q-m)[:,1],(q-m)[:,0])); step=np.sign(a[1]-a[0])*2*np.pi/3; return m,r,np.mean(a-np.arange(3)*step),step
gap=.314
def tubes(m,r,phi,step,h,gap=gap):
    out={}
    for q,g in enumerate(G):
        t=phi+q*step; o=np.array([np.cos(t),np.sin(t)]); s=np.array([-o[1],o[0]]); R=gap/np.sqrt(3); L=m+r*o; nx=G[(q+1)%3]; 
        # tube along the side shared with the neighbour
        for name in (g+'c',g+g[0],g+g[1]):
            if name[2]=='c': d=R*o
            else:
                other=[x for x in G if x!=g and name[2] in x][0]; j=G.index(other); v=np.array([np.cos(phi+j*step),np.sin(phi+j*step)])-o; d=R*(-.5*o+np.sign(v@s)*np.sqrt(3)/2*s)
            p=L+d; out[name]=np.array([p[0],h,p[1]])
    return out
if __name__=='__main__':
    lo,hi=map(float,sys.argv[1:3]); straight=len(sys.argv)>3; m0,r0,p0,st=frame(max(lo,12.75)); m1,r1,p1,st=frame(max(hi,12.75))
    if straight: v0,_,_,_=frame(12.75); v1,_,_,_=frame(20.); lean=(v1-v0)/7.25; m0=v0+lean*(lo-12.75); m1=v0+lean*(hi-12.75)
    mk=lambda x:(tubes(m0+x[:2],r0+x[4],p0,st,lo,gap+x[6]),tubes(m1+x[2:4],r1+(x[4] if straight else x[5]),p1,st,hi,gap+x[6])); b0,b1=mk(np.zeros(7)); C={}
    for g in G:
        A=np.mean([b0[k] for k in b0 if k[:2]==g],0);B=np.mean([b1[k] for k in b0 if k[:2]==g],0); w=A-np.array([c[0],A[1],c[1]]); C[g]=cams(A,B,12,away=w/np.linalg.norm(w),least=1.)
    def score(x,b,n=40): a,t=mk(x); return np.mean([edges(C[k[:2]],a[k],t[k],.0302,b,n) for k in a])
    for g in G: print(g,len(C[g]),end=' ')
    x,q=max([solve(lambda x:score(x,3.,30),[dx,dz,dx,dz,0,0,g],[.04,.02]) for g in (.04,.08,.12) for dx,dz in ((0,0),(.06,.04))],key=lambda t:t[1]) if straight else solve(lambda x:score(x,3.),np.zeros(7),[.04,.02]); x,q=solve(lambda x:score(x,1.2),x,[.02,.01,.005,.002]); print(lo,hi,'score',round(q,3),'before',round(score(np.zeros(7),1.2),3),'moved cm',np.round(x*100,1),'gap',round(gap+x[6],3),'side',np.round((r0+x[4])*np.sqrt(3),3),flush=True); a,t=mk(x); np.savez(FITTED+f'sk-{lo:g}.npz',**{k:np.r_[a[k],t[k],.0302,q] for k in a})
