#!/usr/bin/env node
'use strict';
const C=require('./lib/common'),{createRequire}=require('node:module');
try{
 const cfg=C.config({});const source=C.verifySources(cfg);const layout=C.read(C.path.join(C.ROOT,'RUNTIME_LAYOUT.json'));
 const dependencies={};
 for(const [scope,base,name] of [['chaincode',C.path.join(cfg.kit,'adapter/vendor/lwfa-v0.5.1/chaincode/package.json'),'fabric-contract-api'],['identity',C.path.join(cfg.kit,'disclosure/package.json'),'fabric-shim']]){
  try{const req=createRequire(base);const item=req(name+'/package.json');dependencies[scope]={name,version:item.version,expected:'2.5.8',status:item.version==='2.5.8'?'READY':'VERSION_MISMATCH'};}catch(error){dependencies[scope]={name,status:'NOT_INSTALLED',reason:error.code||error.message};}
 }
 const nodeReady=Number(process.versions.node.split('.')[0])>=22;
 process.stdout.write(JSON.stringify({sourceStatus:'MATCH',node:process.version,nodeReady,dependencies,runtimeFiles:layout.sourceFiles.length,source},null,2)+'\n');
 if(!nodeReady||Object.values(dependencies).some(x=>x.status!=='READY'))process.exitCode=2;
}catch(error){process.stderr.write(error.stack+'\n');process.exitCode=1;}
