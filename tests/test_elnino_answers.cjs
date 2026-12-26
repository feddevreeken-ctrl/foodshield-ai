// Ocean and Harvests leads recomputed from the data files, and the rain fallback that keeps a belt with thin 30-day cover on the page.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8'),read=f=>JSON.parse(fs.readFileSync('data/'+f+'.json'));
const start=html.indexOf('(function () {',html.indexOf('   THE MAP USES A DIVERGING')),end=html.indexOf('\n})();',start);
const win={location:{href:'http://localhost',search:''}};
const ctx=vm.createContext({console,Date,URL,URLSearchParams,charts:{},window:win,document:{addEventListener(){},getElementById(){return null;},querySelector(){return null;}}});
vm.runInContext(html.slice(start,end)+'\nglobalThis.api={S,storyFacts,storyHeadHTML,beltNow,beltHarvest,beltMeans};})();',ctx);
const {S,storyFacts,storyHeadHTML,beltNow,beltHarvest,beltMeans}=ctx.api;
for(const [k,f] of Object.entries({indices:'enso_indices',enso:'enso',regions:'enso_regions',strengths:'enso_strengths',outlook:'enso_outlook',dist:'enso_distribution',replay:'enso_replay',pout:'enso_price_outlook'})){const j=read(f);S[k]=j.data;S.meta[k]=j._meta;}
const F=storyFacts(),text=k=>storyHeadHTML(F.lead[k],k).replace(/<[^>]+>/g,' ');

// Harvests: the loss, what is left, and the strip quote one row of enso_outlook.json, as a loss ("less"), never as the harvest itself.
const O=S.outlook.rows_all,big=S.dist.pairs.map(p=>O.find(r=>r.iso===p.iso&&r.crop===p.crop)).filter(r=>r&&!r.in_season&&r.crop_group!=='cash_root'&&(r.model_quality||{}).tier!=='exploratory').sort((a,b)=>a.change_kt_record-b.change_kt_record)[0];
if(F.lead.ensoharvest&&!big){   // no pair's size beat "no effect" on unseen winters: counts only, never a loss in MT
 const t=text('ensoharvest'),n=[...t.matchAll(/(\d+) of (\d+)/g)].slice(0,4).map(m=>m[1]+'/'+m[2]);
 assert(!/million MT|\d MT|\d+% (less|smaller|below)/.test(t+F.chain.ensoharvest.n),'a loss is quoted without a tested size');
 const known=O.filter(r=>r.past_el_nino).flatMap(r=>[r.past_el_nino.el_nino_below+'/'+r.past_el_nino.el_nino_harvests,r.past_el_nino.other_below+'/'+r.past_el_nino.other_harvests]);
 assert(n.length&&n.every(x=>known.includes(x)),'the counts are not those of enso_outlook.json: '+n);
}
if(F.lead.ensoharvest&&big){
 const loss=(Math.abs(big.change_kt_record)/1000).toFixed(1)+' million MT less';
 assert(text('ensoharvest').includes(loss));assert(F.chain.ensoharvest.n.startsWith(loss) && F.chain.ensoharvest.n.endsWith(", scenario"));
 assert(text('ensoharvest').includes((big.scenario_kt_record/1000).toFixed(1)+' million MT'));
}
// Ocean: every odd quoted is NOAA's.
for(const m of text('elnino').matchAll(/(\d+)% in ([A-Z][a-z]{2})-/g)){const q=S.strengths.seasons.find(z=>z.months.startsWith(m[2]));assert.equal(+m[1],q.classes['very strong El Niño']);}
assert(!/S\. Africa/.test(JSON.stringify(F)));

// Rain: under half the crop area has a 30-day index, so the measured months of the rain season speak; other months and thin months do not.
const belt=(q,o)=>Object.assign({st:'small',e:-1,rr:{n:3,med:-90,end:'2026-12-23'},cb:{cover:.3,stages:[{crop:'rice',share:1}]},r:{label:'X · rice',iso3:['AAA','BBB'],rain:'drier',rain_season_months:[9,10,11,12],quantified:q}},o);
const line=(m,p,c)=>`${m} 2026 ${p}% against 1991-2020 (${c}% of the crop area read)`;
let n=beltNow(belt(line('Oct',-59,100)+'; '+line('Nov',-28,100)));
assert.equal(n.dir,-1);assert.equal(n.spi,false);assert.equal(n.months.length,2);
assert.equal(beltNow(belt(line('Nov',-19,100))).dir,0);
assert.equal(beltNow(belt(line('Nov',-60,40))),null,'a month read over under half the crop area is not used');
assert.equal(beltNow(belt(line('Jul',-60,100))),null,'a month outside the rain season is not used');
assert.equal(beltNow(belt(line('Nov',-60,100),{st:'season'})),null);
n=beltNow(belt('',{st:'showing',cb:{cover:.9,stages:[{crop:'rice',share:1}]}}));assert.equal(n.spi,true);assert.equal(n.dir,-1);
// The harvest span joins neighbours of one season and leaves out one that harvests half a year later.
const rows={AAA:[{crop:'rice',level:'warning',next_harvest:'Feb-Mar 2027'}],BBB:[{crop:'rice',level:'none',next_harvest:'Oct-Nov 2027'}]};
win.FSCrop=ctx.FSCrop={data:()=>1,country:i=>rows[i]||[],levels:['alert','warning','watch','none','no_data']};
assert.equal(beltHarvest(belt('')).txt,'Feb-Mar 2027');
assert(/short of water/.test(beltMeans(belt(line('Nov',5,100))).t),'near-normal rain never hides a Warning');
console.log('El Niño answers OK');
