"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const calls = [];
let responses;
const pool = { async query(sql, params = []) {
    calls.push({sql, params});
    assert.ok(responses.length, 'Unexpected query');
    const rows = responses.shift();
    return {rows, rowCount: rows.length};
}};
for (const [path, exports] of [['../src/config/database', pool], ['../src/services/profile-notification.service', {}]]) {
    const id = require.resolve(path);
    require.cache[id] = {id, filename:id, loaded:true, exports};
}
const {listContests, getContestDetails, getContestEntries} = require('../src/services/admin-contest.service');
const contest = {public_id:'nifty-test', entry_credits:'1', prize_pool_credits:'9223372036854775807', is_demo_usdt:true};
const entry = {id:'entry-id', mobile:'9876543210', entry_credits:'125001', reward_credits:'0', demo_usdt_reward:'0', is_demo_usdt:true};
const practice = {practice:true};
test.beforeEach(()=>{calls.length=0; responses=[];});
test.afterEach(()=>assert.equal(responses.length,0));
function noLegacy(){assert.ok(calls.every(c=>! /\bdemo_(dashboard_contests|contest_entries|usdt_contests|usdt_activity|contest_lifecycle_events)\b/.test(c.sql)));}
test('Practice listing preserves exact minimum and maximum amounts',async()=>{
    responses.push([contest]); const [row]=await listContests(practice);
    assert.equal(row.entry_credits,'0.000001'); assert.equal(row.prize_pool_credits,'9223372036854.775807'); assert.equal(row.is_demo_usdt,true);
    assert.match(calls[0].sql,/FROM practice\.contests/); assert.deepEqual(calls[0].params,[]); noLegacy();
});
test('Practice listing binds status filter',async()=>{
    responses.push([]); assert.deepEqual(await listContests({...practice,status:'soon'}),[]);
    assert.match(calls[0].sql,/WHERE contest.status = \$1/); assert.deepEqual(calls[0].params,['SOON']); noLegacy();
});
test('Invalid status rejected without querying',async()=>{await assert.rejects(listContests({...practice,status:'BAD'}),{statusCode:400}); assert.equal(calls.length,0);});
test('Practice entries format amounts and mask mobile',async()=>{
    responses.push([entry,{...entry,reward_credits:'100750000',demo_usdt_reward:'100750000'}]);
    const [a,b]=await getContestEntries('nifty-test',practice);
    assert.equal(a.mobile,'98******10'); assert.equal(a.entry_credits,'0.125001'); assert.equal(a.reward_credits,'0.000000'); assert.equal(a.demo_usdt_reward,'0.000000'); assert.equal(b.reward_credits,'100.750000'); assert.equal(b.demo_usdt_reward,'100.750000');
    assert.match(calls[0].sql,/FROM practice\.contest_entries/); assert.deepEqual(calls[0].params,['nifty-test']); noLegacy();
});
test('Practice details combine market, timeline and entries',async()=>{
    const event={previous_status:'SOON',next_status:'OPEN'};
    responses.push([{...contest,market_value:'25000.1234'}],[event],[entry]);
    const result=await getContestDetails('nifty-test',practice);
    assert.equal(result.contest.prize_pool_credits,'9223372036854.775807'); assert.equal(result.contest.market_value,'25000.1234'); assert.deepEqual(result.timeline,[event]); assert.equal(result.entries[0].mobile,'98******10');
    assert.match(calls[0].sql,/market_price_snapshots/); assert.match(calls[1].sql,/practice\.contest_lifecycle_events/); assert.match(calls[2].sql,/practice\.contest_entries/); assert.ok(calls.every(c=>c.params[0]==='nifty-test')); noLegacy();
});
test('Missing Practice contest stops detail queries',async()=>{responses.push([]); await assert.rejects(getContestDetails('missing',practice),{statusCode:404}); assert.equal(calls.length,1);});
test('Legacy listing retains numeric fields',async()=>{const row={entry_credits:5,prize_pool_credits:100}; responses.push([row]); assert.deepEqual(await listContests({}),[row]); assert.match(calls[0].sql,/FROM demo_dashboard_contests/);});
test('Legacy details and entries retain existing contract',async()=>{const row={entry_credits:5,prize_pool_credits:100}; const e={...entry,entry_credits:5,reward_credits:0,demo_usdt_reward:null}; responses.push([row],[],[e]); assert.deepEqual(await getContestDetails('nifty-test'),{contest:row,timeline:[],entries:[{...e,mobile:'98******10'}]}); assert.match(calls[1].sql,/demo_contest_lifecycle_events/); assert.match(calls[2].sql,/FROM demo_contest_entries/);});
