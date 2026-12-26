"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { listPracticeContestBoard, presentBoard, maskedName, atomicAmount, BOARD_SQL } = require("../src/services/practice/contest-board.service");
const row = overrides => ({
    public_id: "practice-contest-1", contest_status: "SETTLED", ranking_mode: "FINAL",
    reference_value: "25280.4000", declared_at: "2026-12-24T10:30:00Z",
    entry_id: "entry-1", entry_status: "WON", prediction_value: "25290.0000",
    board_rank: "2", board_count: "3", prediction_error: "9.6000", winner_eligible: true,
    reward_atomic: "333333333", accuracy: "99.96", is_current_user: false,
    full_name: "Abhishek Chandane", user_id: "secret-user", mobile: "9999999999", ...overrides,
});
test("only partial names are emitted, never phone numbers, raw IDs, or raw KYC names", () => {
    const board = presentBoard([row()]);
    assert.equal(board.entries[0].name, "A••• C•••");
    assert.equal(maskedName(""), "Player");
    assert.equal(maskedName("1234"), "Player");
    assert.equal(maskedName("आभा पाटील"), "आ••• प•••");
    for (const secret of ["Abhishek", "Chandane", "secret-user", "9999999999", "user_id", "full_name"]) {
        assert.equal(JSON.stringify(board).includes(secret), false);
    }
});
test("final ranks, exact reward and eligibility reflect stored settlement", () => {
    const board = presentBoard([row(), row({entry_id: "entry-2", entry_status: "LOST", board_rank: null, winner_eligible: false, reward_atomic: "0", is_current_user: true})]);
    assert.equal(board.rankingMode, "FINAL");
    assert.equal(board.entries[0].rank, 2);
    assert.equal(board.entries[0].reward, "333.333333");
    assert.equal(board.entries[1].rank, null);
    assert.equal(board.entries[1].reward, "0.000000");
    assert.equal(board.entries[1].isCurrentUser, true);
    assert.equal(board.entries[1].winnerEligible, false);
    assert.equal(board.referenceObservedAt, null);
    assert.equal(atomicAmount("9223372036854775807"), "9223372036854.775807");
});
test("pre-lock, closed, cancelled and invalid lifecycle states publish no entry or reference", () => {
    for (const contest_status of ["SOON", "OPEN", "CLOSED", "CANCELLED", "DRAFT"]) {
        const board = presentBoard([row({contest_status})]);
        assert.deepEqual(board.entries, []);
        assert.equal(board.referenceValue, null);
        assert.equal(board.totalEntries, null);
        assert.equal(board.rankingMode, "HIDDEN");
    }
    assert.deepEqual(presentBoard([row({contest_status: "LIVE", ranking_mode: "HIDDEN"})]).entries, []);
});
test("provisional board publishes only active participants, no rewards, preserves tied rank", () => {
    const active = {contest_status:"LIVE", ranking_mode:"PROVISIONAL", entry_status:"ACTIVE", board_rank:"1", reference_observed_at:"2026-12-24T10:10:00Z", reference_provider:"dhan"};
    const board = presentBoard([row(active), row({...active, entry_id:"entry-2"}), row({...active, entry_id:"entry-3", entry_status:"CANCELLED"})]);
    assert.equal(board.entries.length, 2);
    assert.deepEqual(board.entries.map(entry => entry.rank), [1,1]);
    assert.equal(board.entries[0].reward, null);
    assert.equal(board.entries[0].winnerEligible, null);
    assert.equal(board.entries[0].predictionError, null);
});
test("no recent quote means no provisional rank or accuracy", () => {
    const board = presentBoard([row({contest_status:"LIVE",ranking_mode:"PROVISIONAL",entry_status:"ACTIVE",reference_value:null})]);
    assert.equal(board.entries[0].rank, null);
    assert.equal(board.entries[0].accuracy, null);
    assert.equal(board.entries[0].predictionValue, "25290.0000");
});
test("one bound read-only query is scoped to Practice and enforces lock, observation window, exact numeric ranks", async () => {
    const calls = [];
    const result = await listPracticeContestBoard("practice-contest-1", "viewer-id", async (...args) => { calls.push(args); return {rows:[row()]}; });
    assert.equal(result.publicId, "practice-contest-1");
    assert.deepEqual(calls, [[BOARD_SQL, ["practice-contest-1", "viewer-id"]]]);
    assert.match(BOARD_SQL, /FROM practice\.contests/);
    assert.match(BOARD_SQL, /JOIN practice\.contest_entries/);
    assert.match(BOARD_SQL, /c\.live_at <= NOW\(\) AND NOW\(\) < c\.closes_at/);
    assert.match(BOARD_SQL, /s\.observed_at >= c\.live_at/);
    assert.match(BOARD_SQL, /INTERVAL '20 minutes'/);
    assert.match(BOARD_SQL, /THEN e\.settlement_rank/);
    assert.match(BOARD_SQL, /RANK\(\) OVER \(ORDER BY ABS\(e\.prediction_value - r\.reference_value\)\)/);
    assert.match(BOARD_SQL, /o\.board_position <= 100 OR o\.user_id = \$2/);
    assert.doesNotMatch(BOARD_SQL, /demo_contest_entries|INSERT INTO|UPDATE practice|DELETE FROM/i);
    await assert.rejects(listPracticeContestBoard("../wrong", "viewer-id", async () => assert.fail()), /Invalid contest/);
    await assert.rejects(listPracticeContestBoard("practice-contest-1", "", async () => assert.fail()), /Authentication required/);
    assert.equal(await listPracticeContestBoard("unknown-contest", "viewer-id", async () => ({rows:[]})), null);
});
