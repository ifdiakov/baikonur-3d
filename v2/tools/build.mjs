// Builds v2 runtime data + bundle. Usage: node v2/tools/build.mjs <rawDir>
// Reads exported metadata (raw/meta-*.json, raw/records.json) and the legacy repo data (read-only).
import {build} from 'esbuild';
import {readFile,writeFile,readdir,stat,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const V2=fileURLToPath(new URL('..',import.meta.url)),REPO=V2+'../',RAW=process.argv[2]||'/tmp/bake/raw';
const DATA=V2+'data/';await mkdir(DATA,{recursive:true});
const json=async p=>JSON.parse(await readFile(p,'utf8'));

await build({entryPoints:[V2+'src/app.js'],bundle:true,minify:true,format:'esm',target:'es2020',outfile:V2+'app.js',legalComments:'none',logLevel:'warning'});

const meta=[];for(const f of await readdir(RAW))if(/^meta-\d+\.json$/.test(f))meta.push(...(await json(RAW+'/'+f)).chunks);
const terrainInfo=(await json(RAW+'/meta-0.json')).terrain;
const records=new Map((await json(RAW+'/records.json')).map(r=>[r.id,r]));
const enc=await json(REPO+'data/encyclopedia.json');

const GROUPS=[['launch','Стартовые комплексы'],['tech','Технические комплексы'],['silo','Шахтные и испытательные'],['history','Исторические и музейные'],['support','Аэродромы, город и обеспечение'],['other','Другие объекты']];
function groupOf(r){
 const t=[r.category,r.kind,r.model,r.titleFull,r.purposeShort,r.purpose].join(' ').toLowerCase();
 if(/музей|историч|гагарин/.test(t))return 'history';
 if(/стартов|пусков|старт/.test(t)&&!/шахт/.test(t))return 'launch';
 if(/шахт|испытат|стенд|измерит/.test(t))return 'silo';
 if(/техничес|мик|монтажн|заправ|производ/.test(t))return 'tech';
 if(/аэродром|аэропорт|город|гостин|командн|обеспеч|кпп|станц|депо/.test(t))return 'support';
 return 'other';
}
const RANK={'pad-1':100,'pad-31':95,'pad-250':94,'pad-110':93,'pad-112':92,'pad-200':90,'pad-81':90,'pad-45':88,'pad-2':87,'airfield':86,'city':85,'pad-254':80};

const sites=[],cards={};let startBytes=0;
for(const c of meta.filter(m=>m.kind==='site')){
 const R=records.get(c.id)||{record:{}};const r=R.record;
 const [min,max]=c.box;const size=max.map((v,i)=>v-min[i]),center=min.map((v,i)=>(v+max[i])/2);
 let nearBytes=0;try{nearBytes=(await stat(DATA+'sites/'+c.id+'.glb')).size;}catch{}
 const num=r.number||(String(r.name||'').match(/№\s*([\dА-ЯA-Zа-я-]+)/)||[])[1]||'';
 const title=r.titleFull||r.name||R.name||c.name||c.id;
 const group=groupOf(r);
 sites.push({id:c.id,num:String(num),title,short:r.titleShort||r.purposeShort||title,from:Number.isFinite(R.from)?R.from:(Number.isFinite(r.firstYear)?r.firstYear:null),
  center:center.map(v=>+v.toFixed(2)),size:size.map(v=>+v.toFixed(2)),min:min.map(v=>+v.toFixed(2)),max:max.map(v=>+v.toFixed(2)),
  radius:+(Math.hypot(size[0],size[2])/2).toFixed(1),near:nearBytes?{url:'data/sites/'+c.id+'.glb',bytes:nearBytes}:null,
  group_:group,groupTitle:GROUPS.find(g=>g[0]===group)[1],rank:RANK[c.id]||(group==='launch'?70:group==='history'?60:40)});
 const facts=[];
 if(r.firstYear||R.from)facts.push(['Построена',String(r.firstYear||R.from)]);
 if(r.lastRecordedLaunchYear)facts.push(['Последний пуск',String(r.lastRecordedLaunchYear)]);
 if(r.category)facts.push(['Тип',r.category]);
 if(r.modelStatus)facts.push(['Модель',r.modelStatus]);
 const reg=enc.siteRegistry?.[c.id];
 const articles=(reg?.articleIds||[]).map(id=>enc.items.find(i=>i.id===id)).filter(Boolean).slice(0,12).map(a=>[a.id,a.name.split(':')[0]]);
 cards[c.id]={title,org:r.organisation?.org||'',orgRole:r.organisation?.role||'',purpose:r.purposeLong||r.purposeShort||r.purpose||'',
  text:r.note||'',facts,refs:[...(r.publicReferences||[]),...(r.architectureReferences||[]).map(x=>x?.url||x).filter(x=>typeof x==='string')],articles};
}
const size=async p=>{try{return (await stat(DATA+p)).size}catch{return 0}};
const world=[];for(const f of (await readdir(DATA+'world').catch(()=>[])).sort())world.push({id:f.replace('.glb',''),url:'data/world/'+f,bytes:await size('world/'+f),minH:f==='world-3.glb'?900:null});
const scene={version:'baikonur-v2-'+new Date().toISOString().slice(0,10),camera:{position:[260,2600,2300],target:[260,0,-80]},
 terrain:{url:'data/terrain.glb',bytes:await size('terrain.glb'),ground:JSON.parse(await readFile(DATA+'ground.json','utf8')),core:{url:'data/ground-core.webp',bytes:await size('ground-core.webp')},ext:{url:'data/ground-ext.webp',bytes:await size('ground-ext.webp')}},overview:{url:'data/overview.glb',bytes:await size('overview.glb')},world,sites,
 groupOrder:GROUPS.map(g=>g[1]),tour:['pad-1','pad-31','pad-2','pad-110','pad-112','pad-250','pad-200','pad-81','airfield'].filter(id=>sites.some(s=>s.id===id)),bounds:terrainInfo?.bounds};
scene.startBytes=scene.terrain.bytes+scene.overview.bytes+scene.terrain.core.bytes+scene.terrain.ext.bytes;
await writeFile(DATA+'scene.json',JSON.stringify(scene));
await writeFile(DATA+'cards.json',JSON.stringify(cards));
await writeFile(DATA+'encyclopedia.json',JSON.stringify({types:enc.types,items:enc.items.map(({id,type,name,period,summary,sections,links,sources})=>({id,type,name,period,summary,sections:(sections||[]).map(s=>({title:s.title,text:s.text})),links,sources}))}));
await writeFile(DATA+'next-launch.json',JSON.stringify(await json(REPO+'data/next-launch.json')));
// credits: keep every attribution of the legacy museum, links made absolute
let cr=await readFile(REPO+'credits.html','utf8');
cr=(cr.match(/<main[\s\S]*?<\/main>/)||[cr])[0].replace(/<script[\s\S]*?<\/script>/g,'').replace(/<style[\s\S]*?<\/style>/g,'').replace(/<a[^>]*>← Вернуться в музей<\/a>/,'')
 .replace(/href="(?!https?:|#|mailto:)\.?\/?([^"]*)"/g,'href="https://museum.rockettrip.space/$1"').replace(/<a /g,'<a target="_blank" rel="noopener" ').replace(/<h1[\s\S]*?<\/h1>/,'');
await writeFile(DATA+'credits.html',cr+'<h3>Версия v2</h3><p>Лёгкая версия собрана из тех же моделей и данных: геометрия сжата (meshopt, квантование), текстуры переведены в WebP, добавлены уровни детализации. Картография © участники OpenStreetMap (ODbL). Рельеф: Mapzen / USGS.</p>');
console.log('sites',sites.length,'startBytes',scene.startBytes,'world',world.length);
