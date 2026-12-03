'use strict';
const C=require('./common');
function get(obj,selector){const parts=selector.split('.');function walk(v,index){if(index===parts.length)return v;const part=parts[index];if(part.endsWith('[]')){const list=v?.[part.slice(0,-2)];return Array.isArray(list)?list.map(x=>walk(x,index+1)):undefined;}return walk(v?.[part],index+1);}return walk(obj,0);}
function sameSet(actual,wanted){if(!Array.isArray(actual)||!Array.isArray(wanted))return false;const a=actual.map(x=>JSON.stringify(x)),b=wanted.map(x=>JSON.stringify(x));return new Set(a).size===a.length&&new Set(b).size===b.length&&C.equal(a.sort(),b.sort());}
function evaluate(expectation,observed,bindings){
 const errors=[];const add=(profile,path,expected,actual)=>errors.push({profile,path,expected,actual:actual===undefined?'FIELD_ABSENT':actual});
 if(expectation.expectedExecution==='INPUT_UNAVAILABLE'){
  if(observed.execution!=='INPUT_UNAVAILABLE')add('RUNNER','execution','INPUT_UNAVAILABLE',observed.execution);
  if(!C.equal(observed.operationalError,expectation.expectedOperationalError))add('RUNNER','operationalError',expectation.expectedOperationalError,observed.operationalError);
  return {expectedOutcomeMatched:!errors.length,errors};
 }
 if(observed.execution!=='REPORT_RETURNED')add('RUNNER','execution','REPORT_RETURNED',observed.execution);
 for(const profile of ['HB','T2','T3']){
  const item=observed.profiles?.[profile];if(item?.execution!=='REPORT_RETURNED'){add(profile,'execution','REPORT_RETURNED',item);continue;}
  for(const rule of expectation.rawAssertions[profile]){
   const actual=get(item.raw,rule.path);let expected=rule.value,ok;
   if(rule.operator==='RESOLVED_RECORD_ID_SET'){expected=rule.aliases.map(a=>{C.ensure(bindings.records[a],'EXPECTED_ALIAS_UNBOUND:'+a);return bindings.records[a].recordRef.recordID;});ok=sameSet(actual,expected);}
   else if(rule.operator==='SET_EQUAL')ok=sameSet(actual,expected);
   else {C.ensure(rule.operator==='EQUAL','UNKNOWN_ORACLE_OPERATOR');ok=C.equal(actual,expected);}
   if(!ok)add(profile,rule.path,expected,actual);
  }
  const nativeItems=get(item.raw,profile==='T3'?'packageAssessment.materialResults':'materialResults');const expected=expectation.materialResultsByArtifact[profile];const rows=[];
  if(Array.isArray(nativeItems))for(const result of nativeItems){const a=Object.entries(bindings.records).find(([,b])=>b.materialRef&&C.equal(b.materialRef,result.blobRef?.ownerVersionRef))?.[0];rows.push([a||'UNBOUND_BLOB',result.blobRef?.slotID,result.status]);}
  const expectedRows=Object.entries(expected).map(([a,status])=>[a,'document',status]);
  if(!Array.isArray(nativeItems)||!sameSet(rows,expectedRows))add(profile,'materialResultsByArtifact',expectedRows,Array.isArray(nativeItems)?rows:nativeItems);
 }
 return {expectedOutcomeMatched:!errors.length,errors};
}
module.exports={get,sameSet,evaluate};
