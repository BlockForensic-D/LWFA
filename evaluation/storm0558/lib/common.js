'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const clone=value=>structuredClone(value);
const equal=(a,b)=>JSON.stringify(sort(a))===JSON.stringify(sort(b));
function sort(x){return Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;}
function ensure(ok,code){if(!ok)throw new Error(code);}
function write(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});fs.renameSync(temp,file);}
function once(file,value){if(fs.existsSync(file)){ensure(equal(read(file),value),'IMMUTABLE_FILE_CHANGED:'+file);return read(file);}write(file,value);return value;}
function safe(root,rel){ensure(typeof rel==='string'&&!path.isAbsolute(rel),'RELATIVE_PATH_REQUIRED');const p=path.resolve(root,rel);ensure(p.startsWith(path.resolve(root)+path.sep),'PATH_ESCAPE');return p;}
function files(root){return fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>{ensure(!e.isSymbolicLink(),'SYMLINK_NOT_ALLOWED:'+e.name);return e.isDirectory()?files(path.join(root,e.name)).map(s=>e.name+'/'+s):[e.name];}).sort();}
function inventory(root,exclude=[]){return Object.fromEntries(files(root).filter(p=>!exclude.includes(p)).map(p=>[p,hash(fs.readFileSync(safe(root,p)))]));}
function checkInventory(root,expected,exact=false){for(const [p,h] of Object.entries(expected))ensure(hash(fs.readFileSync(safe(root,p)))===h,'HASH_MISMATCH:'+p);if(exact)ensure(equal(files(root),Object.keys(expected).sort()),'INVENTORY_SET_MISMATCH');}
function options(raw){const out={};for(let n=0;n<raw.length;n+=2){ensure(raw[n].startsWith('--')&&raw[n+1]&&!raw[n+1].startsWith('--'),'OPTION_REQUIRES_VALUE:'+raw[n]);const k=raw[n].slice(2);ensure(['kit-root','hb-root','freeze','out','mode','run-id','fabric-root','deployment'].includes(k),'UNKNOWN_OPTION:'+k);ensure(!(k in out),'DUPLICATE_OPTION:'+k);out[k]=raw[n+1];}return out;}
function config(opts){
 
 const cfg={freeze:path.resolve(opts.freeze||path.join(ROOT,'freeze')),kit:path.resolve(opts['kit-root']||path.join(ROOT,'runtime/kit')),hb:path.resolve(opts['hb-root']||path.join(ROOT,'runtime/hashcoc')),mode:opts.mode||'local',out:path.resolve(opts.out||path.join(ROOT,'..','storm-results')),runID:opts['run-id'],fabricRoot:opts['fabric-root']?path.resolve(opts['fabric-root']):null,deploymentFile:opts.deployment?path.resolve(opts.deployment):null};
 ensure(['local','fabric'].includes(cfg.mode),'MODE_INVALID');ensure(cfg.out!==ROOT&&!cfg.out.startsWith(ROOT+path.sep)&&!cfg.out.startsWith(cfg.freeze+path.sep)&&cfg.out!==cfg.freeze,'OUTPUT_INSIDE_FREEZE');
 return cfg;
}
function verifySources(cfg){
 const layout=read(path.join(ROOT,'RUNTIME_LAYOUT.json'));
 const bundle=read(path.join(cfg.freeze,'provenance/bundle-files.json'));
 checkInventory(cfg.freeze,layout.freezeFiles);
 ensure(hash(fs.readFileSync(path.join(cfg.freeze,'provenance/bundle-files.json')))===layout.originalFreezeManifestSHA256,'ORIGINAL_FREEZE_MANIFEST_CHANGED');
 for(const [p,h] of Object.entries(layout.freezeFiles))if(p!=='provenance/bundle-files.json')ensure(bundle.files[p]===h,'FREEZE_SUBSET_NOT_ORIGINALLY_PINNED:'+p);
 const pins=read(path.join(cfg.freeze,'provenance/code-pins.json'));
 for(const [label,base,required,original] of [['kit',cfg.kit,layout.kitFiles,pins.kitFiles],['hashcoc',cfg.hb,layout.hashcocFiles,pins.hashcocFiles]]){
  checkInventory(base,required);
  for(const p of Object.keys(required)){
   if(label==='kit'&&p==='RELEASE_SHA256.json'){ensure(required[p]===pins.kitRootManifestSHA256,'KIT_ROOT_PIN_MISMATCH');continue;}
   let bytes=fs.readFileSync(safe(base,p));const edits=layout.commentEdits[label+':'+p]||[];
   if(edits.length){let source=bytes.toString('utf8');for(const edit of edits){ensure(edit.before.trim().startsWith('//')&&edit.after.trim().startsWith('//')&&!/[\r\n]/.test(edit.before+edit.after),'NON_COMMENT_TRANSFORMATION');ensure(source.split(edit.after).length===2,'COMMENT_TRANSFORMATION_NOT_UNIQUE');source=source.replace(edit.after,edit.before);}bytes=Buffer.from(source,'utf8');}
   ensure(hash(bytes)===original[p],'RUNTIME_SOURCE_NOT_FROM_PINNED_BASELINE:'+label+':'+p);
  }
 }
 const releaseFile=path.join(ROOT,'RELEASE_SHA256.json');if(fs.existsSync(releaseFile))checkInventory(ROOT,read(releaseFile).files);
 const sourceFiles=Object.fromEntries(layout.sourceFiles.map(p=>[p,hash(fs.readFileSync(safe(ROOT,p)))]));
 return {freezeSHA256:layout.originalFreezeManifestSHA256,kitManifestSHA256:pins.kitRootManifestSHA256,hbInventorySHA256:hash(Buffer.from(JSON.stringify(sort(layout.hashcocFiles)))),implementationSHA256:hash(Buffer.from(JSON.stringify(sort(sourceFiles)))),packaging:'RUNTIME_SUBSET_WITH_REVERSIBLE_COMMENT_EDITS'};
}
function native(cfg){
 const core=path.join(cfg.kit,'adapter/vendor/lwfa-v0.5.1');process.env.LWFA_CORE_ROOT=core;
 const m=require(path.join(core,'chaincode/model')),issues=require(path.join(core,'chaincode/issues'));
 return {core,m,issues,io:require(path.join(core,'client/io')),package:require(path.join(core,'client/package')),issueClient:require(path.join(core,'client/issues')),history:require(path.join(core,'client/history')),state:require(path.join(core,'chaincode/state')),normalizers:{InitializeCase:m.validateInitializeInput,RegisterMaterial:m.validateRegisterInput,OpenReview:m.validateReviewInput,RegisterPackage:m.validatePackageInput,RecordIssue:issues.validateIssueInput,RespondIssue:issues.validateResponseInput}};
}
module.exports={fs,path,ROOT,hash,read,clone,equal,write,once,safe,files,inventory,checkInventory,ensure,options,config,verifySources,native};
