"""the four ladder frames that carry cables, from the fitted rails, rungs and dark cable lines"""
import sys; from rungs import RUNS; from bracesall import *; from build import tube,prism,angle
P0={'0':13.72,'1':13.60,'2a':13.78,'2b':13.14}; TOP={'0':57.6,'1':40.4,'2a':39.6,'2b':57.4}; LOW=1.0; GAP=1.0395
CAB={'2b':[(.80+.0582*i,.055,.0195) for i in range(13)],'2a':[(x,.065,.0235) for x in (1.80,1.87,1.965,2.035,2.155,2.215,2.325)]+[(x,.018,.0235) for x in (1.80,1.87,1.965,2.035,2.155,2.215)],'1':[(.735,.075,.02),(.79,.075,.02)],'0':[]}
def knots(r): return [LOW,FL[1][1]-.001,FL[1][1]+.001,TOP[r]]     # the frames bend with the legs
def path(k,left,i,o,hs): return [put(k,left,i,h,o) for h in hs]
def ladder_parts():
    out=[]
    for r,(k,left,i0,i1,o) in RUNS.items():
        hs=knots(r)
        for i,s in ((i0,1),(i1,-1)):
            q=path(k,left,i,o,hs)
            for a,b in ((q[0],q[1]),(q[2],q[3])):
                d=Fm.side(k,(a[1]+b[1])/2)[2]*(1 if left else -1)*s; N=Fm.side(k,(a[1]+b[1])/2)[3]; out.append((f'rail {r}',*angle(a-d*.02,b-d*.02,-d,N,.05,.05,-1,.006),'rail'))
        for n in range(-14,45):
            h=P0[r]+n*GAP
            if not LOW+.1<h<TOP[r]-.05: continue
            a,b=put(k,left,i0-.01,h,o),put(k,left,i1+.01,h,o); u=np.array([0,.0205,0]); N=Fm.side(k,h)[3]*.0105; out.append((f'rung {r}',*prism([a-u-N,a+u-N,a+u+N,a-u+N],b-a),'rail'))
            for i,oo,rad in CAB[r]:
                if oo<.03: continue
                c0=put(k,left,i,h,o+oo); d=Fm.side(k,h)[2]; w=rad+.006; out.append(('clamp',*prism([c0-d*w-u*.7+N*.2,c0+d*w-u*.7+N*.2,c0+d*w-u*.7+N*(rad+.008)/.0105,c0-d*w-u*.7+N*(rad+.008)/.0105],u*1.4),'bolt'))
        for i,oo,rad in CAB[r]:
            q=path(k,left,i,o+oo,hs); out+= [(f'cable {r}',*tube(q[0],q[1],rad,10),'cable'),(f'cable {r}',*tube(q[2],q[3],rad,10),'cable')]
    return out
