"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const poolPath = require.resolve('../src/config/database');
const notificationPath = require.resolve('../src/services/profile-notification.service');
const calls = [];
let failure, inserts, missing;
const client = {
  async query(sql, params = []) {
    calls.push({sql, params});
    if (sql.includes('SELECT id, display_name FROM market_instruments')) return {rowCount: missing ? 0 : 1, rows: missing ? [] : [{id:'instrument-id',display_name:'NIFTY 50'}]};
    if (/INSERT INTO (practice\.contests|demo_dashboard_contests)/.test(sql)) {
      inserts++;
      if (failure === 'duplicate' && inserts === 2) throw Object.assign(new Error('duplicate'), {code:'23505'});

      if (failure === "configuration-duplicate" && inserts === 2) {
    throw Object.assign(
        new Error("duplicate configuration"),
        {
            code: "23505",
            constraint: "uq_practice_contest_configuration"
        }
    );
}
      return {rowCount:1,rows:[{id:`contest-${inserts}`,public_id:params[0]}]};
    }
    if (sql.includes('admin_audit_logs') && failure === 'audit' && inserts === 2) throw new Error('audit failed');
    return {rowCount:1,rows:[]};
  },
  release(){calls.push({sql:'RELEASE'});}
};
require.cache[poolPath] = {id:poolPath,filename:poolPath,loaded:true,exports:{async connect(){calls.push({sql:'CONNECT'});return client;}}};
require.cache[notificationPath] = {id:notificationPath,filename:notificationPath,loaded:true,exports:{async notifyContestCreated(c,contest){assert.equal(c,client);calls.push({sql:'NOTIFY',params:contest});if(failure==='notification' && inserts===2)throw new Error('notification failed');},async createNotification(){},async notifyContestLifecycle(){}}};
const {createBulkScheduledContests} = require('../src/services/admin-contest.service');
const select = s => calls.filter(c=>c.sql.includes(s));
const input = overrides => ({instrumentCode:'NIFTY50',currency:'DEMO_USDT',entryCredits:'2.500001',prizePoolCredits:'100.750001',playerCapacity:100,startDate:'2099-01-02',tradingDays:3,excludedDates:['2099-01-05'],...overrides});
const run = (overrides={},practice=true)=>createBulkScheduledContests({adminUserId:'admin-id',input:input(overrides),practice});
test.beforeEach(()=>{calls.length=0;failure=null;inserts=0;missing=false;});
test('Practice batch stores exact amounts and preserves schedule, audit and notifications',async()=>{
 const result=await run(); const rows=select('INSERT INTO practice.contests');
 assert.equal(rows.length,3); assert.equal(result.created.length,3);
 for(const [i,row] of rows.entries()){
  assert.equal(row.params[4],'2500001');assert.equal(row.params[5],'100750001');assert.equal(row.params[6],100);assert.equal(row.params[13],i);
  assert.match(row.sql,/'SOON'/);assert.match(row.sql,/'SCHEDULED'/);
  assert.equal(row.params[0],result.created[i].publicId);
  assert.ok(row.params[7]<row.params[8] && row.params[8]<row.params[9]);
 }
 assert.equal(select('demo_dashboard_contests').length,0);assert.equal(select('demo_usdt_contests').length,0);assert.equal(select('demo_credit').length,0);
 assert.equal(select('admin_audit_logs').length,3);assert.equal(select('NOTIFY').length,3);assert.equal(select('BEGIN').length,1);assert.equal(select('COMMIT').length,1);
 assert.ok(result.skipped.some(x=>x.reason==='WEEKEND'));assert.ok(result.skipped.some(x=>x.reason==='EXCLUDED_DATE'));
});
test('Practice template preserves contest type',async()=>{await run({contestType:'CLOSING'});for(const row of select('INSERT INTO practice.contests'))assert.equal(row.params[10],'CLOSING');});
test('invalid Practice input rejected before connecting',async()=>{
 for(const overrides of [{currency:'REAL'},{entryCredits:0.1},{entryCredits:'0.0000001'},{prizePoolCredits:'9223372036854.775808'},{playerCapacity:true},{playerCapacity:2147483648},{excludedDates:'2099-01-05'},{tradingDays:32},{settlementSource:' '},{prizeDistribution:[]}])await assert.rejects(run(overrides),{statusCode:400});
 assert.equal(calls.length,0);
});
test('missing instrument rolls back',async()=>{missing=true;await assert.rejects(run(),{statusCode:400});assert.equal(inserts,0);assert.deepEqual(calls.slice(-2).map(c=>c.sql),['ROLLBACK','RELEASE']);});
for(const stage of ['duplicate','audit','notification'])test(`second contest ${stage} failure rolls back whole batch`,async()=>{failure=stage;await assert.rejects(run(),stage==='duplicate'?{statusCode:409}:new RegExp(`${stage} failed`));assert.equal(inserts,2);assert.equal(select('COMMIT').length,0);assert.deepEqual(calls.slice(-2).map(c=>c.sql),['ROLLBACK','RELEASE']);});
test('existing caller retains legacy storage',async()=>{await createBulkScheduledContests({adminUserId:'admin-id',input:input({entryCredits:5,prizePoolCredits:100})});assert.equal(select('INSERT INTO demo_dashboard_contests').length,3);assert.equal(select('INSERT INTO demo_usdt_contests').length,3);assert.equal(select('INSERT INTO practice.contests').length,0);assert.equal(select('COMMIT').length,1);});


