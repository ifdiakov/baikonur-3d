// Copy a fast build into a folder the claude.ai artifact host can serve.
//   node fast/tools/make-artifact.mjs <dist-dir> <artifact-dir>
// The artifact host refuses .glb/.bin (415) and may transcode .gz, so those
// files get a served extension (.wasm keeps the bytes untouched) and every
// text reference to them is rewritten. GitHub Pages does not need this step.
import fs from 'node:fs';
import path from 'node:path';
const [DIST,OUT]=process.argv.slice(2).map(p=>path.resolve(p));
const RENAME=[[/\.glb\b(?!\.wasm)/g,'.glb','.glb.wasm'],[/\.bin\b(?!\.wasm)/g,'.bin','.bin.wasm'],
 [/\.json\.gz\b(?!\.wasm)/g,'.json.gz','.json.gz.wasm'],[/\.geojson\b(?!\.json)/g,'.geojson','.geojson.json']];
const DROP=new Set(['assets/preloader/preloader-images.zip']);
fs.rmSync(OUT,{recursive:true,force:true});
let files=0,renamed=0,rewritten=0;
const walk=d=>{for(const e of fs.readdirSync(path.join(DIST,d),{withFileTypes:true})){
 const rel=path.posix.join(d,e.name);if(e.isDirectory()){walk(rel);continue;}
 if(DROP.has(rel))continue;
 let target=rel;for(const [,from,to] of RENAME)if(target.endsWith(from)){target=target.slice(0,-from.length)+to;renamed++;}
 const src=path.join(DIST,rel),dst=path.join(OUT,target);fs.mkdirSync(path.dirname(dst),{recursive:true});
 if(/\.(js|html|css|json)$/.test(rel)&&!rel.endsWith('.geojson')){
  let t=fs.readFileSync(src,'utf8'),o=t;for(const [re,,to] of RENAME)t=t.replace(re,to);
  if(t!==o)rewritten++;fs.writeFileSync(dst,t);
 }else fs.copyFileSync(src,dst);
 files++;
}};
walk('');
console.log(JSON.stringify({files,renamed,rewritten}));
