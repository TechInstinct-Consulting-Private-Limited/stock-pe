const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const path=require('node:path');
const domain=path.resolve(__dirname,'../src/services/demo-contest.service.js');
const web=path.resolve(__dirname,'../src/web/services/practice-participation.service.js');
function setup(opts={}) {
 const calls=[];
 const row={public_id:'nifty',status:'OPEN',player_capacity:2,players:0,actual_players:'0',entry_atomic:'2500001',...opts.contest};
 const client={async query(sql){calls.push(sql);},release(){calls.push('release');}};
 const db={connect:async()=>client,async query(sql,args){calls.push({sql,args});return {rowCount:opts.missing?0:1,rows:opts.rows||[row]};}};
 const format=a=>`${BigInt(a)/1000000n}.${String(BigInt(a)%1000000n).padStart(6,'0')}`;
 const wallet={formatAtomicUsdt:format,async ensurePracticeWallet(c,u){assert.equal(c,client);assert.equal(u,'u');calls.push('ensure');if(opts.fail)throw Error('wallet failure');return {available_atomic:opts.balance||'100000000',reserved_atomic:'0'};}};
 class WebError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
 const original=Module._load;
 Module._load=function(req,parent){if([domain,web].includes(parent?.filename)){
 if(req.endsWith('/config/database'))return db;
 if(req.endsWith('/practice/wallet.service'))return wallet;
 if(req.endsWith('/demo-usdt.service'))return {getDemoUsdtWallet:async()=>({available:'100.000000',reserved:'0.000000'})};
 if(req.endsWith('/profile-notification.service'))return {};
 if(req.endsWith('/utils/web-error'))return WebError;
 if(req.endsWith('/services/demo-contest.service'))return {joinDemoContest:async a=>{calls.push({join:a});}};
 }return original.apply(this,arguments);};
 let d,w;try{delete require.cache[domain];delete require.cache[web];d=require(domain);w=require(web);}finally{Module._load=original;}
 // The Web service resolves its database lazily; intercept only during each call.
 async function run(fn){const old=Module._load;Module._load=function(req,parent){if(parent?.filename===web&&req.endsWith('/config/database'))return db;return old.apply(this,arguments);};try{return await fn();}finally{Module._load=old;}}
 return {calls,d,w,run};
}
test('Practice history scopes user and cancelled filter, formats exact amounts',async()=>{const s=setup({rows:[{entry_credits:'9223372036854775807',reward_credits:'0'}]});const r=await s.d.getMyDemoContests({userId:'u',status:'cancelled',practice:true});assert.equal(r.entries[0].entry_credits,'9223372036854.775807');assert.equal(r.entries[0].demo_usdt_reward,'0.000000');assert.deepEqual(s.calls[0].args,['u','CANCELLED']);assert.match(s.calls[0].sql,/practice\.contest_entries/);});
test('Invalid history status rejected without query',async()=>{const s=setup();await assert.rejects(s.d.getMyDemoContests({userId:'u',status:'bad',practice:true}),{statusCode:400});assert.equal(s.calls.length,0);});
test('Legacy history retains legacy SQL',async()=>{const s=setup();await s.d.getMyDemoContests({userId:'u'});assert.match(s.calls[0].sql,/demo_contest_entries/);});
test('Dedicated wallet initializes within transaction',async()=>{const s=setup();const r=await s.run(()=>s.w.practiceWallet('u',{practice:true}));assert.equal(r.wallet.available,'100.000000');assert.deepEqual(s.calls,['BEGIN','ensure','COMMIT','release']);});
test('Wallet initialization failure rolls back',async()=>{const s=setup({fail:true});await assert.rejects(s.run(()=>s.w.practiceWallet('u',{practice:true})),/wallet failure/);assert.deepEqual(s.calls,['BEGIN','ensure','ROLLBACK','release']);});
for(const [name,opts,reason] of [['eligible',{},null],['already joined',{contest:{entry_id:'e',prediction_value:'123.4567'}},'ALREADY_JOINED'],['before opening',{contest:{not_started:true}},'CONTEST_NOT_OPEN'],['deadline',{contest:{deadline_passed:true}},'ENTRY_DEADLINE_PASSED'],['count mismatch',{contest:{actual_players:'1'}},'CONTEST_UNAVAILABLE'],['full',{contest:{players:2,actual_players:'2'}},'CONTEST_FULL'],['insufficient',{balance:'2500000'},'INSUFFICIENT_BALANCE']])test('Practice eligibility: '+name,async()=>{const s=setup(opts);const r=await s.run(()=>s.w.participation('u','nifty',{practice:true}));assert.equal(r.entryFee.amount,'2.500001');assert.equal(r.eligibility.reason,reason);assert.equal(r.eligibility.canJoin,reason===null);assert.deepEqual(s.calls[0].args,['nifty','u']);assert.match(s.calls[0].sql,/practice\.contests/);if(name==='already joined')assert.equal(r.participation.predictionValue,'123.4567');});
test('Missing contest does not initialize wallet',async()=>{const s=setup({missing:true});await assert.rejects(s.run(()=>s.w.participation('u','nifty',{practice:true})),{code:'CONTEST_NOT_FOUND'});assert.equal(s.calls.length,1);});
test('Web join delegates an exact prediction string and reads same Practice mode',async()=>{const s=setup();await s.run(()=>s.w.joinPracticeContest('u','nifty','123.4500',{practice:true}));assert.deepEqual(s.calls[0].join,{userId:'u',publicId:'nifty',predictionValue:'123.4500',requireDemoUsdt:true,practice:true});assert.match(s.calls[1].sql,/practice\.contests/);});
