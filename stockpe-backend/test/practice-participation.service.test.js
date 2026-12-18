"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const servicePath = path.resolve(
    __dirname,
    "../src/web/services/practice-participation.service.js"
);

function loadService() {
    const originalLoad = Module._load;

    Module._load = function load(request, parent, isMain) {
        if (parent?.filename === servicePath) {
            if (request === "../../services/demo-contest.service") {
                return {
                    getMyDemoContests: async () => ({
                        status: "ALL",
                        entries: [{
                            id: "entry-1",
                            public_id: "practice-nifty-50",
                            title: "NIFTY 50 Practice",
                            question: "Where will NIFTY close?",
                            status: "ACTIVE",
                            contest_status: "OPEN",
                            contest_type: "CLOSING",
                            instrument_code: "NIFTY50",
                            instrument_name: "NIFTY 50",
                            current_price: "25570.200000",
                            price_observed_at: "2026-12-17T06:00:00.000Z",
                            prediction_value: "25570.20",
                            // The Practice read service already returns canonical
                            // decimal values, rather than atomic values.
                            entry_credits: "10.000000",
                            reward_credits: "0.000000",
                            settlement_rank: null,
                            joined_at: "2026-12-17T06:00:00.000Z",
                            settled_at: null,
                            opens_at: "2026-12-17T05:00:00.000Z",
                            live_at: null,
                            closes_at: "2026-12-18T06:00:00.000Z",
                            settlement_value: null,
                            settlement_source: null,
                        }],
                    }),
                    joinDemoContest: async () => ({ entry: {} }),
                };
            }

            if (request === "../../services/demo-usdt.service") {
                return { getDemoUsdtWallet: async () => ({ available: "0.000000", reserved: "0.000000" }) };
            }

            if (request === "../../services/practice/wallet.service") {
                return {
                    ensurePracticeWallet: async () => ({ available_atomic: "0", reserved_atomic: "0" }),
                    formatAtomicUsdt: (value) => `${value}.000000`,
                    getPracticeWalletTransactions: async () => ({ transactions: [], pagination: {} }),
                };
            }
        }

        return originalLoad.apply(this, arguments);
    };

    try {
        delete require.cache[servicePath];
        return require(servicePath);
    } finally {
        Module._load = originalLoad;
        delete require.cache[servicePath];
    }
}

test("Practice history preserves canonical decimal amounts without re-parsing them as atomic values", async () => {
    const service = loadService();
    const result = await service.myPracticeContests("user-1", "ALL");

    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].entryFee, "10.000000");
    assert.equal(result.entries[0].reward, "0.000000");
    assert.equal(result.entries[0].currency, "DEMO_USDT");
});
