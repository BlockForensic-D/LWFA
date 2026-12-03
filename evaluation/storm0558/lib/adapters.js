'use strict';
const C=require('./common'),Snapshots=require('./snapshot');
const roles={ 'ACT-AR':'AssuranceReviewer','ACT-AO':'AcquisitionOperator','ACT-FI':'ForensicInvestigator','ACT-IR':'IndependentReviewer'};
function createLocal(cfg){
 process.env.CORE_CHAINCODE_LOGGING_LEVEL=process.env.CORE_CHAINCODE_LOGGING_LEVEL||'error';
 process.env.CORE_CHAINCODE_LOGGING_SHIM=process.env.CORE_CHAINCODE_LOGGING_SHIM||'error';
 const n=C.native(cfg),helpers=require(C.path.join(n.core,'tests/helpers.cjs')),ledger=new helpers.LocalLedger();
 const names={'ACT-AR':'oversight','ACT-AO':'collector','ACT-FI':'investigator','ACT-IR':'reviewer'};
 const actors=Object.fromEntries(Object.entries(names).map(([k,v])=>[k,helpers.ACTORS[v]]));
 const blocks=[Buffer.from(JSON.stringify({number:'0',previousHash:'',transactions:[]}))];
 const known=new Set();
 return {mode:'local',actors,report:{mode:'LOCAL_CONTRACT_TEST',actors,chaincode:'LOCAL_CONTRACT',channel:'forensic-channel',limits:['Synthetic block containers and actor-role evidence.','No peers, orderers, certificate validation or network latency.']},
  async submit(row,payload,outbox){
   const actor=names[row.creatorAlias];n.io.writeJson(C.path.join(outbox,payload.operationID+'.payload.json'),payload);
   const receipt=await ledger.submit(row.operation,payload,actor);const envelope=await ledger.query('GetRecord',{caseID:payload.caseID,selector:{type:'RECORD',recordID:receipt.resultRef.recordID}},actor);
   if(!known.has(receipt.txID)){const b={number:String(blocks.length),previousHash:C.hash(blocks.at(-1)),transactions:[{txID:receipt.txID,record:envelope,actor:actors[row.creatorAlias],role:roles[row.creatorAlias]}]};blocks.push(Buffer.from(JSON.stringify(b)));known.add(receipt.txID);}
   n.io.writeJson(C.path.join(outbox,payload.operationID+'.receipt.json'),receipt);return {receipt,envelope};
  },
  async capture(caseID,dir){C.fs.mkdirSync(dir,{recursive:true});blocks.forEach((b,i)=>C.fs.writeFileSync(C.path.join(dir,`block-${i}.json`),b));const cp={channelID:'forensic-channel',blockNumber:String(blocks.length-1),blockHeaderHash:C.hash(blocks.at(-1))};const meta={mode:'local',caseID,chaincode:'LOCAL_CONTRACT',checkpoint:cp,expectedCheckpoint:{...cp,provenance:{source:'REVIEWER_SUPPLIED',reference:'LOCAL_SYNTHETIC_CAPTURE'}},acquisition:'LOCAL_CONTRACT_TEST',capturedAt:new Date().toISOString()};C.write(C.path.join(dir,'meta.json'),meta);return {...Snapshots.load(cfg,dir,meta),dir};}
 };
}
function packageID(value){if(!value||typeof value!=='object')return null;if(typeof value.package_id==='string')return value.package_id;for(const x of Object.values(value)){const id=packageID(x);if(id)return id;}return null;}
function createFabric(cfg){
 C.ensure(cfg.fabricRoot&&cfg.deploymentFile,'FABRIC_ROOT_AND_DEPLOYMENT_FILE_REQUIRED');C.ensure(!process.env.LWFA_TEST_MODE,'TEST_MODE_FORBIDDEN_FOR_FABRIC');
 const n=C.native(cfg),d=C.read(cfg.deploymentFile);C.ensure(d.channel&&d.chaincode&&d.version&&d.sequence&&d.packageIDs,'DEPLOYMENT_EXPECTATIONS_REQUIRED');
 const {FabricClient}=require(C.path.join(n.core,'client/fabric'));
 const clients=Object.fromEntries(Object.entries(roles).map(([a,r])=>[a,new FabricClient(r,{fabric:cfg.fabricRoot,channel:d.channel,name:d.chaincode})]));
 const reports={};
 for(const a of ['ACT-FI','ACT-AR','ACT-IR']){
  const c=clients[a],org=c.actor.mspID;C.ensure(d.packageIDs[org],'EXPECTED_PACKAGE_ID_REQUIRED:'+org);
  const domain=`org${c.org}.example.com`;
  const adminMSP=C.path.join(c.tn,'organizations/peerOrganizations',domain,'users',`Admin@${domain}`,'msp');
  C.ensure(C.fs.existsSync(C.path.join(adminMSP,'signcerts')),'LIFECYCLE_ADMIN_MSP_REQUIRED:'+org);
  // Admin credentials apply only to read-only lifecycle inspection.
  const lifecycle=Object.create(c);lifecycle.env={...c.env,CORE_PEER_MSPCONFIGPATH:adminMSP};
  const call=args=>{
   C.ensure(args[0]==='lifecycle'&&args[1]==='chaincode'&&['querycommitted','queryapproved','queryinstalled'].includes(args[2]),'LIFECYCLE_READ_ONLY_REQUIRED');
   return JSON.parse(lifecycle.call(args).toString());
  };
  const committed=call(['lifecycle','chaincode','querycommitted','-C',d.channel,'-n',d.chaincode,'--output','json']);
  C.ensure(String(committed.sequence)===String(d.sequence)&&committed.version===d.version,'COMMITTED_DEFINITION_MISMATCH:'+org);
  const approved=call(['lifecycle','chaincode','queryapproved','-C',d.channel,'-n',d.chaincode,'--sequence',String(d.sequence),'--output','json']);
  C.ensure(packageID(approved.source)===d.packageIDs[org],'APPROVED_PACKAGE_MISMATCH:'+org);
  const installed=call(['lifecycle','chaincode','queryinstalled','--output','json']);C.ensure(installed.installed_chaincodes?.some(x=>x.package_id===d.packageIDs[org]),'PACKAGE_NOT_INSTALLED:'+org);
  if(d.validationParameter!==undefined)C.ensure(committed.validation_parameter===d.validationParameter,'ENDORSEMENT_POLICY_MISMATCH:'+org);
  reports[org]={lifecycleReader:{mspID:org,identity:`Admin@${domain}`,scope:'READ_ONLY_LIFECYCLE'},committed,approved,installed,checkpoint:c.checkpoint()};C.ensure(BigInt(reports[org].checkpoint.blockNumber)<4000n,'INSUFFICIENT_REPLAY_HEADROOM');
 }
 const creators=require(C.path.join(cfg.kit,'disclosure/lib/creators'));C.ensure(creators.shimAvailable(),'IDENTITY_LIBRARY_REQUIRED');
 const actors=Object.fromEntries(Object.entries(clients).map(([a,c])=>[a,c.actor]));C.ensure(new Set(Object.values(actors).map(JSON.stringify)).size===4,'ACTORS_MUST_BE_DISTINCT');
 return {mode:'fabric',actors,report:{mode:'LIVE_FABRIC_CLI',actors,deploymentExpected:d,observed:reports,acquisition:'TLS_AUTHENTICATED_ORG3_PEER',limits:['Peer validation metadata trusted.','No independent consensus, signature or institutional validation.']},
  async submit(row,payload,outbox){const c=clients[row.creatorAlias];const envelope=await c.submit(row.operation,payload,outbox);return {envelope,receipt:C.read(C.path.join(outbox,payload.operationID+'.receipt.json'))};},
  async capture(caseID,dir){const c=clients['ACT-IR'];const cp=await c.checkpoint();await c.snapshot(caseID,cp,dir);const meta={mode:'fabric',caseID,chaincode:d.chaincode,checkpoint:cp,expectedCheckpoint:{...cp,provenance:{source:'REVIEWER_SUPPLIED',reference:'ORG3_TLS_PEER:'+c.endpoint}},reader:c.actor,acquisition:'TLS_AUTHENTICATED_ORG3_PEER',capturedAt:new Date().toISOString()};C.write(C.path.join(dir,'meta.json'),meta);return {...Snapshots.load(cfg,dir,meta),dir};}
 };
}
module.exports={create:cfg=>cfg.mode==='local'?createLocal(cfg):createFabric(cfg),roles,packageID};
