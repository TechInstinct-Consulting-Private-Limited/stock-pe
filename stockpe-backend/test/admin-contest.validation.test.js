"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DB_HOST ||= "127.0.0.1";
process.env.DB_NAME ||= "stockpe_test";
process.env.DB_USER ||= "stockpe_test";

const {
    validateContestInput,
    validatePracticeUsdtContestAmounts,
} = require("../src/services/admin-contest.service");

function validLegacyInput(overrides = {}) {
    return {
        title: "NIFTY 50 Closing Prediction",
        question: "Predict the NIFTY 50 close.",
        publicId: "nifty-50-closing",
        instrumentCode: "nifty50",
        entryCredits: "50",
        prizePoolCredits: "1000",
        playerCapacity: "100",
        opensAt: "2026-12-14T09:15:00.000Z",
        closesAt: "2026-12-14T15:30:00.000Z",
        lifecycleMode: "MANUAL",
        contestType: "CLOSING",
        ...overrides,
    };
}

test("preserves legacy integer Admin contest validation and normalization", () => {
    const contest = validateContestInput(validLegacyInput());

    assert.equal(contest.publicId, "nifty-50-closing");
    assert.equal(contest.instrumentCode, "NIFTY50");
    assert.equal(contest.entryCredits, 50);
    assert.equal(contest.prizePoolCredits, 1000);
    assert.equal(contest.playerCapacity, 100);
    assert.equal(contest.contestType, "CLOSING");
    assert.equal(contest.prizeDistribution.reduce((total, tier) => total + tier.percent, 0), 100);
});

test("rejects unsafe legacy identifiers, capacity, scheduling, and prize inputs", () => {
    assert.throws(() => validateContestInput(validLegacyInput({ publicId: "bad id" })), /valid publicId/);
    assert.throws(() => validateContestInput(validLegacyInput({ playerCapacity: "1.5" })), /playerCapacity/);
    assert.throws(() => validateContestInput(validLegacyInput({ entryCredits: "2147483648" })), /entryCredits/);
    assert.throws(() => validateContestInput(validLegacyInput({ opensAt: "2026-12-14T16:00:00.000Z" })), /closesAt must be after/);
    assert.throws(() => validateContestInput(validLegacyInput({ lifecycleMode: "SCHEDULED", liveAt: "2026-12-14T08:00:00.000Z" })), /liveAt must be after/);
    assert.throws(() => validateContestInput(validLegacyInput({ prizeDistribution: [{ label: "Bad", startRank: 1, endRank: 1, percent: 99 }] })), /total 100%/);
});

test("validates exact Practice USDT amounts without changing legacy persistence", () => {
    assert.deepEqual(validatePracticeUsdtContestAmounts({
        entryAmount: "0.000001",
        prizePoolAmount: "9223372036854.775807",
    }), {
        entryAtomic: "1",
        prizePoolAtomic: "9223372036854775807",
    });

    for (const invalid of ["0", "1.0000001", "-1", "NaN", "9223372036854.775808"]) {
        assert.throws(
            () => validatePracticeUsdtContestAmounts({ entryAmount: invalid, prizePoolAmount: "1" }),
            /entryAmount/
        );
    }
});
