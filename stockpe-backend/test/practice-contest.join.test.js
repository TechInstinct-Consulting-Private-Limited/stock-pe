const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const servicePath = path.resolve(__dirname, '../src/services/demo-contest.service.js');
function setup(options = {}) {
    const calls = [];
    const row = { id:'c', title:'Nifty', entry_atomic:'2500001', status:'OPEN', player_capacity:2, player_count:0, ...options.contest };
    const client = { async query(sql, args) {
        calls.push({sql,args});
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return {};
        if (sql.includes('FROM practice.contests WHERE')) return {rowCount:options.missing?0:1,rows:[row]};
        if (sql.includes('SELECT 1 FROM practice.contest_entries')) return {rowCount:options.duplicate?1:0};
        if (sql.includes('COUNT(*)')) return {rows:[{count:options.count ?? row.player_count}]};
        if (sql.includes('INSERT INTO practice.contest_entries')) return {rowCount:options.conflict?0:1,rows:[{id:'e',status:'ACTIVE',prediction_value:args[3],joined_at:'now'}]};
        if (sql.includes('UPDATE practice.contests')) return {rowCount:options.expired?0:1};
        throw Error('Unexpected SQL: '+sql);
    }, release(){calls.push({sql:'release'});} };
    const original = Module._load;
    Module._load = function(request,parent,isMain) {
        if (parent?.filename === servicePath) {
            if (request === '../config/database') return {connect:async()=>client};
            if (request === './demo-usdt.service') return {};
            if (request === './profile-notification.service') return {createNotification:async(c)=>{assert.equal(c,client);calls.push({sql:'notify'});if(options.notifyFail) throw Error('notification failure');}};
            if (request === './practice/wallet.service') return {ensurePracticeWallet:async(c,u)=>{assert.equal(c,client);assert.equal(u,'u');calls.push({sql:'ensure'});},reservePracticeEntry:async(c,a)=>{assert.equal(c,client);assert.deepEqual(a,{userId:'u',contestId:'c',entryId:'e'});calls.push({sql:'reserve'});if(options.reserveFail) throw Error('Insufficient balance');},formatAtomicUsdt:a=>`${BigInt(a)/1000000n}.${String(BigInt(a)%1000000n).padStart(6,'0')}`};
        }
        return original.apply(this,arguments);
    };
    let service;
    try {delete require.cache[servicePath];service=require(servicePath);} finally {Module._load=original;}
    return {calls,join:(predictionValue='123.4567')=>service.joinDemoContest({userId:'u',publicId:'nifty',predictionValue,practice:true})};
}
test('Practice join stores exact fee and reserves before count and notification',async()=>{
    const {calls,join}=setup();const result=await join();
    assert.equal(result.entry.entryCredits,'2.500001');
    assert.deepEqual(calls.find(x=>x.sql.includes('INSERT INTO')).args,['c','u','2500001','123.4567']);
    assert.deepEqual(calls.map(x=>x.sql).filter(x=>['ensure','reserve','notify','COMMIT','release'].includes(x)),['ensure','reserve','notify','COMMIT','release']);
    assert.ok(calls[1].sql.includes('FOR UPDATE'));
    assert.ok(calls.findIndex(x=>x.sql==='reserve')<calls.findIndex(x=>x.sql.includes('UPDATE practice.contests')));
});
test('Invalid predictions rejected before transaction',async()=>{const {calls,join}=setup();for(const v of [null,'',0,-1,'1.00001','10000000000000000',true,Infinity]) await assert.rejects(join(v),{statusCode:400});assert.equal(calls.length,0);});
for(const [name,options,pattern] of [
 ['missing contest',{missing:true},/not found/],['closed contest',{contest:{status:'CLOSED'}},/not open/],['before opening',{contest:{not_started:true}},/not open/],['deadline passed',{contest:{entry_deadline_passed:true}},/deadline/],['duplicate entry',{duplicate:true},/already joined/],['count mismatch',{count:1},/inconsistent/],['full contest',{contest:{player_count:2}},/full/],['insert conflict',{conflict:true},/already joined/],['insufficient balance',{reserveFail:true},/Insufficient/],['deadline during reservation',{expired:true},/deadline/],['notification failure',{notifyFail:true},/notification failure/]
]) test('Practice join rolls back: '+name,async()=>{const {calls,join}=setup(options);await assert.rejects(join(),pattern);assert.deepEqual(calls.slice(-2).map(x=>x.sql),['ROLLBACK','release']);assert.ok(!calls.some(x=>x.sql==='COMMIT'));});
