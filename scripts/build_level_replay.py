"""Hand-run (after a change of the level rules): replay the live level rules over 1983-2024 and write what they were worth.

Usage: FOODSHIELD_CACHE=<FAOSTAT cache> python3 scripts/build_level_replay.py <NOAA PREC/L 2.5 degree monthly file (.nc)>
Runs build_crop_signals.score and level_of month by month on the two readings with a long record, monthly rain (NOAA PREC/L)
and weekly vegetation health (NOAA STAR), and compares each country crop with its official FAOSTAT yield against trend.
Soil, heat days and forecasts have no such record and are not tested. Part of the stage weights was fitted on the same
yields, so the figure without them is written too. Output: data/ref/level_track_record.json, which build_crop_signals.py
passes to the page."""
import collections, gzip, json, math, sys, time
from datetime import date, datetime, timedelta, timezone
from multiprocessing import Pool
import h5py
import numpy as np
from scipy import stats
import _crop_effect as CE, _crop_stress as CS, build_crop_effects as B, build_crop_signals as BCS, build_enso_model as M, refresh_ew_weather as EW
from _common import DATA_DIR
Y=range(1983,2025); mb=EW._months_between
f=h5py.File(sys.argv[1]); pr=np.array(f['precip'],float)[:,::-1,:]; pr[~((pr>=0)&(pr<1000))]=np.nan
lon=np.array(f['lon'],float); lon=np.where(lon>180,lon-360,lon); o=np.argsort(lon); pr=pr[:,:,o]
lat=np.array(f['lat'],float)[::-1]; T0=datetime(1800,1,1); T=[T0+timedelta(hours=float(h)) for h in f['time']]
IX={(t.year,t.month):i for i,t in enumerate(T)}
def cellval(la,lo):
    i=int(round((la-lat[0])/2.5)); j=int(((lo+180)//2.5)%144); return i,j
data=lambda n:json.loads((DATA_DIR/n).read_text())
cals=data('crop_calendars.json')['data']; veg=data('sat_vegetation.json')['data']
vh=json.load(gzip.open(DATA_DIR/'ref'/'sat_vhp_history.json.gz','rt'))['series']; copies=BCS.SV.copies_for(veg,vh)
sig=data('crop_signals.json'); sig=sig.get('data') or sig
REG=[r for r in sig['regions']]
IRR=data('ref/irrigated_share.json')['share']
panel,hist,_u,_t=CS.load()
_bm=CE.by_month; _bmc={}
def _memo(rows):
    k=id(rows)
    if k not in _bmc: _bmc[k]=_bm(rows)
    return _bmc[k]
CE.by_month=_memo
_w=CS.weight; _wc={}
def _wm(c,st,side,h,p,hi):
    k=(c,st,side,h,bool(hi))
    if k not in _wc: _wc[k]=_w(c,st,side,h,p,hi)
    return _wc[k]
CS.weight=_wm
DIM=lambda y,m:(date(y+(m==12),m%12+1,1)-timedelta(days=1)).day
def rainseries(la,lo):
    i,j=cellval(la,lo); s=pr[:,i,j]
    if np.isnan(s[-500:]).mean()>.5: return None
    return s
_spi={}
def spi(la,lo):
    k=cellval(la,lo)
    if k in _spi: return _spi[k]
    s=rainseries(la,lo)
    if s is None: _spi[k]=None; return None
    out={}
    for m in range(1,13):
        base=np.array([s[IX[(y,m)]]*DIM(y,m) for y in range(1991,2021)]); base=base[~np.isnan(base)]
        if len(base)<25: continue
        p0=(base<=.1).mean(); nz=base[base>.1]
        if len(nz)<10: continue
        a,_l,b=stats.gamma.fit(nz,floc=0); n=base.mean()
        for y in range(1982,2025):
            x=s[IX[(y,m)]]*DIM(y,m)
            if np.isnan(x): continue
            c=p0+(1-p0)*stats.gamma.cdf(x,a,scale=b) if x>.1 else p0/2
            out[(y,m)]=(float(np.clip(stats.norm.ppf(np.clip(c,.001,.999)),-3.1,3.1)),float(x),float(n))
    _spi[k]=out; return out
_v={}
def vhi(key):
    if key in _v: return _v[key]
    rows=[r for r in vh[key]['rows'] if r[4] is not None]; base={}
    for r in rows:
        if 1991<=r[0]<=2020: base.setdefault(r[1],[]).append(r[4])
    out={};run=0
    for r in rows:
        run=run+1 if r[4]<40 else 0; b=base.get(r[1])
        d=date(r[0],1,1)+timedelta(days=7*r[1]-1); 
        if b and len(b)>=10: out[(d.year,d.month)]=(r[4],100*sum(x<r[4] for x in b)/len(b),run)   # newest week of the month stands
    _v[key]=out; return out
def one(r):
    crop='corn' if r['crop']=='maize' else r['crop']; iso=r['iso']; cal=BCS.calendar(cals,iso,crop,r['lat'],r['lon'],r['id'])
    if not cal or cal.get('perennial') or not cal.get('plant'): return None
    R=spi(r['lat'],r['lon']); k=((veg['regions'] or {}).get(r['id']) or {}).get('series_key')
    if not k or k in copies: k=f'{iso}:0'
    V=vhi(k) if k in vh and k not in copies else {}
    if not R: return None
    h=cal['harvest'][0]; out={}
    for hy in Y:
        months=[]; m=cal['plant'][0]; y=hy-(1 if m>h else 0) if m!=h else hy-1
        while (y,m)<=(hy,h): months.append((y,m)); m=m%12+1; y+=m==1
        season={'start':date(*months[0],1)}
        for n,(y,m) in enumerate(months):
            today=date(y,m,DIM(y,m)); st0=CS.stage_of(cal,m,mb)
            if not st0: continue
            lead=len(months)-1-n
            st='planting' if st0=='planting' else 'harvest' if st0=='harvest' else 'dormant' if st0=='dormant' else 'grain fill' if st0=='filling' else 'growing'
            x=R.get((y,m)); v=V.get((y,m))
            sg={'vhi':{'basis':'no_data'},'rain':{'basis':'no_data'},'soil':{},'heat':{}}
            if v: sg['vhi']={'basis':'observed','basis_scope':'national' if k.endswith(':0') else 'region','value':round(v[0]),'value_raw':v[0],'pct':v[1],'weeks_stressed':min(v[2],1+(today-season['start']).days//7)}
            past=[R.get(q) for q in months[:n+1]]
            if x:
                sg['rain']={'basis':'observed','spi_30d':x[0],'mm_30d':x[1],'normal_mm_30d':x[2],'window':'season'}
                if all(past): a=sum(p[1] for p in past);b=sum(p[2] for p in past); sg['rain'].update(mm=a,normal_mm=b,pct_of_normal=100*a/b if b>1 else None)
            stages=[]
            for q,p in zip(months[:n],past[:n]):
                if p:
                    e={'spi':p[0],'mm':p[1],'normal_mm':p[2],'to':date(*q,DIM(*q)).isoformat()}
                    stages.append({'from':date(*q,1).isoformat(),'to':e['to'],'normal_mm':p[2],'driest':e,'wettest':e,'ended':True})
            rec={'d30':{'normal_mm':x[2] if x else None},'stages':stages}
            res=[]
            for hh in (hist,{}):
                s2={a:dict(b) for a,b in sg.items()}
                if (IRR.get(r['id']) or 0)>=BCS.IRRIGATED: s2['irrigated_pct']=round(100*IRR[r['id']])
                BCS.crop_stress(s2,crop,cal,r['lat'],r['lon'],today,season,(panel,hh,None,None),rec,vh.get(k) or {},{'fired':False})
                if st=='dormant': fam={}
                else: fam,_m=BCS.score(st,s2,crop)
                lv='none' if st=='dormant' else BCS.level_of(st,s2,fam,False)
                res.append((lv,sum(fam.values()),"+".join(sorted(fam)),s2.get("side")))
            out[(hy,lead)]=(st0,*res,round(x[0],2) if x else None,round(v[1]) if v else None)
    return r['id'],iso,crop,r.get('share_of_national'),out
RK={'no_data':0,'none':1,'watch':2,'warning':3,'alert':4}
BAD=-5   # a poor harvest: national yield more than 5% below its trend
def national(rs,key,v):
    """The country level of one month from its regions, by the rule of build_crop_signals (region level, one step lower for a small region)."""
    L=[(RK[r[4][key][1+v][0]],r[3]) for r in rs if r[4].get(key)]; best=0
    for l,_s in L:
        if not l: continue
        sh=None if _s is None else sum(x or 0 for k,x in L if k>=l)
        d=(0 if len(rs)==1 else 1) if sh is None else 0 if sh>=25 else 1 if sh>=10 else 2
        best=max(best,min(l,max(l-d,2 if l>=2 else 1)))
    return best
def record(res,Yd):
    G=collections.defaultdict(list); rows=[]
    for r in res: G[(r[1],r[2])].append(r)
    for (iso,crop),rs in G.items():
        y=Yd.get((iso,crop)) or {}; own=100*np.mean([v<BAD for v in y.values()]) if y else None
        for hy in Y:
            if hy not in y: continue
            pk=[max([national(rs,(hy,lead),v) for lead in range(1,12)]) for v in (0,1)]
            if pk[0]: rows.append((crop,pk[0],pk[1],y[hy]<BAD,own,iso))
    def cut(sel):
        return {'seasons':len(sel),'poor_pct':round(100*np.mean([x[3] for x in sel])),'usual_pct':round(np.mean([x[4] for x in sel]))} if sel else {'seasons':0}
    bad=sum(x[3] for x in rows); hit=[x for x in rows if x[1]>=3]
    out={'years':[min(Y),max(Y)],'seasons':len(rows),'crops':len({x[0] for x in rows}),'pairs':len({(x[0],x[5]) for x in rows}),'usual_pct':round(100*bad/len(rows)),
         'levels':{n:cut([x for x in rows if x[1]==k]) for n,k in RK.items() if k},
         'untuned':{n:cut([x for x in rows if x[2]==k]) for n,k in RK.items() if k},
         'caught_pct':round(100*sum(x[3] for x in hit)/bad),'false_pct':round(100*sum(not x[3] for x in hit)/(len(rows)-bad)),'by_crop':{}}
    for c in sorted({x[0] for x in rows}):
        q=cut([x for x in hit if x[0]==c])
        if q['seasons']>=30:   # fewer flagged seasons say nothing about a crop; "works" needs a gain of two standard errors
            p,u=q['poor_pct']/100,q['usual_pct']/100; q['works']=bool(p-u>=2*math.sqrt(u*(1-u)/q['seasons'])); out['by_crop'][BCS.CROP_KEY.get(c,c)]=q   # the page's own crop keys
    return out
if __name__=='__main__':
    t=time.time()
    with Pool(4) as p: res=[x for x in p.imap_unordered(one,REG,chunksize=20) if x]
    fao=M.load_faostat(B.ITEMS); Yd={}
    for _i,iso,crop,_s,_o in res:
        if (iso,crop) in Yd: continue
        ys=(fao.get(iso) or {}).get(crop) or {}; off=[y for y in sorted(ys) if ys[y].get('official') and ys[y].get('yield')]
        if len(off)<20: Yd[(iso,crop)]=None; continue
        a,b=M.detrend(off,[ys[y]['yield'] for y in off]); Yd[(iso,crop)]={y:100*(math.exp(z)-1) for y,z in zip(a,b)}
    out={'_meta':{'hand_run':True,'built':datetime.now(timezone.utc).date().isoformat(),'rules_version':BCS.RULES_VERSION,
                  'source':'FoodShield level rules replayed on NOAA PREC/L monthly rain and NOAA STAR VHI, against FAOSTAT official yields',
                  'not_tested':'soil, heat days, forecasts, single regions'},**record(res,Yd)}
    if any(not v['seasons'] for k in ('levels','untuned') for v in out[k].values()): sys.exit('[ERR] a level has no seasons, nothing written')
    if out['seasons']<10000: sys.exit(f"[ERR] only {out['seasons']} seasons replayed, nothing written")
    (DATA_DIR/'ref'/'level_track_record.json').write_text(json.dumps(out,indent=1)+'\n')
    print('[OK] level_track_record:',out['seasons'],'seasons',{k:v.get('poor_pct') for k,v in out['levels'].items()},round(time.time()-t),'s')
