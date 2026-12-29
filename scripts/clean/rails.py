"""rails.py section...: the two rails of each of the four ladder frames"""
import sys; from bracesall import *
RUN={'0':(0,True,(.72,1.6),(.06,.06)),'1':(1,True,(.7,1.57),(.2,.1)),'2a':(2,True,(1.68,2.55),(.05,.05)),'2b':(2,False,(.62,1.57),(.08,.08))}
if __name__=='__main__':
    for s in map(int,sys.argv[1:]):
        lo,hi=FL[s]; lo+=.1; hi-=.1; out={}
        for r,(k,left,ins,outs) in RUN.items():
            for j,(i0,o0) in enumerate(zip(ins,outs)):
                A,B=put(k,left,i0,lo,o0),put(k,left,i0,hi,o0); d=Fm.side(k,lo)[2]; N=Fm.side(k,lo)[3]; C=cams(A,B,12,away=N,least=1.); mk=lambda x:(A+x[0]*d+x[1]*N,B+x[2]*d+x[3]*N); f=lambda bl,w=.022:lambda x:edges(C,*mk(x),w,bl,60)
                g=sorted([(f(2.5)([a,n,a,n]),a,n) for a in np.arange(-.12,.121,.02) for n in np.arange(-.16,.161,.04)],reverse=True)[:3]; x,q=max([solve(f(2.),[a,n,a,n],[.02,.01]) for _,a,n in g],key=lambda t:t[1]); x,q=solve(f(1.),x,[.005,.002]); w=max((f(1.,w)(x),w) for w in np.arange(.012,.041,.003)); P,Q=mk(x); out[f'{r} {j}']=np.r_[P,Q,w[1],w[0]]; print(s,r,j,len(C),'in',[round(loc(p,k)[0],3) for p in (P,Q)],'out',[round(loc(p,k)[2],3) for p in (P,Q)],'half width mm',round(w[1]*1000),'score',round(w[0],3),flush=True)
        np.savez(f'clean/rails-n{s}.npz',**out)
