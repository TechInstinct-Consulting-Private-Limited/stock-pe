"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/web/services/practice-participation.service.js"), "utf8");
const fields = ["winner_policy", "settlement_outcome", "eligible_player_count", "paid_winner_count",
    "distributed_prize_atomic", "unallocated_prize_atomic", "cancelled_at", "cancelled_reason"];
const formatAtomicUsdt = value => {
    const n = BigInt(value);
    return (n / 1000000n).toString() + "." + (n % 1000000n).toString().padStart(6, "0");
};

function fixture(overrides = {}) {
    const row = {
        id: 1, public_id: "practice-contest-1", status: "SETTLED",
        player_capacity: 100, players: 2, actual_players: 2, entry_atomic: "50000000",
        deadline_passed: true, live_at: "2026-12-26T09:15:00Z", closes_at: "2026-12-26T09:30:00Z",
        entry_id: "entry-1", entry_status: "WON", prediction_value: "25280.4000",
        reward_atomic: "500000000", prediction_error: "25.1500", winner_eligible: true, settlement_rank: 1,
        joined_at: "2026-12-26T09:00:00Z", settled_at: "2026-12-26T09:32:00Z",
        settlement_value: "25255.2500", settlement_source: "DHAN", contest_settled_at: "2026-12-26T09:32:00Z",
        winner_policy: "ACCURACY_HYBRID_V2", settlement_outcome: "WINNERS_FOUND",
        eligible_player_count: 2, paid_winner_count: 2, distributed_prize_atomic: "1000000000",
        unallocated_prize_atomic: "0", cancelled_at: null, cancelled_reason: null,
        ...overrides,
    };
    const calls = [];
    const db = {
        async query(sql, params) {
            calls.push({ sql, params });
            // Simulate the SELECT projection: the serializer cannot magically
            // receive a column absent from the actual SQL query.
            const projected = { ...row };
            for (const field of fields) {
                if (!sql.includes("contest." + field)) delete projected[field];
            }
            return { rowCount: 1, rows: [projected] };
        },
        async connect() {
            return { async query() {}, release() {} };
        },
    };
    const module = { exports: {} };
    const dependencies = {
        "../utils/web-error": Error,
        "../../services/demo-contest.service": {},
        "../../services/demo-usdt.service": {},
        "../../services/practice/wallet.service": {
            async ensurePracticeWallet() { return { available_atomic: "1590000000", reserved_atomic: "0" }; },
            formatAtomicUsdt,
        },
        "../../config/database": db,
    };
    vm.runInNewContext(source, {
        module, require(name) {
            if (!Object.hasOwn(dependencies, name)) throw new Error("Unexpected dependency: " + name);
            return dependencies[name];
        },
    }, { filename: "practice-participation.service.js" });
    return { service: module.exports, calls };
}

test("authenticated Practice participation projects stored settlement summary without recalculating reward or rank", async () => {
    const { service, calls } = fixture();
    const result = await service.participation("user-1", "practice-contest-1", { practice: true });
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /FROM practice\.contests contest/);
    assert.deepEqual(Array.from(calls[0].params), ["practice-contest-1", "user-1"]);
    for (const field of fields) assert.ok(calls[0].sql.includes("contest." + field), field);
    assert.equal(result.settlement.value, "25255.2500");
    assert.equal(result.settlement.source, "DHAN");
    assert.equal(result.settlement.winnerPolicy, "ACCURACY_HYBRID_V2");
    assert.equal(result.settlement.outcome, "WINNERS_FOUND");
    assert.equal(result.settlement.eligiblePlayerCount, 2);
    assert.equal(result.settlement.paidWinnerCount, 2);
    assert.equal(result.settlement.distributedPrize, "1000.000000");
    assert.equal(result.settlement.unallocatedPrize, "0.000000");
    assert.equal(result.participation.reward, "500.000000");
    assert.equal(result.participation.rank, 1);
});

test("zero, missing and cancellation settlement fields remain distinct", async () => {
    const { service } = fixture({
        status: "CANCELLED", settlement_value: null, settlement_outcome: null,
        eligible_player_count: 0, paid_winner_count: null, distributed_prize_atomic: "0",
        unallocated_prize_atomic: null, cancelled_at: "2026-12-26T09:30:00Z",
        cancelled_reason: "INSUFFICIENT_PARTICIPANTS",
    });
    const result = await service.participation("user-1", "practice-contest-1", { practice: true });
    assert.equal(result.settlement.value, null);
    assert.equal(result.settlement.eligiblePlayerCount, 0);
    assert.equal(result.settlement.paidWinnerCount, null);
    assert.equal(result.settlement.distributedPrize, "0.000000");
    assert.equal(result.settlement.unallocatedPrize, null);
    assert.equal(result.settlement.cancelledReason, "INSUFFICIENT_PARTICIPANTS");
    assert.equal(result.settlement.cancelledAt, "2026-12-26T09:30:00Z");
});
