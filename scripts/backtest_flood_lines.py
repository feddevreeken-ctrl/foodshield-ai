"""Do the flood lines of _hazard_ladder.py (2, 5, 15% of cropland) come before poor regional harvests? By hand: python3 scripts/backtest_flood_lines.py DIR
Reads NASA GIBS MODIS flood tiles (zoom 6, every third day of the season, 2021-2025; about 48,000 tiles, 20 minutes) into DIR and prints the rates.
Differences from the live rule: MODIS times 2.3 instead of VIIRS, and "earlier years" are the other years of 2021-2025. Writes nothing in data/."""
import sys, json, gzip, time, math, pickle, collections
from datetime import date, timedelta
from pathlib import Path
import numpy as np
W=str(Path(__file__).resolve().parent.parent); sys.path.insert(0, W+'/scripts')
import _flood_cropland as FC, _hazard_ladder as HL
OUT=Path(sys.argv[1])
FC.Z, FC.N = 6, 64
R={r['id']:r for r in json.load(open(W+'/data/crop_signals.json'))['data']['regions']}
rows=json.load(gzip.open(W+'/data/ref/ladder_cases.json.gz'))['rows']
TREES={'bananas','plantains','palm_oil','cocoa','coffee','tea','coconuts'}
def season(r,y):
    s=r['season_strip']; hm=r['harvest_months']
    if not hm or len(hm)>6 or 'o' not in s and 'n' not in s and len(set(s))<2: return None
    st=next((m for m in hm if (m-2)%12+1 not in hm),hm[0]); end=(st,)
    n=0; m=st
    while True:                      # back to planting
        p=(m-2)%12+1
        if s[p-1] in 'pgfd' and n<10: m=p; n+=1
        else: break
    if n==0: return None
    first=date(y,st,1); a=y*12+st-1-n; b=y*12+st-1+len(hm)-1
    return date(a//12,a%12+1,1), min(date((b+1)//12,(b+1)%12+1,1)-timedelta(days=1), date(2025,6,20))
cases=[]
for x in rows:
    rid,crop,y,off=x[0],x[1],x[2],x[7]; r=R.get(rid)
    if not r or y<2021 or crop in TREES or off is None: continue
    s=season(r,y)
    if s and s[0]>=date(2021,3,25) and s[1]<=date(2025,6,20): cases.append((rid,crop,y,off,s))
print(len(cases),'harvests',len({c[0] for c in cases}),'regions',collections.Counter(c[2] for c in cases),flush=True)
box=lambda rid:(R[rid]['lat'],R[rid]['lon'])
tiles={p[0] for c in cases for p in FC.box_parts(*box(c[0]))}
crop={}
m=FC.fetch_many([(FC.LAND,'2022-01-01',t) for t in tiles],time.monotonic()+300)
crop={j[2]:FC.crop_pixels(a) for j,a in m.items()}
print(len(crop),'of',len(tiles),'land tiles',flush=True)
want=collections.defaultdict(set)      # (tile, day)
boxes={}
for rid,_c,y,_o,(a,b) in cases:
    for t in {p[0] for p in FC.box_parts(*box(rid))}:
        d=a
        while d<=b:
            if d.toordinal()%3==0: want[d].add(t)
            d+=timedelta(days=1)
# the same days in the other years are needed for "usual"
alld=collections.defaultdict(set)
for d,ts in want.items():
    for y in range(2021,2026):
        try: q=date(y,d.month,d.day)
        except ValueError: continue
        q-=timedelta(days=q.toordinal()%3)
        if date(2021,3,25)<=q<=date(2025,6,20): alld[q]|=ts
for d,ts in want.items(): alld[d]|=ts
n=sum(map(len,alld.values())); print(n,'tiles to read',flush=True)
allb={box(c[0]) for c in cases}
STORE=OUT/'shots.pkl'
acc=pickle.load(open(STORE,'rb')) if STORE.exists() else {}      # half month -> {box: (crop, seen, wet pixels, pictures, wet pictures)}
def half(d): return (d.year,d.month,0 if d.day<=15 else 1)
# union masks per box and half month
halves=collections.defaultdict(set)
for d,ts in alld.items(): halves[half(d)].add(d)
parts={b:FC.box_parts(*b) for b in allb}
t0=time.time(); done=0
for h in sorted(halves):
    if h in acc: continue
    jobs=[(FC.MODIS,d.isoformat(),t) for d in sorted(halves[h]) for t in alld[d] if t in crop]
    got=FC.fetch_many(jobs,time.monotonic()+400); res={}
    pics=collections.defaultdict(dict)
    for (l,d,t),a in got.items(): pics[d][t]=FC.read_picture(a,crop[t])
    for b,ps in parts.items():
        if any(p[0] not in crop for p in ps): continue
        cut=lambda mm:np.concatenate([mm[xy][r,c].ravel() for xy,r,c in ps])
        land=int(cut(crop).sum()); seen=wet=None; nw=np_=0; last=None
        for d in sorted(pics):
            if any(p[0] not in pics[d] for p in ps): continue
            s=cut({k:v[0] for k,v in pics[d].items() if k in {p[0] for p in ps}}); w=cut({k:v[1] for k,v in pics[d].items() if k in {p[0] for p in ps}})
            seen=s if seen is None else seen|s; wet=w if wet is None else wet|w; np_+=1
            if s.sum() and 100*w.sum()/s.sum()>=1: nw+=1
        if seen is not None: res[b]=(land,int(seen.sum()),int(wet.sum()),np_,nw)
    acc[h]=res; done+=len(jobs); pickle.dump(acc,open(STORE,'wb'))
    print(h,len(jobs),len(got),round(time.time()-t0),'s',flush=True)

import random
K=FC.MODIS_TO_VIIRS; POOR=-10
def pct(h,b):
    v=acc.get(h,{}).get(b)
    if not v or v[0]==0 or v[1]<.5*v[0]: return None
    return 100*v[2]/v[1]*K, v[4]
out=[]
for rid,crop,y,off,(a,b) in cases:
    bx=(R[rid]['lat'],R[rid]['lon']); best=0; besthot=0; n=0
    for h in acc:
        d=h[0]*24+(h[1]-1)*2+h[2]
        if not (a.year*24+(a.month-1)*2+(a.day>15) <= d <= b.year*24+(b.month-1)*2+(b.day>15)): continue
        p=pct(h,bx)
        if p is None: continue
        n+=1; best=max(best,p[0])
        oth=[q[0] for yy in range(2021,2026) if yy!=h[0] for q in [pct((yy,h[1],h[2]),bx)] if q]
        if oth and p[1]>=2 and p[0]>=2*max(oth): besthot=max(besthot,p[0])
    if n>=3: out.append((rid,crop,y,off,best,besthot,R[rid]['iso']))
print(len(out),'harvests with pictures of',len(cases))
poor=lambda L:sum(o[3]<=POOR for o in L)
def show(name,L):
    if not L: print(name,'none'); return
    # interval by drawing countries again
    g=collections.defaultdict(list)
    for o in L: g[o[6]].append(o)
    k=list(g); rnd=random.Random(1); s=[]
    for _ in range(2000):
        q=[o for c in rnd.choices(k,k=len(k)) for o in g[c]]; s.append(100*poor(q)/len(q))
    s.sort(); print(f'{name:34s} n={len(L):4d} countries={len(k):3d} poor={100*poor(L)/len(L):.0f}  ({s[100]:.0f}-{s[1900]:.0f})  mean off {sum(o[3] for o in L)/len(L):+.1f}%')
show('all',out)
for T in (1,2,5,10,15,25): show(f'high water >= {T}%',[o for o in out if o[4]>=T]); 
for T in (2,5,15): show(f'the rule (2x other years) >= {T}%',[o for o in out if o[5]>=T])
for lo,hi in ((2,5),(5,15),(15,101)): show(f'the rule {lo}-{hi}%',[o for o in out if lo<=o[5]<hi])
show('no flood by the rule',[o for o in out if o[5]<2])
nr=[o for o in out if o[1]!='rice']
for T in (2,5,15): show(f'not rice, the rule >= {T}%',[o for o in nr if o[5]>=T])
show('not rice, no flood',[o for o in nr if o[5]<2])
for o in sorted(out,key=lambda o:-o[5])[:25]: print(o)
