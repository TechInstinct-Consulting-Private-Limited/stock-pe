const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
function fixture(options={}) {
 const calls=[]; const payouts=[]; const notices=[];
 const entries=options.entries ?? [1,2,3].map(i=>({id:`e${i}`,user_id:`u${i}`,status:'ACTIVE',prediction_value:String(25000+i),joined_at:'2026-01-01T00:00:00Z'}));




const contest = {
    id: 'c1',
    public_id: 'contest',
    status: 'CLOSED',
    instrument_id: 'instrument-1',
    contest_type: 'ONE_HOUR',
    settlement_policy: 'YAHOO_TARGET_MINUTE_V1',
    prize_pool_atomic: '100000000',
    player_count: entries.length,

    lifecycle_mode: 'SCHEDULED',
    closes_at: '2026-12-18T04:30:00Z',
    target_reached: true,
    winner_policy: 'LEGACY_CLOSEST_V1',
    minimum_participants: null,
    max_prediction_error_bps: null,
    max_paid_winners: null,
    ...options.contest,
};


 const client={release(){calls.push(['release']);},async query(sql,args){calls.push([sql,args]);




    if (
    sql.includes('SELECT id, public_id, status') &&
    sql.includes('FOR UPDATE')
) {
    return {
        rowCount: options.missing ? 0 : 1,
        rows: options.missing ? [] : [contest],
    };
}

if (sql.includes('FROM market_settlement_observations')) {
    const snapshot = {
        value: '25000.0000',
        provider_key: 'yahoo-chart',
        observed_at: new Date(contest.closes_at),
        source_timestamp: new Date(contest.closes_at),
    };

    return {
        rowCount: options.noObservation ? 0 : 1,
        rows: options.noObservation ? [] : [snapshot],
    };
}



    if(sql.includes('SELECT id, status, prize_pool_atomic')) return {rowCount:options.missing?0:1,rows:options.missing?[]:[contest]}; if(sql.includes('FROM practice.contest_entries')) return {rows:entries,rowCount:entries.length}; if(sql.includes('UPDATE practice.contest_entries')) {payouts.push(args);return {rowCount:options.entryConflict?0:1};} if(sql.includes('UPDATE practice.contests')) return {rowCount:options.contestConflict?0:1}; if(sql.includes('INSERT INTO admin_audit_logs') && options.auditFail) throw Error('audit failure'); return {rowCount:1,rows:[]};}};
 const original=Module._load; const path=require.resolve('../src/services/admin-contest.service'); delete require.cache[path];
 Module._load=function(id,...args){

    if (id === '../config/database') {
    return {
        connect: async () => {
            calls.push(['connect']);
            return client;
        },

        query: async (sql, args) => {
            calls.push([sql, args]);

            if (
                sql.includes('SELECT contest.public_id') &&
                sql.includes('FROM practice.contests')
            ) {
                return {
                    rowCount: options.noCandidates ? 0 : 1,
                    rows: options.noCandidates
                        ? []
                        : [{ public_id: 'contest' }],
                };
            }

            throw new Error('Unexpected pool query');
        },
    };
}



    if(id==='./profile-notification.service') return {notifyContestLifecycle:async()=>[],createNotification:async(c,n)=>{notices.push(n);if(options.notifyFail)throw Error('notification failure');}}; if(id==='./practice/wallet.service') return {formatAtomicUsdt:v=>`${BigInt(v)/1000000n}.${String(BigInt(v)%1000000n).padStart(6,'0')}`,settlePracticeEntry:async(c,a)=>{calls.push(['wallet',a]);if(options.walletFail)throw Error('wallet failure');return {settlementPerformed:!options.replay};}}; if(['../utils/usdt-amount','./demo-usdt.service','./contest-bulk-schedule.service'].includes(id)) return {};return original.call(this,id,...args);};
 let service;try{service=require(path);}finally{Module._load=original;}

 return {
    calls,
    payouts,
    notices,

    runAuto: () =>
    service.autoSettleScheduledContests({
        practice: true,
    }),

    run: (closingValue = '25000.0000', overrides = {}) =>
        service.settleContest({
            adminUserId: 'admin',
            publicId: 'contest',
            closingValue,
            settlementNotes: 'Automatic market data unavailable.',
            settlementSource: 'NSE',
            sourceReference: 'Test market reference',
            marketValueVerified: true,
            practice: true,
            ...overrides,
        }),
};


}
test('settles exact rewards, ordered wallet calls, audit and lifecycle before commit',async()=>{const f=fixture();const r=await f.run();assert.equal(r.winnerCount,3);assert.equal(r.closingValue,'25000.0000');assert.deepEqual(f.payouts.map(a=>a.slice(0,3)),[['WON','53333333',1],['WON','26666667',2],['WON','20000000',3]]);assert.deepEqual(f.calls.filter(a=>a[0]==='wallet').map(a=>a[1].userId),['u1','u2','u3']);assert.equal(f.notices[0].metadata.rewardCredits,'53.333333');assert.ok(f.calls.some(a=>a[0].includes('INSERT INTO practice.contest_lifecycle_events')));assert.deepEqual(f.calls.slice(-2).map(a=>a[0]),['COMMIT','release']);});
test('empty contest settles without wallet calls',async()=>{const f=fixture({entries:[]});assert.equal((await f.run()).winnerCount,0);assert.equal(f.payouts.length,0);assert.ok(!f.calls.some(a=>a[0]==='wallet'));});
test('invalid closing value rejected before connection',async()=>{const f=fixture();await assert.rejects(f.run(1.2345));assert.equal(f.calls.length,0);});
for(const [name,options] of Object.entries({'missing contest':{missing:true},'already settled':{contest:{status:'SETTLED'}},'count mismatch':{contest:{player_count:4}},'nonactive entry':{entries:[{status:'WON'}]},'entry conflict':{entryConflict:true},'wallet failure':{walletFail:true},'wallet replay':{replay:true},'notification failure':{notifyFail:true},'contest conflict':{contestConflict:true},'audit failure':{auditFail:true}})) test(name+' rolls back',async()=>{const f=fixture(options);await assert.rejects(f.run());assert.deepEqual(f.calls.slice(-2).map(a=>a[0]),['ROLLBACK','release']);assert.ok(!f.calls.some(a=>a[0]==='COMMIT'));});


