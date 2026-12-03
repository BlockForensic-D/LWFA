#!/usr/bin/env node
'use strict';
const C=require('./lib/common');
async function main(){
 const command=process.argv[2];const cfg=C.config(C.options(process.argv.slice(3)));
 const allowed=['preflight','seed','resolve','evaluate','report','run-local'];C.ensure(allowed.includes(command),'COMMAND_REQUIRED:'+allowed.join(','));
 if(command==='preflight'){
  const source=C.verifySources(cfg);const adapter=require('./lib/adapters').create(cfg);process.stdout.write(JSON.stringify({source,...adapter.report},null,2)+'\n');return;
 }
 if(command==='report'){const result=require('./lib/report').report(cfg);process.stdout.write(result.report+'\n');return;}
 C.fs.mkdirSync(cfg.out,{recursive:true});const lock=C.path.join(cfg.out,'operation.lock');const fd=C.fs.openSync(lock,'wx',0o600);C.fs.writeFileSync(fd,JSON.stringify({pid:process.pid,command,startedAt:new Date().toISOString()}));C.fs.closeSync(fd);
 try{
  if(command==='run-local')C.ensure(cfg.mode==='local','RUN_LOCAL_MODE_REQUIRED');
  if(command==='seed'||command==='run-local')await require('./lib/seed').seed(cfg);
  if(command==='resolve'||command==='run-local'){const b=require('./lib/binding').seal(cfg);process.stdout.write(`Resolved ${Object.keys(b.branches).length} branches\n`);}
  if(command==='evaluate'||command==='run-local'){
   const rows=require('./lib/evaluate').run(cfg);const r=require('./lib/report').report(cfg);process.stdout.write(`Expected outcome matches: ${rows.filter(x=>x.expectedOutcomeMatched).length}/${rows.length}\n${r.report}\n`);
   if(rows.length!==74||rows.some(x=>!x.expectedOutcomeMatched))process.exitCode=2;
  }
 }finally{C.fs.unlinkSync(lock);}
}
main().catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
