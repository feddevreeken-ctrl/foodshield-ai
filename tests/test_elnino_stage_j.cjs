// Stage J: actual panel functions against source feeds and measured-rectangle fixtures.
// Browser geometry and screenshots remain the owner's separate gate.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8');
const start=html.indexOf('(function () {',html.indexOf('   THE MAP USES A DIVERGING')),end=html.indexOf('\n})();',start);
const nodes={};
const node=id=>nodes[id]||(nodes[id]={innerHTML:'',style:{},setAttribute(){},querySelectorAll(){return [];}});
let plot=null;
const ctx=vm.createContext({console,Date,URL,URLSearchParams,charts:{},window:{location:{href:'http://localhost',search:''}},document:{addEventListener(){},getElementById:node,querySelector(){return plot;}}});
vm.runInContext(html.slice(start,end)+`
 globalThis.api={S,panamaSincePlate,renderIndices,renderLegend,coverageColor,fillFor,placeChokepointLabels,analogPlate,alignAnalogLeaders,drawCharts,renderMoney,rtfpColor,oceanHeading,storyFacts};
 mk=function(id,cfg){if(!S._chartFilter||S._chartFilter.indexOf(id)>=0)globalThis.charts[id]=cfg;};
 syncInstruments=renderMapRanking=renderMapTag=compactLegend=function(){};
})();`,ctx);
const api=ctx.api,S=api.S;
for(const [key,file] of Object.entries({indices:'enso_indices',enso:'enso',regions:'enso_regions',lanes:'enso_lanes',rtfp:'rtfp',exp:'enso_exposure',econ:'enso_econ',mech:'enso_mechanism',bulletins:'enso_bulletins',pwhist:'portwatch_history',gauges:'enso_gauges',strengths:'enso_strengths'})){ // 2026-09-29: the hero reads CPC's odds from the strength table
 const feed=JSON.parse(fs.readFileSync('data/'+file+'.json'));S[key]=feed.data;S.meta[key]=feed._meta;
}
const tele=new Set(S.regions.regions.flatMap(r=>r.iso3));S.isoIndex={};tele.forEach(iso=>S.isoIndex[iso]=[{}]);
S.oniLive=S.enso.latest.anom;S.showSST=S.showRegions=S.showLanes=S.showAlerts=false;
let passed=0;function test(name,fn){fn();passed++;console.log('ok',name);}
test('hero leads with the sourced CPC outlook and separates RONI from ONI',()=>{
 const out=api.oceanHeading()+S.statusShort,cpc=S.bulletins.bulletins.find(b=>b.agency==='NOAA CPC');
 assert(cpc.summary.includes('very strong'));const roniV=Math.abs(S.indices.indices.find(r=>r.key==='roni').value),cls=roniV<0.5?'neutral':roniV<1?'weak El Niño':roniV<1.5?'moderate El Niño':roniV<2?'strong El Niño':'very strong El Niño';/* 2026-12-15 pass 3 (owner: "reprioritize ... what it says on all el nino tabs"): plain words first; the RONI class still sets the heading, the index name moved to the band tooltip. *//* 2026-12-22: the lens has one h2, the lead's headline; the fold's block under it is an h3 without a second headline */const head=api.storyFacts().lead.elnino.h,up=cls.charAt(0).toUpperCase()+cls.slice(1);assert(head.startsWith('A '+cls+' ')||head.startsWith(up),'heading is built from the RONI class');assert(!out.includes('<h2'));
 for(const text of ['RONI','ONI','more than 90%'])assert(out.includes(text));
 assert(!out.includes('ONI band is'));assert(out.includes('The east runs hottest'));
});
test('indices use published thresholds, retain source windows, and omit the weekly bar',()=>{
 api.renderIndices();const out=node('enso-indices').innerHTML, widths={};
 for(const r of S.indices.indices){
  const section=out.split('data-index="'+r.key+'"')[1].split('class="enso-idx-note"')[0];
  assert(section.includes(r.window.replace(/[\u2013\u2212]/g,'-').replace(/&/g,'&amp;')));  /* 2026-12-14: page copy maps en dash and minus to '-' */
  if(r.key==='wk34'){assert(!section.includes('enso-idx-bar'));assert(section.includes('value only'));continue;}
  assert(section.includes('data-threshold="'+({oni:.5,roni:.5,bom_rel:.8,soi:-7}[r.key])+'"'));
  assert.equal((section.match(/class="enso-idx-tick"/g)||[]).length,2);
  widths[r.key]=Number(section.match(/width:([\d.]+)%/)[1]);
  // The track spans 0 to max(4, ceil(ratio)) thresholds: ONI +2.16 against 0.5 is 4.3, so its track is five long.
  const ratio=Math.abs(r.value/r.threshold),ext=Math.max(4,Math.ceil(ratio));
  assert(Math.abs(widths[r.key]-ratio/ext*100)<.01);
 }
 assert(widths.soi<widths.oni);assert(widths.soi<widths.bom_rel);
 assert(out.includes('not against the other indices'));
});
test('coverage ramp has three anchors and different USA and ZAF fills',()=>{
 S.mode='coverage';api.renderLegend();const out=node('enso-legend').innerHTML;
 assert(out.includes('enso-ramp enso-coverage-ramp'));
 for(const n of ['0%','50%','100%'])assert(out.includes('<span>'+n+'</span>'));
 assert(out.includes('Dark: no fitted signal.'));
 assert.notEqual(api.fillFor('USA'),api.fillFor('ZAF'));
 assert(out.includes(api.coverageColor(.5)));assert(out.includes(api.coverageColor(1)));
});
const rect=(x,y,w,h)=>({left:x,top:y,right:x+w,bottom:y+h,width:w,height:h});
function choke(x,y,w,h){
 return {style:{},getAttribute(){return '25';},getBoundingClientRect(){
  const side=this.style.right==='25px',shift=(this.style.transform||'').match(/translate\(([-\d.]+)px,([-\d.]+)px\)/);
  return rect(30+x+(side?24-25-w:25)+(shift?+shift[1]:0),40+y+2+(shift?+shift[2]:0),w,h);
 }};
}
test('measured labels stay inside a phone plate and clear graticule text on repeated placement',()=>{
 const labels=[choke(280,70,124,38),choke(85,140,130,38)],grat={getBoundingClientRect:()=>rect(140,182,140,12)};
 /* the pins themselves are obstacles (the real selector list includes `.enso-choke > i`) */
 const pins=[{getBoundingClientRect:()=>rect(30+280+6,40+70+6,12,12)},{getBoundingClientRect:()=>rect(30+85+6,40+140+6,12,12)}];
 const host={getBoundingClientRect:()=>rect(30,40,350,330),querySelectorAll:s=>s==='.enso-choke-label'?labels:[grat].concat(pins)};
 S.map={getContainer:()=>host,latLngToContainerPoint(){}};S.showLanes=true;S.corridorLabels=[];
 for(let pass=0;pass<2;pass++){
  api.placeChokepointLabels();
  for(const l of labels){const r=l.getBoundingClientRect(),g=grat.getBoundingClientRect();
   assert(r.left>=34&&r.right<=376&&r.top>=44&&r.bottom<=366);
   assert(r.right<=g.left||r.left>=g.right||r.bottom<=g.top||r.top>=g.bottom);
  }
  /* 2026-09-30: the right-edge label no longer has to flip left; any of right, left, above or below is fine while it clears its pin and stays on the plate */
  const r0=labels[0].getBoundingClientRect(),p0=pins[0].getBoundingClientRect();
  assert(r0.right<=p0.left||r0.left>=p0.right||r0.bottom<=p0.top||r0.top>=p0.bottom,'right-edge label clears its pin');
 }
 S.showLanes=false;
});
test('Panama lists every dated advisory and no undated normal step',()=>{
 const p=S.lanes.lanes.find(l=>l.id==='panama');
 assert.equal(p.precedent_2023.normal_transits_per_day,undefined);
 /* 2026-09-29 audit: the slot limits are a dated ladder in words, one step per advisory. */
 assert.equal((api.panamaSincePlate(p).match(/class="enso-pan-step"/g)||[]).length,p.precedent_2023.steps.length+p.live_2026.steps.length);
});
test('all five analog connectors end exactly at measured label edges after resize',()=>{
 const out=api.analogPlate();assert.equal((out.match(/class="enso-analog-past"/g)||[]).length,5);
 const lines=Array.from({length:5},()=>({attrs:{},setAttribute(k,v){this.attrs[k]=v;}}));let width=1200;
 const labels=lines.map((_,i)=>({getBoundingClientRect:()=>rect(50+width-150-i*4,60+i*20,150+i*4,16)}));
 plot={querySelector:()=>({getBoundingClientRect:()=>rect(50,30,width,300)}),querySelectorAll:s=>s.includes('endlabels')?labels:lines};
 for(width of [1200,1000]){
  api.alignAnalogLeaders();lines.forEach((l,i)=>{
   const r=labels[i].getBoundingClientRect();assert.equal(l.attrs.x2,(r.left-50)/width*1000);assert.equal(l.attrs.y2,r.top+8-30);
  });
 }
 plot=null;
});
console.log(passed+'/'+passed+' Stage J non-browser checks passed');