test('rejects missing settlement reason', async () => {
    const f = fixture();

    await assert.rejects(
        f.run(undefined, { settlementNotes: '' }),
        /reason/i
    );

    assert.equal(f.calls.length, 0);
});

test('rejects invalid market source', async () => {
    const f = fixture();

    await assert.rejects(
        f.run(undefined, { settlementSource: 'INVALID' }),
        /source/i
    );

    assert.equal(f.calls.length, 0);
});

test('rejects missing source reference', async () => {
    const f = fixture();

    await assert.rejects(
        f.run(undefined, { sourceReference: '' }),
        /reference/i
    );

    assert.equal(f.calls.length, 0);
});

test('rejects unconfirmed market value', async () => {
    const f = fixture();

    await assert.rejects(
        f.run(undefined, { marketValueVerified: false }),
        /verification/i
    );

    assert.equal(f.calls.length, 0);
});

test('rejects scheduled settlement before target time', async () => {
    const f = fixture({
        contest: { target_reached: false },
    });

    await assert.rejects(f.run(), /target time/i);

    assert.ok(
        !f.calls.some(call => call[0] === 'COMMIT')
    );

    assert.equal(f.payouts.length, 0);
});

test('rejects missing admin identity', async () => {
    const f = fixture();

    await assert.rejects(
        f.run(undefined, { adminUserId: null }),
        /authorization/i
    );

    assert.equal(f.calls.length, 0);
});



test('automatic settlement completes rewards and wallet calls', async () => {
    const f = fixture();

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 1);

    assert.equal(
        result.settlements[0].status,
        'SETTLED'
    );

    assert.equal(
        result.settlements[0].closingValue,
        '25000.0000'
    );

    assert.equal(f.payouts.length, 3);

    assert.equal(
        f.calls.filter(call => call[0] === 'wallet').length,
        3
    );

    assert.deepEqual(
        f.calls.slice(-2).map(call => call[0]),
        ['COMMIT', 'release']
    );
});

test('automatic settlement skips missing observations', async () => {
    const f = fixture({ noObservation: true });

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 0);
    assert.equal(f.payouts.length, 0);

    assert.ok(
        !f.calls.some(call => call[0] === 'wallet')
    );
});

test('automatic settlement skips old policy', async () => {
    const f = fixture({
        contest: { settlement_policy: null },
    });

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 0);
    assert.equal(f.payouts.length, 0);
});

test('automatic settlement skips already settled contest', async () => {
    const f = fixture({
        contest: { status: 'SETTLED' },
    });

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 0);
    assert.equal(f.payouts.length, 0);
});

test('automatic settlement skips when no candidates exist', async () => {
    const f = fixture({ noCandidates: true });

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 0);

    assert.ok(
        !f.calls.some(call => call[0] === 'connect')
    );
});

test('automatic settlement rolls back on wallet failure', async () => {
    const f = fixture({ walletFail: true });

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 0);

    assert.ok(
        f.calls.some(call => call[0] === 'ROLLBACK')
    );

    assert.ok(
        !f.calls.some(call => call[0] === 'COMMIT')
    );
});

test('automatic settlement rolls back on wallet replay', async () => {
    const f = fixture({ replay: true });

    const result = await f.runAuto();

    assert.equal(result.settlements.length, 0);

    assert.ok(
        f.calls.some(call => call[0] === 'ROLLBACK')
    );
});