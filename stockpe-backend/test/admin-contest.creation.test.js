"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const poolPath = require.resolve("../src/config/database");
const notificationPath = require.resolve("../src/services/profile-notification.service");
const servicePath = require.resolve("../src/services/admin-contest.service");
// Stub dependencies before loading the service. No database connection is made.
const calls = [];
let failure;
let missingInstrument;
const client = {
    async query(sql, params = []) {
        calls.push({ sql, params });
        if (sql.includes("SELECT id FROM market_instruments")) {
            return { rowCount: missingInstrument ? 0 : 1, rows: missingInstrument ? [] : [{ id: "instrument-id" }] };
        }
        if (sql.includes("INSERT INTO practice.contests") || sql.includes("INSERT INTO demo_dashboard_contests")) {
            if (failure === "duplicate") throw Object.assign(new Error("duplicate"), { code: "23505" });

            if (failure === "configuration-duplicate") {
    throw Object.assign(
        new Error("duplicate configuration"),
        {
            code: "23505",
            constraint: "uq_practice_contest_configuration"
        }
    );
}
            return { rowCount: 1, rows: [{ id: "contest-id", public_id: params[0], status: params[4] }] };
        }
        if (sql.includes("INSERT INTO admin_audit_logs") && failure === "audit") throw new Error("audit failed");
        return { rowCount: 1, rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); },
};
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { async connect() { calls.push({ sql: "CONNECT" }); return client; } } };
require.cache[notificationPath] = { id: notificationPath, filename: notificationPath, loaded: true, exports: {
    async notifyContestCreated(c, contest) { assert.equal(c, client); calls.push({ sql: "NOTIFY", params: contest }); if (failure === "notification") throw new Error("notification failed"); },
    async createNotification() {}, async notifyContestLifecycle() {},
} };
const { createContest } = require(servicePath);
function input(overrides = {}) {
    return { title: "NIFTY prediction", question: "Predict the close", publicId: "nifty-test", instrumentCode: "NIFTY50", currency: "DEMO_USDT", entryCredits: "0.125001", prizePoolCredits: "100.123456", playerCapacity: 100, opensAt: "2030-01-02T03:45:00Z", liveAt: "2030-01-02T09:00:00Z", closesAt: "2030-01-02T10:00:00Z", lifecycleMode: "SCHEDULED", ...overrides };
}
function run(overrides = {}, practice = true) { return createContest({ adminUserId: "admin-id", input: input(overrides), practice }); }
function has(sql) { return calls.some(c => c.sql.includes(sql)); }
test.beforeEach(() => { calls.length = 0; failure = null; missingInstrument = false; });
test("Practice creation stores exact atomic amounts and publishes scheduled contest", async () => {
    const result = await run();
    const insert = calls.find(c => c.sql.includes("INSERT INTO practice.contests"));
    assert.equal(insert.params[5], "125001");
    assert.equal(insert.params[6], "100123456");
    assert.equal(result.status, "SOON");
    assert.equal(has("demo_dashboard_contests"), false);
    assert.equal(has("demo_usdt_contests"), false);
    assert.equal(has("demo_credit"), false);
    assert.equal(calls.find(c => c.sql.includes("admin_audit_logs")).params[0], "admin-id");
    assert.deepEqual(calls.slice(-3).map(c => c.sql), ["NOTIFY", "COMMIT", "RELEASE"]);
});
test("manual DRAFT creation does not publish notification", async () => {
    assert.equal((await run({ lifecycleMode: "MANUAL" })).status, "DRAFT");
    assert.equal(has("NOTIFY"), false);
});
test("invalid Practice input is rejected before connecting", async () => {
    for (const overrides of [{ currency: "DEMO_CREDITS" }, { currency: "REAL" }, { entryCredits: 0.1 }, { entryCredits: "0.0000001" }, { prizePoolCredits: "9223372036854.775808" }, { playerCapacity: true }, { publicId: "-bad" }, { displayOrder: 2147483648 }]) {
        await assert.rejects(run(overrides), { statusCode: 400 });
    }
    assert.equal(calls.length, 0);
});
test("missing instrument rolls back", async () => {
    missingInstrument = true;
    await assert.rejects(run(), { statusCode: 400 });
    assert.equal(has("INSERT INTO practice.contests"), false);
    assert.deepEqual(calls.slice(-2).map(c => c.sql), ["ROLLBACK", "RELEASE"]);
});
test("duplicate contest rolls back and returns conflict", async () => {
    failure = "duplicate";
    await assert.rejects(run(), { statusCode: 409 });
    assert.deepEqual(calls.slice(-2).map(c => c.sql), ["ROLLBACK", "RELEASE"]);
    assert.equal(has("NOTIFY"), false);
});
for (const stage of ["audit", "notification"]) {
    test(`${stage} failure rolls back without commit`, async () => {
        failure = stage;
        await assert.rejects(run(), new RegExp(`${stage} failed`));
        assert.equal(has("COMMIT"), false);
        assert.deepEqual(calls.slice(-2).map(c => c.sql), ["ROLLBACK", "RELEASE"]);
    });
}
test("existing caller without Practice flag retains legacy storage", async () => {
    await createContest({ adminUserId: "admin-id", input: input({ entryCredits: 5, prizePoolCredits: 100 }) });
    assert.equal(has("INSERT INTO demo_dashboard_contests"), true);
    assert.equal(has("INSERT INTO demo_usdt_contests"), true);
    assert.equal(has("INSERT INTO practice.contests"), false);
    assert.equal(has("COMMIT"), true);
});

test("Practice duplicate configuration returns conflict and rolls back", async () => {
    failure = "configuration-duplicate";

    await assert.rejects(run(), {
        statusCode: 409,
        message: "A contest with the same configuration already exists."
    });

    assert.equal(has("COMMIT"), false);
    assert.equal(has("NOTIFY"), false);
    assert.equal(has("INSERT INTO admin_audit_logs"), false);

    assert.deepEqual(
        calls.slice(-2).map(c => c.sql),
        ["ROLLBACK", "RELEASE"]
    );
});
