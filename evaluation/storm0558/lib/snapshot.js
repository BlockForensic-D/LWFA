'use strict';
const C=require('./common');
function load(cfg,folder,meta,missingFinal=false){
 const n=C.native(cfg);const blocks=[];
 for(let i=0;i<=Number(meta.checkpoint.blockNumber);i++){
  const filename=`block-${i}.${meta.mode==='local'?'json':'pb'}`;const file=C.path.join(folder,filename);
  if(!C.fs.existsSync(file)||(missingFinal&&i===Number(meta.checkpoint.blockNumber))){const e=new Error('BLOCK_FILE_MISSING');e.code='BLOCK_FILE_MISSING';e.stage='SNAPSHOT_INPUT_LOADING';throw e;}
  blocks.push(C.fs.readFileSync(file));
 }
 let snapshot,identities;
 if(meta.mode==='local'){
  const records=new Map(),births=new Map(),headers=[];identities=new Map();let previous='';
  blocks.forEach((raw,index)=>{const b=JSON.parse(raw.toString());C.ensure(b.number===String(index)&&b.previousHash===previous,'LOCAL_BLOCK_CHAIN_MISMATCH');previous=C.hash(raw);headers.push({number:String(index),hash:previous});
   for(const tx of b.transactions){if(tx.record.caseID!==meta.caseID)continue;n.m.verifyEnvelopeCommitment(tx.record);C.ensure(!records.has(tx.record.recordID),'LOCAL_RECORD_OVERWRITE');records.set(tx.record.recordID,tx.record);births.set(tx.record.recordID,{block:String(index),index:0,txID:tx.txID});identities.set(tx.txID,{status:'DERIVED',actor:tx.actor,role:tx.role,block:String(index),index:0});}
  });snapshot={records,births,headers};
 }else{
  snapshot=n.history.replay(blocks,meta.checkpoint.channelID,meta.chaincode,meta.caseID);
  const creators=require(C.path.join(cfg.kit,'disclosure/lib/creators'));C.ensure(creators.shimAvailable(),'IDENTITY_LIBRARY_REQUIRED');identities=creators.identities(blocks,meta.checkpoint.channelID,'lwfa.role');
 }
 const checkpoint=require(C.path.join(cfg.kit,'disclosure/lib/checkpoint'));
 checkpoint.validateCheckpoint(snapshot,meta.expectedCheckpoint,meta.checkpoint.channelID);
 return {snapshot,identities,meta};
}
module.exports={load};
