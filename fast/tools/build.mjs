// Fast build of the full Baikonur museum.
//   node fast/tools/build.mjs <source-dir> <out-dir>
// <source-dir> is the museum source tree (repository root + fast/overlay).
// The output is a static site: same pages, models, data, scenarios, but
//  - the 230 KB inline module of museum.html and ~280 ES modules become a few
//    minified, code-split bundles (one request instead of ~280);
//  - the transport worker is rebuilt from the same sources;
//  - classic startup scripts are minified.
// Nothing in the source tree is modified.
import {build,transform} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const [SRC,OUT]=process.argv.slice(2).map(p=>path.resolve(p));
if(!SRC||!OUT)throw Error('usage: build.mjs <source-dir> <out-dir>');
const SKIP=new Set(['scripts','node_modules','package.json','package-lock.json','.git','tests','qa']);
fs.rmSync(OUT,{recursive:true,force:true});
fs.cpSync(SRC,OUT,{recursive:true,filter:s=>{const rel=path.relative(SRC,s);return !rel||!SKIP.has(rel.split(path.sep)[0]);}});

const vendor=path.join(SRC,'src/vendor/three-r160');
// Import specifiers in the museum carry cache-busting queries (?v=...) and
// rely on the page import map for "three" and "three/addons/".
const museumResolve={name:'museum-resolve',setup(b){
 b.onResolve({filter:/^three$/},()=>({path:path.join(vendor,'build/three.module.js')}));
 b.onResolve({filter:/^three\/addons\//},a=>({path:path.join(vendor,'examples/jsm',a.path.slice('three/addons/'.length))}));
 b.onResolve({filter:/^\.{1,2}\/.*\?/},a=>({path:path.resolve(a.resolveDir,a.path.replace(/[?#].*$/,''))}));
}};
const common={bundle:true,format:'esm',minify:true,target:'es2022',legalComments:'none',logLevel:'warning',plugins:[museumResolve],
 // `new URL('../assets/...',import.meta.url)` keeps working because every
 // bundle and chunk is written into src/, next to the original modules.
};

// 1. Transport worker (rebuilt so it carries the same road clean-up as the page).
await build({...common,entryPoints:[path.join(SRC,'src/transport-detail-worker-entry.js')],outfile:path.join(OUT,'src/transport-detail-worker.bundle.js'),platform:'browser'});

// 2. Inline page modules (museum, encyclopedia, archive) -> shared, code-split bundles.
const pages=[];
for(const name of fs.readdirSync(SRC).filter(f=>f.endsWith('.html'))){
 if(name==='index.html')continue;   // identical copy of museum.html
 const html=fs.readFileSync(path.join(SRC,name),'utf8');
 const m=/<script type="module"([^>]*)>/.exec(html);if(!m)continue;
 const i=m.index,j=html.indexOf('</script>',i);
 const code=html.slice(i+m[0].length,j).replace(/(from\s*|import\s*\(\s*|import\s+)(['"])\.\/src\//g,'$1$2./');
 const key=name.replace(/\.html$/,'')+'-app',entry=path.join(SRC,'src',`.${key}.build.js`);
 fs.writeFileSync(entry,code);pages.push({name,html,i,j,tag:m[0],key,entry});
}
let meta;
try{
 const r=await build({...common,entryPoints:Object.fromEntries(pages.map(p=>[p.key,p.entry])),outdir:path.join(OUT,'src'),splitting:true,
  entryNames:'[name]-[hash]',chunkNames:'chunk-[hash]',metafile:true});
 meta=r.metafile;
}finally{for(const p of pages)fs.rmSync(p.entry,{force:true});}
const outputs=Object.entries(meta.outputs);
for(const p of pages){
 const [file,o]=outputs.find(([f])=>path.basename(f).startsWith(p.key+'-'));
 const appName=path.basename(file);
 const statics=[...new Set(o.imports.filter(x=>x.kind==='import-statement').map(x=>path.basename(x.path)))];
 let html=p.html.slice(0,p.i)+p.tag.replace(/>$/,` src="./src/${appName}">`)+p.html.slice(p.j);
 html=html.replace(/<script type="importmap">[^<]*<\/script>/,'');
 html=html.replace(/<link rel="modulepreload" href="\.\/src\/vendor\/three-r160\/build\/three\.module\.js"[^>]*>/,'');
 html=html.replace('</head>',[appName,...statics].map(n=>`<link rel="modulepreload" href="./src/${n}">`).join('')+'</head>');
 fs.writeFileSync(path.join(OUT,p.name),html);
 if(p.name==='museum.html')fs.writeFileSync(path.join(OUT,'index.html'),html);
}

// 3. Minify classic scripts; drop every source module that is now inside a bundle.
const keep=new Set(outputs.map(([f])=>path.resolve(f)));
keep.add(path.join(OUT,'src/transport-detail-worker.bundle.js'));
for(const name of fs.readdirSync(OUT).filter(f=>f.endsWith('.html'))){
 const html=fs.readFileSync(path.join(OUT,name),'utf8');
 for(const m of html.matchAll(/<script[^>]*\ssrc="\.\/([^"?]+\.m?js)(\?[^"]*)?"/g)){
  const f=path.join(OUT,m[1]);if(!fs.existsSync(f)||keep.has(f))continue;keep.add(f);
  if(/<script type="module"/.test(m[0]))continue;
  const r=await transform(fs.readFileSync(f,'utf8'),{minify:true,target:'es2018',loader:'js'});fs.writeFileSync(f,r.code);
 }
}
let removed=0;
const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=path.join(d,e.name);
 if(e.isDirectory()){walk(f);if(!fs.readdirSync(f).length)fs.rmdirSync(f);}
 else if(/\.m?js$/.test(e.name)&&!keep.has(f)){fs.rmSync(f);removed++;}}};
walk(path.join(OUT,'src'));
// Unreferenced leftovers of earlier pipelines (verified by searching every
// bundle, page and data file): the abandoned Object3D-JSON public scene
// (56 MB), OSM extraction reports and repository notes.
for(const f of ['assets/public-v1','data/public-scene.json','data/public-atmosphere.json.gz','data/osm/source.json',
 'data/osm/validation.json','data/osm/named-buildings.geojson','data/osm/walking-paths.geojson'])fs.rmSync(path.join(OUT,f),{recursive:true,force:true});
const dropNotes=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=path.join(d,e.name);if(e.isDirectory())dropNotes(f);else if(/\.md$/i.test(e.name))fs.rmSync(f);}};
dropNotes(OUT);
const sizes=outputs.map(([f,o])=>[path.basename(f),o.bytes]).sort((a,b)=>b[1]-a[1]);
console.log(JSON.stringify({pages:pages.map(p=>p.name),removedModules:removed,chunks:outputs.length,totalBytes:sizes.reduce((a,b)=>a+b[1],0),top:sizes.slice(0,6)}));
