'use strict';
const {sha}=require('../client/io');
function varint(v) {let n=BigInt(v),a=[];do {let b=Number(n&127n);n>>=7n;if(n)b|=128;a.push(b);}while(n);return Buffer.from(a);}
function b(n,data) {data=Buffer.from(data);return Buffer.concat([varint(n*8+2),varint(data.length),data]);}
const i=(n,v)=>Buffer.concat([varint(n*8),varint(v)]),join=(...a)=>Buffer.concat(a);
function envelope(txID,writes=[],ns='test-cc',channel='forensic-channel',type=3) {
  const kv=join(...writes.map(w=>b(3,join(b(1,w.key),i(2,w.deleted?1:0),b(3,w.value||Buffer.alloc(0))))));
  const rw=b(2,join(b(1,ns),b(2,kv)));
  const action=b(1,b(2,b(2,b(1,b(2,b(1,rw))))));
  const header=join(i(1,type),b(4,channel),b(5,txID));
  return b(1,join(b(1,b(1,header)),b(2,type===3?action:Buffer.alloc(0))));
}
function block(n,prev,envelopes,flags=Buffer.alloc(envelopes.length)) {
  const header=join(i(1,n),b(2,prev),b(3,Buffer.from(sha(join(...envelopes)),'hex')));
  return join(b(1,header),b(2,join(...envelopes.map(e=>b(1,e)))),b(3,join(b(1,''),b(1,''),b(1,flags))));
}

module.exports={varint,b,i,envelope,block};
