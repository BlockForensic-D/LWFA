'use strict';
const C=require('./common'),Snapshots=require('./snapshot');
function run(job){
 const {cfg}=job,n=C.native(cfg);const meta=C.read(C.path.join(job.snapshotDir,'meta.json')),loaded=Snapshots.load(cfg,job.snapshotDir,meta);
 const request=loaded.snapshot.records.get(job.requestID),packageRecord=loaded.snapshot.records.get(job.packageID);C.ensure(request&&packageRecord,'INPUT_RECORD_NOT_IN_SNAPSHOT');
 const identities=job.emptyIdentities?new Map():loaded.identities;
 const presentedDisclosure=job.presentation?C.read(job.presentation):undefined;
 const opts={snapshot:loaded.snapshot,identities,request,packageRecord,packageDir:job.packageDir,expectedCheckpoint:meta.expectedCheckpoint,actualChannel:meta.checkpoint.channelID,historyCheckpoint:meta.checkpoint,...(presentedDisclosure===undefined?{}:{presentedDisclosure})};
 let raw,entrypoint;
 if(job.profile==='PRESENTATION'){entrypoint=C.path.join(cfg.kit,'disclosure/lib/disclosure.js');raw=require(entrypoint).assess(opts);}
 else if(job.profile==='HB'){entrypoint=C.path.join(cfg.hb,'lib/baseline.js');raw=require(entrypoint).assessHashCoC(opts);}
 else if(job.profile==='T2'){
  entrypoint=C.path.join(n.core,'client/package.js');const result=require(entrypoint).assessPackage(job.packageDir,request,packageRecord,loaded.snapshot,meta.checkpoint);
  raw=Object.fromEntries(Object.entries(result).filter(([k])=>!['blobBytes','toolBytes'].includes(k)));
 }else if(job.profile==='T3'){entrypoint=C.path.join(cfg.kit,'disclosure/lib/assurance.js');raw=require(entrypoint).assessResearchPackage(opts);}
 else throw new Error('UNKNOWN_PROFILE');
 return {execution:'REPORT_RETURNED',mode:cfg.mode,profile:job.profile,runtime:{entrypoint,coreRoot:process.env.LWFA_CORE_ROOT,node:process.version},raw};
}
if(require.main===module){const job=C.read(process.argv[2]);try{C.write(job.output,run(job));}catch(error){C.write(job.output,{execution:'UNEXPECTED_ERROR',mode:job.cfg.mode,profile:job.profile,error:{code:error.code||null,message:error.message,stack:error.stack}});process.exitCode=1;}}
module.exports={run};
