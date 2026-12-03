'use strict';
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..'),VENDOR=path.join(ROOT,'vendor/lwfa-v0.5.1');
const io=require(path.join(VENDOR,'client/io'));
const m=io.m,IS=require(path.join(VENDOR,'chaincode/issues'));
const normalisers={InitializeCase:m.validateInitializeInput,RegisterMaterial:m.validateRegisterInput,
 OpenReview:m.validateReviewInput,RegisterPackage:m.validatePackageInput,AppendObservation:m.validateObservationInput,
 RecordIssue:IS.validateIssueInput,RespondIssue:IS.validateResponseInput,DisposeIssue:IS.validateDispositionInput};
const ROLES=['AcquisitionOperator','ForensicInvestigator','AssuranceReviewer','IndependentReviewer'];
const V=value=>({status:'VALUE',value}),U=reason=>({status:'UNKNOWN',reason}),NA=reason=>({status:'NOT_APPLICABLE',reason});
function clone(v){return m.parseJson(m.canonicalJson(v));}
function durable(file,value){
 fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+process.pid+'.tmp';
 const fd=fs.openSync(tmp,'w',0o600);try{fs.writeFileSync(fd,m.canonicalJson(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);const d=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
}
function once(file,build){if(fs.existsSync(file))return io.readJson(file);const v=build();durable(file,v);return v;}
function identifier(s){io.ensure(typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(s),'RUN_ID_INVALID');return s;}
function newID(){return 'p5-'+new Date().toISOString().replace(/[-:.TZ]/g,'')+'-'+crypto.randomBytes(3).toString('hex');}
function payload(method,caseID,id,field,body){return normalisers[method]({schemaVersion:'1.0',caseID,operationID:id,recordID:id,[field]:body});}
function init(caseID,clients,id='case-config'){
 return payload('InitializeCase',caseID,id,'config',{title:'P5 controlled experimental case',members:ROLES.map(role=>({actor:clients[role].actor,roles:[role]})),
 leadInvestigator:clients.ForensicInvestigator.actor,reviewers:[clients.IndependentReviewer.actor],profileRefs:m.getSupportedProfiles().map(p=>p.ref)});
}
function incident(caseID,id,time){return payload('RegisterMaterial',caseID,id,'material',{objectID:id,materialType:'CONTEXT',predecessorRef:null,
 formationContext:{purpose:'P5 controlled concurrency/ledger workload',declaredRecordedTime:V(time)},directDeps:[],data:{subtype:'INCIDENT',reportedSource:'Synthetic P5 fixture',
 incidentSummary:'Controlled test; not a real incident',affectedAssets:['FIXTURE-01'],initialScope:'Declared fixture only',claimedEventTime:U('No real-world event asserted'),
 declaredRecordedTime:V(time),gaps:['Synthetic experiment']}});}
function operationHash(method,p,actor){const {schemaVersion,caseID,operationID,...businessPayload}=normalisers[method](p);return m.hashJson('OPERATION',{operationName:method,schemaVersion,caseID,actor,businessPayload});}
async function allJournal(c,caseID){let afterSequence=0,items=[],head=null;for(;;){const j=await c.query('ListCaseJournal',{caseID,afterSequence,limit:50});if(head===null)head=j.headSequence;
 io.ensure(j.headSequence===head,'JOURNAL_CHANGED_DURING_PAGINATION');items.push(...j.items);if(!j.hasMore)break;io.ensure(j.nextAfterSequence>afterSequence,'JOURNAL_CURSOR_STALLED');afterSequence=j.nextAfterSequence;}
 return {caseID,headSequence:head,items};}
function absent(call){try{call();return false;}catch(e){if(e.fabricFailure&&/NOT_FOUND/.test(e.message))return true;throw e;}}
function clients(name){const {FabricClient}=require(path.join(VENDOR,'client/fabric'));return Object.fromEntries(ROLES.map(role=>[role,new FabricClient(role,{name})]));}
function sourceFiles(dir=ROOT,prefix='') {return fs.readdirSync(dir,{withFileTypes:true}).flatMap(d=>{
 if(['node_modules','results','.git','.caliper-local'].includes(d.name))return [];
 const rel=prefix+d.name;return d.isDirectory()?sourceFiles(path.join(dir,d.name),rel+'/'):[rel];});}
function sourceHash(){return io.sha(Buffer.from(m.canonicalJson(Object.fromEntries(sourceFiles().sort().map(f=>[f,io.sha(fs.readFileSync(path.join(ROOT,f)))])))));}
module.exports={...io,ROOT,VENDOR,IS,ROLES,V,U,NA,clone,durable,once,identifier,newID,payload,init,incident,operationHash,allJournal,absent,clients,sourceFiles,sourceHash,normalisers};
