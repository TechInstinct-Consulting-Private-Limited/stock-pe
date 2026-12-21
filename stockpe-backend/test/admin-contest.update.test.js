"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const calls = [];
let state;
const client = {
    async query(sql, params = []) {
        calls.push({sql, params});
if (sql.includes("FOR UPDATE")) {
    return {
        rowCount: state.missing ? 0 : 1,
        rows: state.missing ? [] : [{
            id: "contest-id",
            status: state.status,
            player_count: state.count,
            lifecycle_mode: "SCHEDULED",
            contest_type: "CLOSING",
            live_at: "2030-01-02T09:00:00Z",

            winner_policy: "LEGACY_CLOSEST_V1",
            minimum_participants: null,
            max_prediction_error_bps: null,
            max_paid_winners: null,
            player_capacity: 100,
            prize_pool_atomic: "100123456",
            prize_distribution: null,

            ...state.contest
        }]
    };
}
        if (sql.includes("SELECT 1 FROM practice.contest_entries")) return {rowCount:state.entries, rows:state.entries ? [{}] : []};
        if (sql.includes("SELECT id FROM market_instruments")) return {rowCount:state.instrument ? 1 : 0, rows:state.instrument ? [{id:"instrument-id"}] : []};
        if (sql.includes("INSERT INTO admin_audit_logs") && state.auditFailure) throw new Error("audit failed");

        if (
            sql.includes("UPDATE practice.contests") &&
            state.configurationDuplicate
        ) {
            throw Object.assign(
                new Error("duplicate configuration"),
                {
                    code: "23505",
                    constraint: "uq_practice_contest_configuration"
                }
            );
        }

        return {rowCount:1, rows:[]};
    },
    release() {calls.push({sql:"RELEASE"});}
};
for (const [path, exports] of [["../src/config/database", {async connect(){return client;}}], ["../src/services/profile-notification.service", {}]]) {
    const id = require.resolve(path);
    require.cache[id] = {id, filename:id, loaded:true, exports};
}
const {updateContest} = require("../src/services/admin-contest.service");
function input(overrides = {}) {
    return { title: "NIFTY prediction", question: "Predict the close", publicId: "nifty-test", instrumentCode: "NIFTY50", currency: "DEMO_USDT", entryCredits: "0.125001", prizePoolCredits: "100.123456", playerCapacity: 100, opensAt: "2030-01-02T03:45:00Z", liveAt: "2030-01-02T09:00:00Z", closesAt: "2030-01-02T10:00:00Z", lifecycleMode: "SCHEDULED", ...overrides };
}

function run(overrides={}, practice=true) {return updateContest({adminUserId:"admin-id", publicId:"nifty-test", input:input(overrides), practice});}
function has(sql){return calls.some(c=>c.sql.includes(sql));}
function rolledBack(){assert.equal(has("COMMIT"),false);assert.deepEqual(calls.slice(-2).map(c=>c.sql),["ROLLBACK","RELEASE"]);}
test.beforeEach(()=>{calls.length=0;state={status:"SOON",count:0,entries:0,instrument:true};});
for(const status of ["DRAFT","SOON"]) test(`Practice ${status} update stores exact amounts and audits`,async()=>{
    state.status=status;
    assert.deepEqual(await run(),{publicId:"nifty-test",status});
    const update=calls.find(c=>c.sql.includes("UPDATE practice.contests"));
    assert.equal(update.params[3],"125001");assert.equal(update.params[4],"100123456");
    assert.equal(update.params[14],"contest-id");
    assert.equal(has("demo_dashboard_contests"),false);assert.equal(has("demo_usdt_contests"),false);
    assert.ok(calls.findIndex(c=>c.sql.includes("FOR UPDATE"))<calls.findIndex(c=>c.sql.includes("SELECT 1 FROM practice.contest_entries")));
    assert.equal(calls.find(c=>c.sql.includes("admin_audit_logs")).params[0],"admin-id");
    assert.deepEqual(calls.slice(-2).map(c=>c.sql),["COMMIT","RELEASE"]);
});
test("missing contest rolls back",async()=>{state.missing=true;await assert.rejects(run(),{statusCode:404});rolledBack();});
test("noneditable statuses are rejected",async()=>{for(const status of ["OPEN","LIVE","CLOSED","SETTLED","CANCELLED"]){calls.length=0;state.status=status;await assert.rejects(run(),{statusCode:409});assert.equal(has("UPDATE practice.contests"),false);rolledBack();}});
test("existing entry blocks update even when count is zero",async()=>{state.entries=1;await assert.rejects(run(),{statusCode:409});assert.equal(has("UPDATE practice.contests"),false);rolledBack();});
test("nonzero player count blocks update even without entries",async()=>{state.count=1;await assert.rejects(run(),{statusCode:409});assert.equal(has("UPDATE practice.contests"),false);rolledBack();});
test("invalid Practice input rolls back",async()=>{for(const overrides of [{currency:"REAL"},{entryCredits:"0.0000001"},{playerCapacity:true},{displayOrder:2147483648},{settlementSource:" "}]){calls.length=0;await assert.rejects(run(overrides),{statusCode:400});assert.equal(has("UPDATE practice.contests"),false);rolledBack();}});
test("missing active instrument rolls back",async()=>{state.instrument=false;await assert.rejects(run(),{statusCode:400});assert.equal(has("UPDATE practice.contests"),false);rolledBack();});
test("audit failure rolls back update",async()=>{state.auditFailure=true;await assert.rejects(run(),/audit failed/);assert.equal(has("UPDATE practice.contests"),true);rolledBack();});
test("legacy caller retains legacy update path",async()=>{await updateContest({adminUserId:"admin-id",publicId:"nifty-test",input:input({entryCredits:5,prizePoolCredits:100})});assert.equal(has("UPDATE demo_dashboard_contests"),true);assert.equal(has("practice.contest_entries"),false);assert.equal(has("UPDATE practice.contests"),false);assert.equal(has("COMMIT"),true);});


