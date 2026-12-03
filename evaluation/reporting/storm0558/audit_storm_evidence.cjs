#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const [runtimeArg,evidenceArg,outputArg]=process.argv.slice(2);
if(!runtimeArg||!evidenceArg||!outputArg)throw Error('ARGUMENTS_REQUIRED: runtime evidence output');
const runtime=path.resolve(runtimeArg),root=path.resolve(evidenceArg),out=path.resolve(outputArg);
if(out===root||out.startsWith(root+path.sep)||out===runtime||out.startsWith(runtime+path.sep))throw Error('OUTPUT_OVERLAPS_INPUT');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const file=relative=>{const p=path.resolve(root,relative);assert(p.startsWith(root+path.sep));return p;};
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const sha=p=>hash(fs.readFileSync(p));
const C=require(path.join(runtime,'lib/common')),E=require(path.join(runtime,'lib/evaluator'));
const cfg=C.config({out,mode:'fabric'}),n=C.native(cfg),Seeds=require(path.join(runtime,'lib/seed'));
C.verifySources(cfg);
const exported=read(file('EXPORT_MANIFEST.json')),binding=read(file('binding.json')),manifest=read(file('evaluation-manifest.json')),summary=read(file('evaluation/summary.json')),plan=read(file('plan.json'));
const expectations=read(path.join(runtime,'freeze/protocol/expected-results.json')).instances;
const registry=read(path.join(runtime,'freeze/protocol/scenario-registry.json')).instances;
const specs=read(path.join(runtime,'freeze/protocol/branches.json')).branches;
const graph=read(path.join(runtime,'freeze/protocol/record-graph.json')).records;
const counts={exportHashes:0,originalManifestHashes:0,recomputedMatches:0,workerProcesses:0,presentationProcesses:0,records:0,receipts:0,snapshots:0,headerReferences:0};
assert.equal(sha(file('binding.json')),manifest.bindingSHA256);
assert.equal(exported.bindingSHA256,manifest.bindingSHA256);
assert.equal(sha(path.join(runtime,'freeze/protocol/expected-results.json')),binding.oracleSHA256);
assert.equal(summary.oracleSHA256,binding.oracleSHA256);
assert.deepEqual(binding.source,plan.source);assert.deepEqual(binding.source,exported.source);
for(const [relative,digest] of Object.entries(exported.files)){
 assert.equal(sha(file(relative)),digest,relative);counts.exportHashes++;
 const expected=relative.startsWith('evaluation/')?manifest.files[relative.slice(11)]:binding.files[relative];
 if(expected){assert.equal(digest,expected,relative);counts.originalManifestHashes++;}
}
assert.equal(counts.exportHashes,exported.exportedFiles);assert.equal(counts.originalManifestHashes,exported.hashVerifiedFiles);
assert.equal(expectations.length,74);assert.equal(summary.rows.length,74);
const rows=[],operations=[],headers=new Map();
const get=(o,p)=>p.split('.').reduce((v,k)=>v?.[k],o);
for(const e of expectations){
 const raw=read(file(`evaluation/raw/${e.instanceID}.json`));
 const decision=read(file(`evaluation/decisions/${e.instanceID}.json`));
 const recomputed=E.evaluate(e,raw,binding.branches[e.branch]);
 assert.equal(recomputed.expectedOutcomeMatched,true,e.instanceID);assert.deepEqual(recomputed.errors,[]);
 const expectedRow={instanceID:e.instanceID,view:e.view,branch:e.branch,kind:registry.find(x=>x.instanceID===e.instanceID).kind,stratum:registry.find(x=>x.instanceID===e.instanceID).stratum||null,mode:'fabric',scopeApplicability:e.scopeApplicability,...recomputed};
 assert.deepEqual(decision,expectedRow,e.instanceID);assert.deepEqual(summary.rows.find(x=>x.instanceID===e.instanceID),decision,e.instanceID);
 counts.recomputedMatches++;
 const row={instanceID:e.instanceID,kind:decision.kind,stratum:decision.stratum||'',view:e.view,branch:e.branch,execution:raw.execution,recomputedMatch:true,HB_disclosureScope:e.scopeApplicability['HB.disclosureCompleteness'],T2_disclosureScope:e.scopeApplicability['T2.disclosureCompleteness']};
 for(const profile of ['HB','T2','T3']){
  const result=raw.profiles?.[profile];
  if(!result){row[profile+'_binding']='NOT_CALLED';continue;}
  assert.equal(result.execution,'REPORT_RETURNED');assert.equal(result.runtime.node,'v22.23.5');
  const process=read(file(`evaluation/variants/${e.instanceID}/workers/${profile}.process.json`));
  assert.deepEqual(process,{exitStatus:0,signal:null,error:null,stdout:'',stderr:''});counts.workerProcesses++;
  const v=result.raw,packageResult=profile==='T3'?v.packageAssessment:v;
  row[profile+'_binding']=packageResult.binding;row[profile+'_context']=packageResult.context||'N/E';
  row[profile+'_materialStatuses']=(packageResult.materialResults||[]).map(x=>x.status).join(';');
  row[profile+'_missingPackage']=(packageResult.contextFailure?.missing||[]).join(';');
  if(profile==='T3'){
   row.T3_presentedCoverage=v.presentedDisclosureCheck.coverageStatus;
   row.T3_missingDisclosure=v.presentedDisclosureCheck.missingRecordIDs.join(';');
   row.T3_flags=v.disclosure.flags.join(';');row.T3_procedure=v.procedure.status;
  }
 }
 rows.push(row);
}
for(const p of Object.keys(exported.files).filter(p=>p.startsWith('evaluation/controls/')&&p.endsWith('.process.json'))){
 assert.deepEqual(read(file(p)),{exitStatus:0,signal:null,error:null,stdout:'',stderr:''});counts.presentationProcesses++;
}
const txIDs=new Set();
for(const [branch,branchBinding] of Object.entries(binding.branches)){
 const records=new Map();const checkpoints=branchBinding.checkpoints;
 const sequence=specs[branch].includeAliases;assert.deepEqual(Object.keys(branchBinding.records),sequence);
 for(const alias of sequence){
  const original=graph.find(x=>x.alias===alias),row=Seeds.applyPatch(original,specs[branch].patches);
  const envelope=read(file(`branches/${branch}/records/${alias}.json`)),payload=read(file(`branches/${branch}/outbox/${alias}.payload.json`)),receipt=read(file(`branches/${branch}/outbox/${alias}.receipt.json`));
  Seeds.verifySubmission(n,row,payload,envelope,receipt,plan.actors,records);
  assert.deepEqual(n.m.recordRef(envelope),branchBinding.records[alias].recordRef);
  assert.deepEqual(receipt.resultRef,branchBinding.records[alias].recordRef);
  assert.equal(receipt.txID,branchBinding.records[alias].position.txID);
  assert.equal(receipt.caseSeq,records.size+1);assert(!txIDs.has(receipt.txID));txIDs.add(receipt.txID);
  if(row.kind!=='PACKAGE_RECORD'){
   const timestamp=read(file(`branches/${branch}/times/${alias}.json`)).timestamp;
   const resolved=Seeds.resolve(row.body,{n,records,checkpoints,actors:plan.actors,time:timestamp});
   const expected=n.normalizers[row.operation]({schemaVersion:n.m.SCHEMA_VERSION,caseID:plan.caseIDs[branch],operationID:alias,recordID:row.recordID,[row.inputField]:resolved});
   assert.deepEqual(payload,expected,branch+':'+alias);
  }
  records.set(alias,envelope);counts.records++;counts.receipts++;
  operations.push({branch,alias,operation:receipt.operationName,role:require(path.join(runtime,'lib/adapters')).roles[row.creatorAlias],caseSeq:receipt.caseSeq,block:branchBinding.records[alias].position.block,txID:receipt.txID});
 }
 for(const [alias,checkpoint] of Object.entries(checkpoints)){
  const snapshot=read(file(`branches/${branch}/snapshots/${alias}/summary.json`)),meta=read(file(`branches/${branch}/snapshots/${alias}/meta.json`));
  assert.deepEqual(snapshot.checkpoint,checkpoint);assert.deepEqual(meta.checkpoint,checkpoint);
  assert.deepEqual(snapshot.reader,plan.actors['ACT-IR']);assert.deepEqual(meta.reader,plan.actors['ACT-IR']);
  const {provenance,...expected}=meta.expectedCheckpoint;assert.deepEqual(expected,checkpoint);
  assert.equal(snapshot.headers.length,Number(checkpoint.blockNumber)+1);
  assert.equal(snapshot.headers.at(-1).hash,checkpoint.blockHeaderHash);
  for(const [i,header] of snapshot.headers.entries()){
   assert.equal(header.number,String(i));if(headers.has(i))assert.equal(header.hash,headers.get(i));else headers.set(i,header.hash);counts.headerReferences++;
  }
  const expectedRecords=[...records].filter(([a])=>BigInt(branchBinding.records[a].position.block)<=BigInt(checkpoint.blockNumber));
  assert.deepEqual(snapshot.records.map(x=>x.recordID).sort(),expectedRecords.map(([,x])=>x.recordID).sort());
  for(const [a,record] of expectedRecords){assert.deepEqual(snapshot.records.find(x=>x.recordID===record.recordID),record);assert.deepEqual(snapshot.births[record.recordID],branchBinding.records[a].position);}
  counts.snapshots++;
 }
}
assert.equal(counts.workerProcesses,219);assert.equal(counts.presentationProcesses,6);assert.equal(counts.records,69);assert.equal(counts.snapshots,14);
const findings={status:'EXPORTED_EVIDENCE_CONSISTENT',runID:binding.runID,counts,uniqueHeaderNumbers:headers.size,
 source:binding.source,oracleSHA256:binding.oracleSHA256,
 limits:['Assertions recomputed from native reports; verifiers were not rerun on raw blocks.','Snapshot summary consistency is not cryptographic verification of absent block data.','Expected checkpoint is copied from the same Org3 peer checkpoint.','Package payload hashes are checked against receipts; original package manifests/blobs are not part of this export.']};
fs.mkdirSync(out,{recursive:true});
for(const [name,data] of [['audit-results.json',findings],['verdicts.json',rows],['operations.json',operations]])fs.writeFileSync(path.join(out,name),JSON.stringify(data,null,2)+'\n');
const keys=[...new Set(rows.flatMap(Object.keys))];const csv=v=>'"'+String(v??'').replaceAll('"','""')+'"';
fs.writeFileSync(path.join(out,'verdicts.csv'),[keys.map(csv).join(','),...rows.map(r=>keys.map(k=>csv(r[k])).join(','))].join('\n')+'\n');
process.stdout.write(JSON.stringify(findings,null,2)+'\n');
