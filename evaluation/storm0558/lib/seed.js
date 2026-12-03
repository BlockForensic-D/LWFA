'use strict';
const C=require('./common'),Adapters=require('./adapters'),Snapshots=require('./snapshot');
function definitions(cfg){const read=p=>C.read(C.path.join(cfg.freeze,'protocol',p));return {rows:read('record-graph.json').records,branches:read('branches.json').branches,schedule:read('seed-order.json').checkpoints,packages:read('package-recipes.json').packages,blobs:read('blob-inventory.json'),sets:read('expected-alias-sets.json').sets};}
function resolve(value,ctx){
 if(Array.isArray(value))return value.map(v=>resolve(v,ctx));
 if(value&&typeof value==='object'){
  const keys=Object.keys(value);
  if(keys.length===1&&keys[0].startsWith('$')){
   const key=keys[0],a=value[key];
   if(key==='$materialRef')return ctx.n.m.materialRef(ctx.records.get(a));
   if(key==='$recordRef')return ctx.n.m.recordRef(ctx.records.get(a));
   if(key==='$actor'){C.ensure(ctx.actors[a],'ACTOR_UNBOUND');return ctx.actors[a];}
   if(key==='$checkpoint'){C.ensure(ctx.checkpoints[a],'CHECKPOINT_UNBOUND:'+a);return ctx.checkpoints[a];}
   if(key==='$manifestSHA256')return C.hash(C.fs.readFileSync(C.path.join(ctx.dir,'packages',a,'manifest.json')));
   if(key==='$recordedTime')return {status:'VALUE',value:ctx.time};
   throw new Error('UNSUPPORTED_TOKEN:'+key);
  }
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,resolve(v,ctx)]));
 }
 return value;
}
function applyPatch(row,patches){const r=C.clone(row);for(const p of patches.filter(p=>p.alias===r.alias)){const keys=p.path.split('.');let target=r;for(const k of keys.slice(0,-1))target=target[k];C.ensure(keys.at(-1) in target,'PATCH_PATH_MISSING');target[keys.at(-1)]=p.value;}return r;}
function verifySubmission(n,row,payload,envelope,receipt,actors,records){
 n.m.verifyEnvelopeCommitment(envelope);n.state.validateReceipt(receipt);
 const {schemaVersion,caseID,operationID,...businessPayload}=payload;
 const actor=actors[row.creatorAlias];const expectedHash=n.m.hashJson('OPERATION',{operationName:row.operation,schemaVersion,caseID,actor,businessPayload});
 C.ensure(receipt.inputHash===expectedHash&&receipt.operationName===row.operation&&receipt.caseID===caseID&&receipt.operationID===operationID&&C.equal(receipt.actor,actor),'RECEIPT_BINDING_MISMATCH');
 C.ensure(C.equal(receipt.resultRef,n.m.recordRef(envelope)),'RECEIPT_RESULT_MISMATCH');
 C.ensure(envelope.caseID===caseID&&envelope.recordID===row.recordID&&envelope.kind===row.kind&&C.equal(envelope.actor,actor),'ENVELOPE_BINDING_MISMATCH');
 const body=C.clone(payload[row.inputField]);if(row.expectedAllocatedVersion)body.version=row.expectedAllocatedVersion;
 if(row.expectedSealedFields){body.issueSeq=row.expectedSealedFields.issueSeq;body.previousEventRef=n.m.recordRef(records.get('C1'));}
 C.ensure(C.equal(envelope.body,body),'COMMITTED_BODY_MISMATCH:'+row.alias);
 C.ensure(C.equal(envelope.admissionPolicyRef,n.m.getAdmissionProfile().ref),'ADMISSION_PROFILE_MISMATCH');
}
function makePackage(cfg,defs,ctx,recipe){
 const n=ctx.n,q=ctx.records.get(recipe.requestAlias);C.ensure(q,'PACKAGE_REQUEST_MISSING');
 const cpAlias=defs.rows.find(x=>x.alias===recipe.requestAlias).body.checkpointBasis.$checkpoint;
 const folder=C.path.join(ctx.dir,'snapshots',cpAlias);const meta=C.read(C.path.join(folder,'meta.json'));const s=Snapshots.load(cfg,folder,meta).snapshot;
 const mats=n.package.closure(n.issueClient.at(s,q.body.checkpointBasis),q.body),basis=n.issueClient.basisContext(s,q,mats);
 const files=new Map();for(const [a,b] of Object.entries(defs.blobs)){const e=ctx.records.get(a);if(e)files.set(n.package.blobKey({ownerVersionRef:n.m.materialRef(e),slotID:b.slotID}),C.path.join(cfg.freeze,b.path));}
 const dest=C.path.join(ctx.dir,'packages',recipe.alias);C.fs.mkdirSync(C.path.dirname(dest),{recursive:true});
 const build=C.fs.mkdtempSync(C.path.join(C.path.dirname(dest),'.package-'));
 try {
 const manifest=n.package.buildPackage(build,q,ctx.records.get('CFG'),mats,files,new Map(),basis),mu=recipe.mutation;
 if(mu.operation==='OMIT_PACKAGE_RECORD'){
  const omitted=ctx.records.get(mu.omittedAlias);manifest[mu.field]=manifest[mu.field].filter(e=>e.recordID!==omitted.recordID);
  if(mu.removeOwnedBlobDescriptorAndFile){const ref=n.m.materialRef(omitted);const removed=manifest.suppliedFiles.filter(f=>C.equal(f.blobRef.ownerVersionRef,ref));for(const f of removed)C.fs.unlinkSync(C.safe(build,f.relativePath));manifest.suppliedFiles=manifest.suppliedFiles.filter(f=>!C.equal(f.blobRef.ownerVersionRef,ref));}
 }else if(mu.operation==='REPLACE_MANIFEST_TARGET')manifest.targetRef=resolve(mu.replacementTarget,ctx);
 else C.ensure(mu.operation==='NONE','PACKAGE_MUTATION_UNSUPPORTED');
 pruneEmptyDirectories(build,new Set(manifest.suppliedFiles.concat(manifest.tools).flatMap(f=>{const parts=f.relativePath.split('/');return parts.slice(0,-1).map((_,i)=>parts.slice(0,i+1).join('/'));})));
 n.io.writeJson(C.path.join(build,'manifest.json'),manifest);
 if(C.fs.existsSync(dest)){C.ensure(C.equal(C.inventory(dest),C.inventory(build)),'PACKAGE_RECIPE_MISMATCH:'+recipe.alias);n.io.packageInventory(dest,manifest.suppliedFiles.concat(manifest.tools).map(f=>f.relativePath));}
 else C.fs.renameSync(build,dest);
 return dest;
 } finally {if(C.fs.existsSync(build))C.fs.rmSync(build,{recursive:true});}
}
function pruneEmptyDirectories(root,allowed,prefix=''){for(const entry of C.fs.readdirSync(root,{withFileTypes:true})){if(!entry.isDirectory())continue;const rel=prefix+entry.name,dir=C.path.join(root,entry.name);pruneEmptyDirectories(dir,allowed,rel+'/');if(!allowed.has(rel)&&C.fs.readdirSync(dir).length===0)C.fs.rmdirSync(dir);}}
async function seed(cfg){
 C.ensure(/^[A-Za-z0-9-]{1,16}$/.test(cfg.runID||''),'RUN_ID_1_TO_16_ASCII_REQUIRED');
 C.ensure(!C.fs.existsSync(C.path.join(cfg.out,'binding.json')),'RUN_ALREADY_SEALED');
 const source=C.verifySources(cfg),n=C.native(cfg),defs=definitions(cfg);
 if(cfg.mode==='local')C.ensure(!C.fs.existsSync(C.path.join(cfg.out,'plan.json')),'LOCAL_RUN_REQUIRES_NEW_OUTPUT_DIRECTORY');
 const adapter=Adapters.create(cfg);C.fs.mkdirSync(cfg.out,{recursive:true});
 const plan={format:'LWFA_STORM_RUN_1',runID:cfg.runID,mode:cfg.mode,actors:adapter.actors,source,caseIDs:Object.fromEntries(Object.keys(defs.branches).map(b=>[b,`storm0558-v11-${cfg.runID}-${b}`]))};
 C.once(C.path.join(cfg.out,'plan.json'),plan);C.write(C.path.join(cfg.out,'preflight.json'),{...adapter.report,environment:{node:process.version,platform:process.platform,arch:process.arch,core:n.core,kit:cfg.kit,hb:cfg.hb},checkedAt:new Date().toISOString()});
 for(const [branch,spec] of Object.entries(defs.branches)){
  const dir=C.path.join(cfg.out,'branches',branch),records=new Map(),checkpoints={};const schedule={...defs.schedule,...spec.checkpointOverride};
  const rows=defs.rows.filter(r=>spec.includeAliases.includes(r.alias));const ctx={n,records,checkpoints,actors:adapter.actors,dir,time:null};
  for(const original of rows){
   const row=applyPatch(original,spec.patches),timestampFile=C.path.join(dir,'times',row.alias+'.json');
   ctx.time=C.fs.existsSync(timestampFile)?C.read(timestampFile).timestamp:new Date().toISOString();C.once(timestampFile,{timestamp:ctx.time});
   if(row.kind==='PACKAGE_RECORD')makePackage(cfg,defs,ctx,defs.packages.find(p=>p.alias===row.alias));
   const payload=n.normalizers[row.operation]({schemaVersion:n.m.SCHEMA_VERSION,caseID:plan.caseIDs[branch],operationID:row.alias,recordID:row.recordID,[row.inputField]:resolve(row.body,ctx)});
   const outbox=C.path.join(dir,'outbox');const payloadFile=C.path.join(outbox,row.alias+'.payload.json');if(C.fs.existsSync(payloadFile))C.ensure(C.equal(C.read(payloadFile),payload),'OUTBOX_CHANGED');
   const {envelope,receipt}=await adapter.submit(row,payload,outbox);verifySubmission(n,row,payload,envelope,receipt,adapter.actors,records);records.set(row.alias,envelope);C.once(C.path.join(dir,'records',row.alias+'.json'),envelope);
   for(const [alias,condition] of Object.entries(schedule).filter(([,x])=>x.after===row.alias)){
    const cpDir=C.path.join(dir,'snapshots',alias),metaFile=C.path.join(cpDir,'meta.json');let captured;
    if(C.fs.existsSync(metaFile))captured=Snapshots.load(cfg,cpDir,C.read(metaFile));else captured=await adapter.capture(plan.caseIDs[branch],cpDir);
    checkpoints[alias]=captured.meta.checkpoint;
   }
  }
  C.write(C.path.join(dir,'seed-summary.json'),{branch,caseID:plan.caseIDs[branch],recordCount:records.size,checkpoints,status:'SEEDED',mode:cfg.mode});
  process.stdout.write(`Seed ${branch}: ${records.size} records (${cfg.mode})\n`);
 }
 C.ensure(C.equal(source,C.verifySources(cfg)),'SOURCE_CHANGED_DURING_SEED');return plan;
}
module.exports={seed,definitions,resolve,applyPatch,verifySubmission,makePackage,pruneEmptyDirectories};
