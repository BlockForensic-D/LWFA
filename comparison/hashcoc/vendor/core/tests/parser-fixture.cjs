'use strict';
const os=require('node:os');
const {fs,path,m,sha,writeJson,readJson}=require('../client/io'),p=require('../client/package');
const {ready,input,expected,tool}=require('./v04-fixture.cjs');
async function fixture() {
  const x=await ready();const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lwfa-pkg-test-'));const records=new Map();
  for(const [key,value] of x.ledger.values)if(key.startsWith('\0lwfa.record\0')) {const e=m.parseJson(value.toString());records.set(e.recordID,e);}
  const request=records.get('req'),config=records.get('case-config'),materials=p.closure(records,request.body);
  const files=new Map(),tools=new Map();fs.writeFileSync(path.join(dir,'input'),input);fs.writeFileSync(path.join(dir,'expected'),expected);fs.writeFileSync(path.join(dir,'tool'),tool);
  for(const item of p.blobItems(materials))files.set(p.blobKey(item.blobRef),item.descriptor.slotID==='log'?path.join(dir,'input'):path.join(dir,'expected'));
  tools.set(p.rkey(x.exam.ref),path.join(dir,'tool'));const packageDir=path.join(dir,'package');
  p.buildPackage(packageDir,request,config,materials,files,tools);
  const births=new Map([...records].map(([id])=>[id,{block:id==='req'?'11':id==='pkg'?'12':'1',index:0,txID:id}]));
  const headers=[{number:'10',hash:'c'.repeat(64)},{number:'12',hash:'f'.repeat(64)}];
  const snapshot={records,births,headers};const checkpoint={channelID:'forensic-channel',blockNumber:'12',blockHeaderHash:'f'.repeat(64)};
  let packageRecord;
  function rebind() {
    const current=records.get('pkg');packageRecord=m.commitEnvelope({...Object.fromEntries(Object.entries(current).filter(([k])=>k!=='commitment')),
      body:{...current.body,manifestHash:sha(fs.readFileSync(path.join(packageDir,'manifest.json')))}});records.set('pkg',packageRecord);
  }
  rebind();return {...x,dir,packageDir,records,request,config,materials,snapshot,checkpoint,rebind,
    files,tools,
    packageRecord:()=>packageRecord,
    assess:()=>p.assessPackage(packageDir,request,packageRecord,snapshot,checkpoint),
    verify:()=>p.verifyPackage(packageDir,request,packageRecord,snapshot,checkpoint),
    edit:fn=>{const f=path.join(packageDir,'manifest.json');const o=readJson(f);fn(o);writeJson(f,o);rebind();},
    cleanup:()=>{x.cleanup();fs.rmSync(dir,{recursive:true,force:true});}};
}
module.exports={fixture};