test("Practice update rejects duplicate contest configuration", async () => {
    state.configurationDuplicate = true;

    await assert.rejects(run(), {
        statusCode: 409,
        message: "Another contest with the same configuration already exists."
    });

    assert.equal(has("UPDATE practice.contests"), true);
    assert.equal(has("INSERT INTO admin_audit_logs"), false);

    rolledBack();
});

function hybridContest() {
    return {
        winner_policy: "ACCURACY_HYBRID_V2",
        minimum_participants: 2,
        max_prediction_error_bps: 10,
        max_paid_winners: 2,
        player_capacity: 100,
        prize_pool_atomic: "100123456",
        prize_distribution: [
            {
                label: "1st Place",
                startRank: 1,
                endRank: 1,
                percent: 60
            },
            {
                label: "2nd Place",
                startRank: 2,
                endRank: 2,
                percent: 40
            }
        ]
    };
}

test("Hybrid update preserves existing winner configuration", async () => {
    state.contest = hybridContest();

    await run();

    const update = calls.find(
        c => c.sql.includes("UPDATE practice.contests")
    );

    assert.deepEqual(
        update.params.slice(15),
        ["ACCURACY_HYBRID_V2", 2, 10, 2]
    );

    assert.equal(has("COMMIT"), true);
});

test("Hybrid DRAFT allows winner configuration changes", async () => {
    state.status = "DRAFT";
    state.contest = hybridContest();

    await run({
        minimumParticipants: 5,
        maxPredictionErrorBps: 20
    });

    const update = calls.find(
        c => c.sql.includes("UPDATE practice.contests")
    );

    assert.deepEqual(
        update.params.slice(15),
        ["ACCURACY_HYBRID_V2", 5, 20, 2]
    );

    assert.equal(has("COMMIT"), true);
});

test("Published hybrid contest rejects winner rule changes", async () => {
    state.contest = hybridContest();

    for (const overrides of [
        { minimumParticipants: 5 },
        { maxPredictionErrorBps: 20 },
        { prizePoolCredits: "200" },
        { playerCapacity: 200 },
        {
            prizeDistribution: [
                {
                    label: "1st Place",
                    startRank: 1,
                    endRank: 1,
                    percent: 70
                },
                {
                    label: "2nd Place",
                    startRank: 2,
                    endRank: 2,
                    percent: 30
                }
            ]
        }
    ]) {
        calls.length = 0;

        await assert.rejects(run(overrides), {
            statusCode: 409,
            message: "Published contest winner rules cannot be changed"
        });

        assert.equal(
            has("UPDATE practice.contests"),
            false
        );

        rolledBack();
    }
});