test("Practice duplicate configuration rolls back the entire batch", async () => {
    failure = "configuration-duplicate";

    await assert.rejects(run(), {
        statusCode: 409,
        message: "A contest with the same configuration already exists for at least one selected date. No contests were created."
    });

    assert.equal(inserts, 2);
    assert.equal(select("COMMIT").length, 0);

    assert.deepEqual(
        calls.slice(-2).map(c => c.sql),
        ["ROLLBACK", "RELEASE"]
    );
});

test("Practice batches generate different public IDs for different fees and prize pools", async () => {
    const first = await run({
        entryCredits: "1.000000",
        prizePoolCredits: "100.000000"
    });

    const second = await run({
        entryCredits: "5.000000",
        prizePoolCredits: "500.000000"
    });

    const ids = [
        ...first.created.map(c => c.publicId),
        ...second.created.map(c => c.publicId)
    ];

    assert.equal(new Set(ids).size, ids.length);
});

test("Practice batches generate different public IDs for different player capacities", async () => {
    const first = await run({
        playerCapacity: 100
    });

    const second = await run({
        playerCapacity: 500
    });

    const ids = [
        ...first.created.map(c => c.publicId),
        ...second.created.map(c => c.publicId)
    ];

    assert.equal(new Set(ids).size, ids.length);
});


test("Practice bulk creation respects fixed calendar range", async () => {
    const result = await run({
        startDate: "2099-01-02",
        endDate: "2099-01-10",
        tradingDays: undefined,
        contestType: "CLOSING"
    });

    assert.ok(result.created.length > 0);

    assert.ok(
        result.created.every(
            contest =>
                contest.date >= "2099-01-02" &&
                contest.date <= "2099-01-10"
        )
    );

    assert.equal(
        select("INSERT INTO practice.contests").length,
        result.created.length
    );

    assert.equal(select("COMMIT").length, 1);
});

test("Practice bulk rejects conflicting calendar parameters", async () => {
    await assert.rejects(
        run({
            endDate: "2099-01-10",
            tradingDays: 3
        }),
        { statusCode: 400 }
    );

    assert.equal(calls.length, 0);
});

test("Practice bulk rolls back when lock passes during creation", async () => {
    const originalNow = Date.now;

    Date.now = () => inserts > 0
        ? Date.parse("2100-01-01T00:00:00Z")
        : originalNow();

    try {
        await assert.rejects(
            run({
                tradingDays: 1
            }),
            { statusCode: 409 }
        );

        assert.equal(inserts, 1);
        assert.equal(select("COMMIT").length, 0);

        assert.deepEqual(
            calls.slice(-2).map(c => c.sql),
            ["ROLLBACK", "RELEASE"]
        );
    } finally {
        Date.now = originalNow;
    }
});
