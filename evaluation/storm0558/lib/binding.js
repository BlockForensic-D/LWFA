'use strict';
const C=require('./common'),Seeds=require('./seed'),Snapshots=require('./snapshot');
function seal(cfg){
 const source=C.verifySources(cfg),plan=C.read(C.path.join(cfg.out,'plan.json'));C.ensure(plan.mode===cfg.mode&&C.equal(plan.source,source),'RUN_SOURCE_OR_MODE_MISMATCH');
 const n=C.native(cfg),defs=Seeds.definitions(cfg),branches={};
 for(const [branch,spec] of Object.entries(defs.branches)){
  const dir=C.path.join(cfg.out,'branches',branch),last=branch==='b10'?'K_A':'K_D';const snapDir=C.path.join(dir,'snapshots',last);const loaded=Snapshots.load(cfg,snapDir,C.read(C.path.join(snapDir,'meta.json')));
  const records=new Map(),checkpoints={},rows=defs.rows.filter(r=>spec.includeAliases.includes(r.alias));const schedule={...defs.schedule,...spec.checkpointOverride};
  for(const [a,cond] of Object.entries(schedule))if(spec.includeAliases.includes(cond.after))checkpoints[a]=C.read(C.path.join(dir,'snapshots',a,'meta.json')).checkpoint;
  C.ensure(C.equal([...loaded.snapshot.records.keys()].sort(),spec.includeAliases.map(a=>defs.rows.find(r=>r.alias===a).recordID).sort()),'FINAL_SNAPSHOT_RECORD_SET_MISMATCH');
  const positions={};
  for(const original of rows){
   const row=Seeds.applyPatch(original,spec.patches);const envelope=C.read(C.path.join(dir,'records',row.alias+'.json'));
   const payload=C.read(C.path.join(dir,'outbox',row.alias+'.payload.json')),receipt=C.read(C.path.join(dir,'outbox',row.alias+'.receipt.json'));
   const ctx={n,records,checkpoints,actors:plan.actors,dir,time:C.read(C.path.join(dir,'times',row.alias+'.json')).timestamp};
   if(row.kind==='PACKAGE_RECORD')Seeds.makePackage(cfg,defs,ctx,defs.packages.find(p=>p.alias===row.alias));
   const expected=n.normalizers[row.operation]({schemaVersion:n.m.SCHEMA_VERSION,caseID:plan.caseIDs[branch],operationID:row.alias,recordID:row.recordID,[row.inputField]:Seeds.resolve(row.body,ctx)});
   C.ensure(C.equal(payload,expected),'FROZEN_TEMPLATE_BINDING_MISMATCH:'+row.alias);Seeds.verifySubmission(n,row,payload,envelope,receipt,plan.actors,records);
   C.ensure(C.equal(loaded.snapshot.records.get(row.recordID),envelope),'RECORD_NOT_IN_FINAL_SNAPSHOT');const p=loaded.snapshot.births.get(row.recordID);C.ensure(p?.txID===receipt.txID,'RECEIPT_TX_POSITION_MISMATCH');
   const id=loaded.identities.get(p.txID);C.ensure(id?.status==='DERIVED'&&C.equal(id.actor,envelope.actor)&&id.role===require('./adapters').roles[row.creatorAlias],'CREATOR_ROLE_BINDING_MISMATCH');
   if(row.kind==='REVIEW_REQUEST'){C.ensure(BigInt(p.block)>BigInt(payload.review.checkpointBasis.blockNumber),'BASIS_MUST_PRECEDE_REQUEST');}
   if(row.kind==='PACKAGE_RECORD'){const rb=positions[row.body.requestRef.$recordRef];C.ensure(BigInt(p.block)>BigInt(rb.block)||(p.block===rb.block&&p.index>rb.index),'PACKAGE_MUST_FOLLOW_REQUEST');}
   records.set(row.alias,envelope);positions[row.alias]=p;
  }
  for(const [alias,cp] of Object.entries(checkpoints)){
   const at=Snapshots.load(cfg,C.path.join(dir,'snapshots',alias),C.read(C.path.join(dir,'snapshots',alias,'meta.json')));const cond=schedule[alias];
   C.ensure(at.snapshot.records.has(cond.after),'CHECKPOINT_PRECEDES_PHASE_END');
   const prefix=spec.includeAliases.slice(0,spec.includeAliases.indexOf(cond.after)+1);C.ensure(C.equal([...at.snapshot.records.keys()].sort(),prefix.map(a=>defs.rows.find(r=>r.alias===a).recordID).sort()),'CHECKPOINT_PHASE_RECORD_SET_MISMATCH:'+alias);
   if(cond.before)C.ensure(!at.snapshot.records.has(cond.before),'CHECKPOINT_INCLUDES_FUTURE_PHASE');
  }
  branches[branch]={caseID:plan.caseIDs[branch],records:Object.fromEntries([...records].map(([a,e])=>[a,{recordRef:n.m.recordRef(e),materialRef:e.kind==='MATERIAL_VERSION'?n.m.materialRef(e):null,position:positions[a]}])),checkpoints};
 }
 const boundFiles={};for(const p of ['plan.json','preflight.json',...C.files(C.path.join(cfg.out,'branches')).map(f=>'branches/'+f)])boundFiles[p]=C.hash(C.fs.readFileSync(C.path.join(cfg.out,p)));
 const binding={format:'LWFA_STORM_BINDING_1',mode:cfg.mode,runID:plan.runID,source,oracleSHA256:C.hash(C.fs.readFileSync(C.path.join(cfg.freeze,'protocol/expected-results.json'))),branches,files:boundFiles,meaning:'Receipt and snapshot binding; no conformance outcome yet.'};
 C.once(C.path.join(cfg.out,'binding.json'),binding);return binding;
}
function verify(cfg){const b=C.read(C.path.join(cfg.out,'binding.json'));C.ensure(b.mode===cfg.mode&&C.equal(b.source,C.verifySources(cfg)),'BOUND_SOURCE_OR_MODE_CHANGED');C.checkInventory(cfg.out,b.files);C.ensure(b.oracleSHA256===C.hash(C.fs.readFileSync(C.path.join(cfg.freeze,'protocol/expected-results.json'))),'ORACLE_CHANGED');return b;}
module.exports={seal,verify};
