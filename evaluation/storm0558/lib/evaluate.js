'use strict';
const {spawnSync}=require('node:child_process');
const C=require('./common'),Binding=require('./binding'),Snapshots=require('./snapshot'),Evaluator=require('./evaluator');
function worker(job,jobsDir,label){
 C.fs.mkdirSync(jobsDir,{recursive:true});const input=C.path.join(jobsDir,label+'.job.json'),output=C.path.join(jobsDir,label+'.output.json');C.write(input,{...job,output});
 const result=spawnSync(process.execPath,[C.path.join(__dirname,'worker.js'),input],{encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});
 C.write(C.path.join(jobsDir,label+'.process.json'),{exitStatus:result.status,signal:result.signal,error:result.error?.message||null,stdout:result.stdout,stderr:result.stderr});
 if(!C.fs.existsSync(output))return {execution:'UNEXPECTED_ERROR',error:{message:result.error?.message||'WORKER_NO_OUTPUT',exitStatus:result.status}};
 const response=C.read(output);if(result.status!==0&&response.execution==='REPORT_RETURNED')return {execution:'UNEXPECTED_ERROR',error:{message:'WORKER_EXIT_AFTER_REPORT',exitStatus:result.status}};
 return response;
}
function copyDir(src,dest){C.fs.cpSync(src,dest,{recursive:true,errorOnExist:true,force:false});}
function run(cfg){
 const binding=Binding.verify(cfg),sets=C.read(C.path.join(cfg.freeze,'protocol/expected-alias-sets.json')).sets;
 const expectations=C.read(C.path.join(cfg.freeze,'protocol/expected-results.json')).instances;const registry=C.read(C.path.join(cfg.freeze,'protocol/scenario-registry.json')).instances;
 const dest=C.path.join(cfg.out,'evaluation');C.ensure(!C.fs.existsSync(dest),'EVALUATION_ALREADY_EXISTS');C.fs.mkdirSync(dest,{recursive:true});
 const rawDir=C.path.join(dest,'raw'),presentations={};let rows=[];
 function presentation(branch,view){
  const key=branch+'-'+view;if(presentations[key])return presentations[key];const s=sets[view],base=C.path.join(cfg.out,'branches',branch);
  const pkg=['A','B','B10'].includes(view)?'PKA':view==='C'?'PKB':'PKC';const result=worker({cfg,profile:'PRESENTATION',snapshotDir:C.path.join(base,'snapshots',s.cutoff),requestID:binding.branches[branch].records[s.request].recordRef.recordID,packageID:binding.branches[branch].records[pkg].recordRef.recordID,packageDir:C.path.join(base,'packages',pkg)},C.path.join(dest,'controls'),key);
  C.ensure(result.execution==='REPORT_RETURNED','CONTROL_PRESENTATION_BUILD_FAILED:'+key);
  const file=C.path.join(dest,'presentations',key+'.json');C.write(file,result.raw);presentations[key]=file;return file;
 }
 for(const e of expectations){
  const base=C.path.join(cfg.out,'branches',e.branch),s=sets[e.view],bound=binding.branches[e.branch];const instanceDir=C.path.join(dest,'variants',e.instanceID);let packageDir=C.path.join(base,'packages',e.packageAlias),snapshotDir=C.path.join(base,'snapshots',s.cutoff);
  let pres=presentation(e.branch,e.view);const type=e.mutation.type;C.fs.mkdirSync(instanceDir,{recursive:true});
  if(type==='REMOVE_ONE_REQUIRED_RECORD'){const p=C.read(pres);const rid=bound.records[e.mutation.alias].recordRef.recordID;C.ensure(p.requiredRecords.filter(x=>x.record.recordID===rid).length===1,'OMISSION_TARGET_NOT_UNIQUE');p.requiredRecords=p.requiredRecords.filter(x=>x.record.recordID!==rid);pres=C.path.join(instanceDir,'presented.json');C.write(pres,p);}
  if(type==='USE_CONTROL_PRESENTATION')pres=presentation(e.branch,e.mutation.sourceView);
  if(['REMOVE_BLOB_FILE','XOR_BYTE'].includes(type)){
   const src=packageDir;packageDir=C.path.join(instanceDir,'package');copyDir(src,packageDir);const manifest=C.read(C.path.join(packageDir,'manifest.json'));const ref=bound.records[e.mutation.artifactAlias].materialRef;const f=manifest.suppliedFiles.find(x=>C.equal(x.blobRef.ownerVersionRef,ref));C.ensure(f,'BLOB_MUTATION_TARGET_MISSING');const file=C.safe(packageDir,f.relativePath);
   if(type==='REMOVE_BLOB_FILE')C.fs.unlinkSync(file);else{const bytes=C.fs.readFileSync(file);C.ensure(e.mutation.offset<bytes.length,'XOR_OFFSET_OUTSIDE_BLOB');bytes[e.mutation.offset]^=e.mutation.mask;C.fs.writeFileSync(file,bytes);}
  }
  let observed;
  if(type==='REMOVE_FINAL_BLOCK_FILE_BEFORE_REPLAY'){
   const src=snapshotDir;snapshotDir=C.path.join(instanceDir,'snapshot');copyDir(src,snapshotDir);const meta=C.read(C.path.join(snapshotDir,'meta.json'));C.fs.unlinkSync(C.path.join(snapshotDir,`block-${meta.checkpoint.blockNumber}.${cfg.mode==='local'?'json':'pb'}`));
   try{Snapshots.load(cfg,snapshotDir,meta);observed={execution:'REPORT_RETURNED',profiles:{},mode:cfg.mode};}
   catch(error){observed=error.code==='BLOCK_FILE_MISSING'?{execution:'INPUT_UNAVAILABLE',mode:cfg.mode,operationalError:{code:error.code,stage:error.stage,verifiersCalled:[],nativeReports:null}}:{execution:'UNEXPECTED_ERROR',mode:cfg.mode,error:{message:error.message}};}
  }else{
   const job={cfg,snapshotDir,packageDir,presentation:pres,requestID:bound.records[s.request].recordRef.recordID,packageID:bound.records[e.packageAlias].recordRef.recordID,emptyIdentities:type==='REPLACE_IDENTITIES_WITH_EMPTY_MAP'};
   const profiles={};for(const p of ['HB','T2','T3'])profiles[p]=worker({...job,profile:p},C.path.join(instanceDir,'workers'),p);
   observed={execution:Object.values(profiles).every(p=>p.execution==='REPORT_RETURNED')?'REPORT_RETURNED':'UNEXPECTED_ERROR',mode:cfg.mode,profiles};
  }
  const decision=Evaluator.evaluate(e,observed,bound);const reg=registry.find(x=>x.instanceID===e.instanceID);
  const row={instanceID:e.instanceID,view:e.view,branch:e.branch,kind:reg.kind,stratum:reg.stratum||null,mode:cfg.mode,scopeApplicability:e.scopeApplicability,...decision};
  C.write(C.path.join(rawDir,e.instanceID+'.json'),observed);C.write(C.path.join(dest,'decisions',e.instanceID+'.json'),row);rows.push(row);
  if(e.instanceID.startsWith('ST-00-')){
   process.stdout.write(`${e.instanceID}: ${decision.expectedOutcomeMatched?'MATCH':'MISMATCH'}\n`);
   if(!decision.expectedOutcomeMatched){C.write(C.path.join(dest,'summary.json'),summary(cfg,binding,rows,'STOPPED_CONTROL_MISMATCH'));return rows;}
  }
 }
 Binding.verify(cfg);C.write(C.path.join(dest,'summary.json'),summary(cfg,binding,rows,'COMPLETED'));
 const resultFiles=C.inventory(dest);C.once(C.path.join(cfg.out,'evaluation-manifest.json'),{bindingSHA256:C.hash(C.fs.readFileSync(C.path.join(cfg.out,'binding.json'))),files:resultFiles});return rows;
}
function summary(cfg,binding,rows,status){return {status,mode:cfg.mode,evidenceClass:cfg.mode==='local'?'LOCAL_CONTRACT_AND_VERIFIER_INTEGRATION':'LIVE_FABRIC_SEED_AND_OFFLINE_VERIFIER_REPLAY',runID:binding.runID,freezeSHA256:binding.source.freezeSHA256,oracleSHA256:binding.oracleSHA256,inputCount:rows.length,expectedOutcomeMatches:rows.filter(x=>x.expectedOutcomeMatched).length,mismatches:rows.filter(x=>!x.expectedOutcomeMatched).map(x=>x.instanceID),nativeProfileCalls:rows.filter(x=>x.instanceID!=='ST-08-missing-block').length*3,meaning:'Conformance to frozen authored expectations; no general detection accuracy or overall evidence acceptance.',rows};}
module.exports={run,worker,summary};
