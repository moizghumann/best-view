"""bracesall.py section...: the crossing angles of a section, two crosses per side (one below 12.8 m), started from the second section"""
from where import FITTED; import sys; from fit import *; import frame as Fm
FL={0:(.72,6.74),1:(6.74,12.77),**{n:(12.77+6.195*(n-2),18.965+6.195*(n-2)) for n in range(2,10)}}
def loc(P,k):      # -> metres in from the nearer corner tube, height, metres out
    a,b,d,N=Fm.side(k,P[1]); e=(P-a)@d; L=np.linalg.norm(b-a); return (e if e<L/2 else L-e),P[1],float((P-a)@N)
def put(k,left,inn,h,out): a,b,d,N=Fm.side(k,h); return (a+d*inn if left else b-d*inn)+N*out
if __name__=='__main__':
    B=np.load('clean/braces-s2.npz'); nom={}
    for name in ('fall top','fall low','rise top','rise low'):
        v=np.array([[*loc(B[f'{k} {name}'][:3],k),*loc(B[f'{k} {name}'][3:6],k)] for k in (0,1)]); nom[name]=v.mean(0); print(name,np.round(v,3).tolist())
    np.savez(FITTED+'nominal.npz',**nom); lo2,hi2=FL[2]; mid2=(lo2+hi2)/2
    for s in map(int,sys.argv[1:]):
        lo,hi=FL[s]; mid=(lo+hi)/2; out={}
        for k in (0,1,2):
            for name in nom:
                n=nom[name]; g=-1 if 'fall' in name else 1; sh=lambda h:(h-lo2+lo if abs(h-lo2)<1 else h-hi2+hi if abs(h-hi2)<1 else h-mid2+mid)
                A,Bq=put(k,True,n[0],sh(n[1]),n[2]),put(k,False,n[3],sh(n[4]),n[5]); d=(Bq-A)/np.linalg.norm(Bq-A); N=Fm.side(k,(A[1]+Bq[1])/2)[3]; V=np.cross(N,d); V*=np.sign(V[1]); C=cams(A,Bq,12,away=N,least=1.2)
                f=lambda bl,la=.089:lambda x:np.mean([edges(C,A+x[0]*V+x[1]*N+o,Bq+x[2]*V+x[3]*N+o,0,bl,40) for o in (0*V,-la*V,g*la*N)])
                r=[solve(f(2.5),[p,0,q,0],[.03,.015]) for p in (-.06,0,.06) for q in (-.06,0,.06)]; x,q=max(r,key=lambda t:t[1]); x,q=solve(f(1.),x,[.01,.005,.002]); sz=max((f(1.,la)(x),la) for la in (.051,.064,.076,.089,.102))[1]; out[f'{k} {name}']=np.r_[A+x[0]*V+x[1]*N,Bq+x[2]*V+x[3]*N,.089,sz,g,q,V,N]; print(s,k,name,len(C),'moved cm',np.round(x*100,1),'score',round(q,3),'size',sz,flush=True)
        np.savez(FITTED+f'braces-n{s}.npz',**out)
