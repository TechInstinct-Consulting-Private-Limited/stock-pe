"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    ensurePracticeWallet,
    formatAtomicUsdt,
    getPracticeWalletBalance,
    getPracticeWalletTransactions,
    getPracticeWelcomeAtomic,
    normalizeTransactionPagination,
    practiceEntryReservationIdempotencyKey,
    practiceWelcomeIdempotencyKey,
    reconcilePracticeWallet,
    reservePracticeEntry,
    refundPracticeEntry,
    settlePracticeEntry,
} = require("../src/services/practice/wallet.service");

function withStartingBalance(value, work) {
    const previous = process.env.DEMO_USDT_STARTING_BALANCE;
    process.env.DEMO_USDT_STARTING_BALANCE = value;
    try {
        return work();
    } finally {
        if (previous === undefined) delete process.env.DEMO_USDT_STARTING_BALANCE;
        else process.env.DEMO_USDT_STARTING_BALANCE = previous;
    }
}

function createWalletClient({ existing = null, failOnWelcome = false } = {}) {
    let created = Boolean(existing);
    let available = existing?.available_atomic ?? "0";
    let reserved = existing?.reserved_atomic ?? "0";
    const calls = [];

    return {
        calls,
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes("INSERT INTO practice.wallets")) {
                if (created) return { rowCount: 0, rows: [] };
                created = true;
                return { rowCount: 1, rows: [{ user_id: params[0] }] };
            }
            if (sql.includes("INSERT INTO practice.wallet_transactions")) {
                if (failOnWelcome) throw new Error("welcome transaction insert failed");
                return { rowCount: 1, rows: [{ id: "welcome-transaction" }] };
            }
            if (sql.includes("UPDATE practice.wallets")) {
                available = params[1];
                return { rowCount: 1, rows: [{ available_atomic: available, reserved_atomic: reserved }] };
            }
            if (sql.includes("SELECT available_atomic::text")) {
                return { rowCount: created ? 1 : 0, rows: created ? [{ available_atomic: available, reserved_atomic: reserved }] : [] };
            }
            throw new Error("Unexpected query");
        },
    };
}

function createReservationClient({
    entry = {
        id: "entry-1",
        contest_id: "contest-1",
        user_id: "user-1",
        status: "ACTIVE",
        entry_atomic: "5000000",
        settled_at: null,
    },
    wallet = { available_atomic: "100000000", reserved_atomic: "0" },
    transactions = [],
    failOnInsert = false,
} = {}) {
    const calls = [];
    return {
        calls,
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes("FROM practice.contest_entries")) {
                return entry ? { rowCount: 1, rows: [entry] } : { rowCount: 0, rows: [] };
            }
            if (sql.includes("FROM practice.wallets")) {
                return wallet ? { rowCount: 1, rows: [wallet] } : { rowCount: 0, rows: [] };
            }
            if (sql.includes("FROM practice.wallet_transactions")) {
                return { rowCount: transactions.length, rows: transactions };
            }
            if (sql.includes("UPDATE practice.wallets")) {
                const amount = BigInt(params[1]);
                return {
                    rowCount: 1,
                    rows: [{
                        available_atomic: (BigInt(wallet.available_atomic) - amount).toString(),
                        reserved_atomic: (BigInt(wallet.reserved_atomic) + amount).toString(),
                    }],
                };
            }
            if (sql.includes("INSERT INTO practice.wallet_transactions")) {
                if (failOnInsert) throw new Error("reservation transaction insert failed");
                return { rowCount: 1, rows: [{ id: "reservation-transaction" }] };
            }
            throw new Error("Unexpected query");
        },
    };
}

function reservationTransaction({
    entryId = "entry-1",
    userId = "user-1",
    contestId = "contest-1",
    amountAtomic = "5000000",
} = {}) {
    return {
        id: "reservation-transaction",
        user_id: userId,
        contest_id: contestId,
        entry_id: entryId,
        transaction_type: "ENTRY_RESERVED",
        amount_atomic: amountAtomic,
        available_delta_atomic: (-BigInt(amountAtomic)).toString(),
        reserved_delta_atomic: amountAtomic,
        idempotency_key: `practice-entry-reserved:${entryId}`,
    };
}

function settlementTransaction({ entryId = "entry-1", userId = "user-1", contestId = "contest-1", amountAtomic = "5000000" } = {}) {
    return {
        id: "settlement-transaction",
        user_id: userId,
        contest_id: contestId,
        entry_id: entryId,
        transaction_type: "ENTRY_SETTLED",
        amount_atomic: amountAtomic,
        available_delta_atomic: "0",
        reserved_delta_atomic: (-BigInt(amountAtomic)).toString(),
        idempotency_key: `practice-entry-settled:${entryId}`,
    };
}

function rewardTransaction({ entryId = "entry-1", userId = "user-1", contestId = "contest-1", amountAtomic = "3000000" } = {}) {
    return {
        id: "reward-transaction",
        user_id: userId,
        contest_id: contestId,
        entry_id: entryId,
        transaction_type: "REWARD_CREDITED",
        amount_atomic: amountAtomic,
        available_delta_atomic: amountAtomic,
        reserved_delta_atomic: "0",
        idempotency_key: `practice-entry-reward:${entryId}`,
    };
}

function refundTransaction({ entryId = "entry-1", userId = "user-1", contestId = "contest-1", amountAtomic = "5000000" } = {}) {
    return {
        id: "refund-transaction",
        user_id: userId,
        contest_id: contestId,
        entry_id: entryId,
        transaction_type: "ENTRY_REFUNDED",
        amount_atomic: amountAtomic,
        available_delta_atomic: amountAtomic,
        reserved_delta_atomic: (-BigInt(amountAtomic)).toString(),
        idempotency_key: `practice-entry-refunded:${entryId}`,
    };
}

function createSettlementClient({
    entry = {
        id: "entry-1",
        contest_id: "contest-1",
        user_id: "user-1",
        status: "WON",
        entry_atomic: "5000000",
        reward_atomic: "3000000",
        settled_at: "2026-12-14T12:00:00.000Z",
    },
    wallet = { available_atomic: "95000000", reserved_atomic: "5000000" },
    transactions = [reservationTransaction()],
    failOnSettlementInsert = false,
    failOnRewardInsert = false,
} = {}) {
    const calls = [];
    return {
        calls,
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes("FROM practice.contest_entries")) {
                return entry ? { rowCount: 1, rows: [entry] } : { rowCount: 0, rows: [] };
            }
            if (sql.includes("FROM practice.wallets")) {
                return wallet ? { rowCount: 1, rows: [wallet] } : { rowCount: 0, rows: [] };
            }
            if (sql.includes("FROM practice.wallet_transactions")) {
                return { rowCount: transactions.length, rows: transactions };
            }
            if (sql.includes("UPDATE practice.wallets")) {
                return {
                    rowCount: 1,
                    rows: [{
                        available_atomic: (BigInt(wallet.available_atomic) + BigInt(params[2])).toString(),
                        reserved_atomic: (BigInt(wallet.reserved_atomic) - BigInt(params[1])).toString(),
                    }],
                };
            }
            if (sql.includes("'ENTRY_SETTLED'")) {
                if (failOnSettlementInsert) throw new Error("settlement transaction insert failed");
                return { rowCount: 1, rows: [{ id: "settlement-transaction" }] };
            }
            if (sql.includes("'REWARD_CREDITED'")) {
                if (failOnRewardInsert) throw new Error("reward transaction insert failed");
                return { rowCount: 1, rows: [{ id: "reward-transaction" }] };
            }
            throw new Error("Unexpected query");
        },
    };
}

function createRefundClient({
    entry = {
        id: "entry-1",
        contest_id: "contest-1",
        user_id: "user-1",
        status: "CANCELLED",
        entry_atomic: "5000000",
        reward_atomic: "0",
        settled_at: "2026-12-14T12:00:00.000Z",
    },
    wallet = { available_atomic: "95000000", reserved_atomic: "5000000" },
    transactions = [reservationTransaction()],
    failOnRefundInsert = false,
} = {}) {
    const calls = [];
    return {
        calls,
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes("FROM practice.contest_entries")) {
                return entry ? { rowCount: 1, rows: [entry] } : { rowCount: 0, rows: [] };
            }
            if (sql.includes("FROM practice.wallets")) {
                return wallet ? { rowCount: 1, rows: [wallet] } : { rowCount: 0, rows: [] };
            }
            if (sql.includes("FROM practice.wallet_transactions")) {
                return { rowCount: transactions.length, rows: transactions };
            }
            if (sql.includes("UPDATE practice.wallets")) {
                const amount = BigInt(params[1]);
                return {
                    rowCount: 1,
                    rows: [{
                        available_atomic: (BigInt(wallet.available_atomic) + amount).toString(),
                        reserved_atomic: (BigInt(wallet.reserved_atomic) - amount).toString(),
                    }],
                };
            }
            if (sql.includes("'ENTRY_REFUNDED'")) {
                if (failOnRefundInsert) throw new Error("refund transaction insert failed");
                return { rowCount: 1, rows: [{ id: "refund-transaction" }] };
            }
            throw new Error("Unexpected query");
        },
    };
}

test("initializes a Practice wallet and funds exactly one welcome transaction", async () => {
    const client = createWalletClient();

    const wallet = await withStartingBalance("100", () => ensurePracticeWallet(client, "user-1"));

    assert.deepEqual(wallet, { available_atomic: "100000000", reserved_atomic: "0" });
    const welcome = client.calls.find((call) => call.sql.includes("INSERT INTO practice.wallet_transactions"));
    assert.deepEqual(welcome.params, ["user-1", "100000000", "practice-wallet-welcome:user-1"]);
});

test("returns an existing Practice wallet without additional welcome funding", async () => {
    const client = createWalletClient({ existing: { available_atomic: "7500000", reserved_atomic: "2500000" } });

    const wallet = await ensurePracticeWallet(client, "user-2");

    assert.deepEqual(wallet, { available_atomic: "7500000", reserved_atomic: "2500000" });
    assert.equal(client.calls.filter((call) => call.sql.includes("practice.wallet_transactions")).length, 0);
});

test("prevents duplicate welcome funding when a subsequent request observes the wallet", async () => {
    const client = createWalletClient();

    await ensurePracticeWallet(client, "user-3");
    await ensurePracticeWallet(client, "user-3");

    assert.equal(client.calls.filter((call) => call.sql.includes("INSERT INTO practice.wallet_transactions")).length, 1);
    assert.equal(practiceWelcomeIdempotencyKey("user-3"), "practice-wallet-welcome:user-3");
});

test("rejects invalid and out-of-range Practice welcome configuration", () => {
    assert.throws(() => withStartingBalance("0", getPracticeWelcomeAtomic), /greater than zero/);
    assert.throws(() => withStartingBalance("1.0000001", getPracticeWelcomeAtomic), /up to 6 decimal places/);
    assert.throws(() => withStartingBalance("9223372036854.775808", getPracticeWelcomeAtomic), /supported limit/);
});

test("accepts the PostgreSQL BIGINT atomic boundary exactly", () => {
    const atomic = withStartingBalance("9223372036854.775807", getPracticeWelcomeAtomic);
    assert.equal(atomic, "9223372036854775807");
});

test("propagates welcome transaction failures for the caller transaction to roll back", async () => {
    const client = createWalletClient({ failOnWelcome: true });

    await assert.rejects(
        () => ensurePracticeWallet(client, "user-4"),
        /welcome transaction insert failed/
    );
    assert.equal(client.calls.filter((call) => call.sql.includes("UPDATE practice.wallets")).length, 0);
});

test("formats exact six-decimal balances and signed deltas without precision loss", () => {
    assert.equal(formatAtomicUsdt("100000001"), "100.000001");
    assert.equal(formatAtomicUsdt("-1"), "-0.000001");
    assert.equal(formatAtomicUsdt("9223372036854775807"), "9223372036854.775807");
});

test("returns a formatted Practice wallet balance without initializing a missing wallet", async () => {
    const calls = [];
    const client = {
        async query(sql, params) {
            calls.push({ sql, params });
            return { rowCount: 1, rows: [{ available_atomic: "9223372036854775806", reserved_atomic: "1" }] };
        },
    };

    const balance = await getPracticeWalletBalance(client, "user-balance");

    assert.deepEqual(balance, {
        currency: "DEMO_USDT",
        available: "9223372036854.775806",
        reserved: "0.000001",
        total: "9223372036854.775807",
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, ["user-balance"]);
    assert.match(calls[0].sql, /FROM practice\.wallets/);
});

test("returns null for a missing Practice wallet", async () => {
    const client = { async query() { return { rowCount: 0, rows: [] }; } };

    assert.equal(await getPracticeWalletBalance(client, "missing-user"), null);
});

test("returns mapped transaction history with scoped snapshot pagination", async () => {
    const calls = [];
    const client = {
        async query(sql, params) {
            calls.push({ sql, params });
            return {
                rowCount: 2,
                rows: [
                    {
                        id: "transaction-2",
                        transaction_type: "ENTRY_RESERVED",
                        amount_atomic: "5000000",
                        available_delta_atomic: "-5000000",
                        reserved_delta_atomic: "5000000",
                        entry_id: "entry-1",
                        created_at: "2026-12-14T10:00:00.000Z",
                        contest_public_id: "nifty-practice",
                        contest_title: "NIFTY Practice",
                        total_count: "3",
                    },
                    {
                        id: "transaction-1",
                        transaction_type: "WELCOME",
                        amount_atomic: "100000000",
                        available_delta_atomic: "100000000",
                        reserved_delta_atomic: "0",
                        entry_id: null,
                        created_at: "2026-12-14T09:00:00.000Z",
                        contest_public_id: null,
                        contest_title: null,
                        total_count: "3",
                    },
                ],
            };
        },
    };

    const history = await getPracticeWalletTransactions(client, "user-history", { page: "1", pageSize: "2" });

    assert.deepEqual(history, {
        transactions: [
            {
                id: "transaction-2",
                type: "ENTRY_RESERVED",
                amount: "5.000000",
                availableDelta: "-5.000000",
                reservedDelta: "5.000000",
                contest: { publicId: "nifty-practice", title: "NIFTY Practice" },
                entryId: "entry-1",
                createdAt: "2026-12-14T10:00:00.000Z",
            },
            {
                id: "transaction-1",
                type: "WELCOME",
                amount: "100.000000",
                availableDelta: "100.000000",
                reservedDelta: "0.000000",
                contest: null,
                entryId: null,
                createdAt: "2026-12-14T09:00:00.000Z",
            },
        ],
        pagination: { page: 1, pageSize: 2, total: 3, totalPages: 2 },
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, ["user-history", 2, 0]);
    assert.match(calls[0].sql, /WHERE wallet_transaction\.user_id = \$1/);
    assert.match(calls[0].sql, /WITH scoped_transactions AS MATERIALIZED/);
    assert.match(calls[0].sql, /LEFT JOIN paged_transactions ON TRUE/);
    assert.doesNotMatch(calls[0].sql, /idempotency_key/);
});

test("returns empty transaction history with zero pagination metadata", async () => {
    const client = {
        async query() {
            return { rowCount: 1, rows: [{ id: null, total_count: "0" }] };
        },
    };

    assert.deepEqual(await getPracticeWalletTransactions(client, "empty-user"), {
        transactions: [],
        pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    });
});

test("retains total metadata for an out-of-range transaction history page", async () => {
    const calls = [];
    const client = {
        async query(sql, params) {
            calls.push({ sql, params });
            return { rowCount: 1, rows: [{ id: null, total_count: "3" }] };
        },
    };

    assert.deepEqual(await getPracticeWalletTransactions(client, "user-out-of-range", { page: 9, pageSize: 2 }), {
        transactions: [],
        pagination: { page: 9, pageSize: 2, total: 3, totalPages: 2 },
    });
    assert.deepEqual(calls[0].params, ["user-out-of-range", 2, 16]);
});

test("returns a partially filled final transaction history page", async () => {
    const client = {
        async query() {
            return {
                rowCount: 1,
                rows: [{
                    id: "transaction-final",
                    transaction_type: "REWARD_CREDITED",
                    amount_atomic: "1",
                    available_delta_atomic: "1",
                    reserved_delta_atomic: "0",
                    entry_id: "entry-final",
                    created_at: "2026-12-14T08:00:00.000Z",
                    contest_public_id: "sensex-practice",
                    contest_title: "SENSEX Practice",
                    total_count: "3",
                }],
            };
        },
    };

    const history = await getPracticeWalletTransactions(client, "user-final-page", { page: 2, pageSize: 2 });

    assert.equal(history.transactions.length, 1);
    assert.equal(history.transactions[0].id, "transaction-final");
    assert.deepEqual(history.pagination, { page: 2, pageSize: 2, total: 3, totalPages: 2 });
});

test("validates transaction history pagination boundaries", () => {
    assert.deepEqual(normalizeTransactionPagination(), { page: 1, pageSize: 20, offset: 0 });
    assert.deepEqual(normalizeTransactionPagination({ page: 10000, pageSize: 100 }), { page: 10000, pageSize: 100, offset: 999900 });
    for (const options of [{ page: 0 }, { page: "1.5" }, { page: 10001 }, { pageSize: 0 }, { pageSize: 101 }, { pageSize: "abc" }]) {
        assert.throws(() => normalizeTransactionPagination(options));
    }
});

test("propagates read failures without returning another user's data", async () => {
    const client = { async query() { throw new Error("database unavailable"); } };

    await assert.rejects(() => getPracticeWalletBalance(client, "isolated-user"), /database unavailable/);
    await assert.rejects(() => getPracticeWalletTransactions(client, "isolated-user"), /database unavailable/);
});

test("reserves the exact stored Practice entry amount and records matching deltas", async () => {
    const client = createReservationClient();

    const result = await reservePracticeEntry(client, {
        userId: "user-1",
        contestId: "contest-1",
        entryId: "entry-1",
    });

    assert.deepEqual(result, {
        availableAtomic: "95000000",
        reservedAtomic: "5000000",
        reservationPerformed: true,
    });
    const update = client.calls.find((call) => call.sql.includes("UPDATE practice.wallets"));
    const transaction = client.calls.find((call) => call.sql.includes("INSERT INTO practice.wallet_transactions"));
    assert.deepEqual(update.params, ["user-1", "5000000", "9223372036854775807"]);
    assert.deepEqual(transaction.params, ["user-1", "contest-1", "entry-1", "5000000", "practice-entry-reserved:entry-1"]);
    assert.match(transaction.sql, /-\$4::BIGINT/);
    assert.equal(practiceEntryReservationIdempotencyKey("entry-1"), "practice-entry-reserved:entry-1");
});

test("rejects insufficient available Practice wallet balance", async () => {
    const client = createReservationClient({ wallet: { available_atomic: "4999999", reserved_atomic: "0" } });

    await assert.rejects(
        () => reservePracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        (error) => error.isOperational && error.statusCode === 409 && /Insufficient Practice wallet balance/.test(error.message)
    );
    assert.equal(client.calls.some((call) => call.sql.includes("UPDATE practice.wallets")), false);
});

test("rejects missing Practice wallet and missing Practice entry", async () => {
    const missingWallet = createReservationClient({ wallet: null });
    await assert.rejects(
        () => reservePracticeEntry(missingWallet, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /Practice wallet is not initialized/
    );

    const missingEntry = createReservationClient({ entry: null });
    await assert.rejects(
        () => reservePracticeEntry(missingEntry, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /Practice contest entry was not found/
    );
});

test("rejects mismatched ownership, contest association, and finalized entries", async () => {
    const wrongOwner = createReservationClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "other-user", status: "ACTIVE", entry_atomic: "1", settled_at: null } });
    await assert.rejects(
        () => reservePracticeEntry(wrongOwner, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /does not match/
    );

    const wrongContest = createReservationClient({ entry: { id: "entry-1", contest_id: "other-contest", user_id: "user-1", status: "ACTIVE", entry_atomic: "1", settled_at: null } });
    await assert.rejects(
        () => reservePracticeEntry(wrongContest, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /does not match/
    );

    const finalized = createReservationClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "WON", entry_atomic: "1", settled_at: "2026-12-14T00:00:00.000Z" } });
    await assert.rejects(
        () => reservePracticeEntry(finalized, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /not reservable/
    );
});

test("does not deduct again for an existing matching active reservation", async () => {
    const client = createReservationClient({
        wallet: { available_atomic: "95000000", reserved_atomic: "5000000" },
        transactions: [{
            id: "reservation-transaction",
            user_id: "user-1",
            contest_id: "contest-1",
            entry_id: "entry-1",
            transaction_type: "ENTRY_RESERVED",
            amount_atomic: "5000000",
            available_delta_atomic: "-5000000",
            reserved_delta_atomic: "5000000",
            idempotency_key: "practice-entry-reserved:entry-1",
        }],
    });

    assert.deepEqual(await reservePracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), {
        availableAtomic: "95000000",
        reservedAtomic: "5000000",
        reservationPerformed: false,
    });
    assert.equal(client.calls.some((call) => call.sql.includes("UPDATE practice.wallets")), false);
});

test("rejects inconsistent existing reservation records", async () => {
    const client = createReservationClient({
        transactions: [{
            id: "reservation-transaction",
            user_id: "user-1",
            contest_id: "contest-1",
            entry_id: "entry-1",
            transaction_type: "ENTRY_RESERVED",
            amount_atomic: "4999999",
            available_delta_atomic: "-4999999",
            reserved_delta_atomic: "4999999",
            idempotency_key: "practice-entry-reserved:entry-1",
        }],
    });

    await assert.rejects(
        () => reservePracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /reservation is inconsistent/
    );
});

test("rejects invalid stored entry amounts and reserved balance overflow", async () => {
    const invalidAmount = createReservationClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "ACTIVE", entry_atomic: "0", settled_at: null } });
    await assert.rejects(
        () => reservePracticeEntry(invalidAmount, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /entry amount is invalid/
    );

    const overflow = createReservationClient({ wallet: { available_atomic: "100000000", reserved_atomic: "9223372036854775807" } });
    await assert.rejects(
        () => reservePracticeEntry(overflow, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /reserved balance exceeds/
    );
});

test("propagates reservation transaction failures for caller rollback", async () => {
    const client = createReservationClient({ failOnInsert: true });

    await assert.rejects(
        () => reservePracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }),
        /reservation transaction insert failed/
    );
    assert.equal(client.calls.some((call) => call.sql.includes("INSERT INTO practice.wallet_transactions")), true);
});

test("settles a winning Practice entry with exact reservation release and reward credit", async () => {
    const client = createSettlementClient();

    assert.deepEqual(await settlePracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), {
        availableAtomic: "98000000",
        reservedAtomic: "0",
        settlementPerformed: true,
    });
    const update = client.calls.find((call) => call.sql.includes("UPDATE practice.wallets"));
    const settlement = client.calls.find((call) => call.sql.includes("'ENTRY_SETTLED'"));
    const reward = client.calls.find((call) => call.sql.includes("'REWARD_CREDITED'"));
    assert.deepEqual(update.params, ["user-1", "5000000", "3000000", "9223372036854775807"]);
    assert.deepEqual(settlement.params, ["user-1", "contest-1", "entry-1", "5000000", "practice-entry-settled:entry-1"]);
    assert.deepEqual(reward.params, ["user-1", "contest-1", "entry-1", "3000000", "practice-entry-reward:entry-1"]);
});

test("settles a losing Practice entry without a reward transaction", async () => {
    const client = createSettlementClient({
        entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "LOST", entry_atomic: "5000000", reward_atomic: "0", settled_at: "2026-12-14T12:00:00.000Z" },
    });

    assert.deepEqual(await settlePracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), {
        availableAtomic: "95000000",
        reservedAtomic: "0",
        settlementPerformed: true,
    });
    assert.equal(client.calls.some((call) => call.sql.includes("'REWARD_CREDITED'")), false);
});

test("rejects missing reservation, wallet, entry, and incorrect ownership", async () => {
    const missingReservation = createSettlementClient({ transactions: [] });
    await assert.rejects(() => settlePracticeEntry(missingReservation, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /reservation is missing/);

    const missingWallet = createSettlementClient({ wallet: null });
    await assert.rejects(() => settlePracticeEntry(missingWallet, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /wallet is not initialized/);

    const missingEntry = createSettlementClient({ entry: null });
    await assert.rejects(() => settlePracticeEntry(missingEntry, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /entry was not found/);

    const wrongOwner = createSettlementClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "other-user", status: "WON", entry_atomic: "5000000", reward_atomic: "1", settled_at: "2026-12-14T12:00:00.000Z" } });
    await assert.rejects(() => settlePracticeEntry(wrongOwner, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /does not match/);
});

test("rejects invalid settled outcomes, rewards, and missing settlement timestamps", async () => {
    const active = createSettlementClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "ACTIVE", entry_atomic: "5000000", reward_atomic: "0", settled_at: null } });
    await assert.rejects(() => settlePracticeEntry(active, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /outcome is not settled/);

    const wonWithoutReward = createSettlementClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "WON", entry_atomic: "5000000", reward_atomic: "0", settled_at: "2026-12-14T12:00:00.000Z" } });
    await assert.rejects(() => settlePracticeEntry(wonWithoutReward, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /outcome and reward/);

    const lostWithReward = createSettlementClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "LOST", entry_atomic: "5000000", reward_atomic: "1", settled_at: "2026-12-14T12:00:00.000Z" } });
    await assert.rejects(() => settlePracticeEntry(lostWithReward, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /outcome and reward/);

    const missingTimestamp = createSettlementClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "LOST", entry_atomic: "5000000", reward_atomic: "0", settled_at: null } });
    await assert.rejects(() => settlePracticeEntry(missingTimestamp, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /timestamp is required/);
});

test("rejects refunded entries and returns matching completed settlements idempotently", async () => {
    const refunded = createSettlementClient({
        transactions: [reservationTransaction(), {
            ...settlementTransaction(),
            transaction_type: "ENTRY_REFUNDED",
            available_delta_atomic: "5000000",
            idempotency_key: "practice-entry-refunded:entry-1",
        }],
    });
    await assert.rejects(() => settlePracticeEntry(refunded, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /already been refunded/);

    const completedWinner = createSettlementClient({
        wallet: { available_atomic: "98000000", reserved_atomic: "0" },
        transactions: [reservationTransaction(), settlementTransaction(), rewardTransaction()],
    });
    assert.deepEqual(await settlePracticeEntry(completedWinner, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), {
        availableAtomic: "98000000", reservedAtomic: "0", settlementPerformed: false,
    });
    assert.equal(completedWinner.calls.some((call) => call.sql.includes("UPDATE practice.wallets")), false);

    const completedLoser = createSettlementClient({
        entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "LOST", entry_atomic: "5000000", reward_atomic: "0", settled_at: "2026-12-14T12:00:00.000Z" },
        wallet: { available_atomic: "95000000", reserved_atomic: "0" },
        transactions: [reservationTransaction(), settlementTransaction()],
    });
    assert.equal((await settlePracticeEntry(completedLoser, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" })).settlementPerformed, false);
});

test("rejects partial or inconsistent settlement history", async () => {
    const partial = createSettlementClient({ transactions: [reservationTransaction(), settlementTransaction()] });
    await assert.rejects(() => settlePracticeEntry(partial, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /partial settlement history/);

    const inconsistent = createSettlementClient({ transactions: [reservationTransaction({ amountAtomic: "4999999" })] });
    await assert.rejects(() => settlePracticeEntry(inconsistent, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /wallet transaction is inconsistent/);
});

test("rejects insufficient reserved balance and available balance overflow", async () => {
    const missingReserve = createSettlementClient({ wallet: { available_atomic: "95000000", reserved_atomic: "4999999" } });
    await assert.rejects(() => settlePracticeEntry(missingReserve, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /reservation is missing/);

    const overflow = createSettlementClient({ wallet: { available_atomic: "9223372036854775807", reserved_atomic: "5000000" } });
    await assert.rejects(() => settlePracticeEntry(overflow, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /available balance exceeds/);
});

test("propagates settlement and reward insertion failures for caller rollback", async () => {
    const settlementFailure = createSettlementClient({ failOnSettlementInsert: true });
    await assert.rejects(() => settlePracticeEntry(settlementFailure, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /settlement transaction insert failed/);

    const rewardFailure = createSettlementClient({ failOnRewardInsert: true });
    await assert.rejects(() => settlePracticeEntry(rewardFailure, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /reward transaction insert failed/);
});

test("refunds a cancelled Practice entry with exact reservation release deltas", async () => {
    const client = createRefundClient();

    assert.deepEqual(await refundPracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), {
        availableAtomic: "100000000",
        reservedAtomic: "0",
        refundPerformed: true,
    });
    const update = client.calls.find((call) => call.sql.includes("UPDATE practice.wallets"));
    const refund = client.calls.find((call) => call.sql.includes("'ENTRY_REFUNDED'"));
    assert.deepEqual(update.params, ["user-1", "5000000", "9223372036854775807"]);
    assert.deepEqual(refund.params, ["user-1", "contest-1", "entry-1", "5000000", "practice-entry-refunded:entry-1"]);
});

test("requires a cancelled zero-reward Practice entry with a settlement timestamp", async () => {
    const active = createRefundClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "ACTIVE", entry_atomic: "5000000", reward_atomic: "0", settled_at: null } });
    await assert.rejects(() => refundPracticeEntry(active, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /not refundable/);

    const rewarded = createRefundClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "user-1", status: "CANCELLED", entry_atomic: "5000000", reward_atomic: "1", settled_at: "2026-12-14T12:00:00.000Z" } });
    await assert.rejects(() => refundPracticeEntry(rewarded, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /unexpected reward/);
});

test("rejects missing, mismatched, settled, rewarded, and inconsistent refund history", async () => {
    const missingReservation = createRefundClient({ transactions: [] });
    await assert.rejects(() => refundPracticeEntry(missingReservation, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /reservation is missing/);

    const wrongOwner = createRefundClient({ entry: { id: "entry-1", contest_id: "contest-1", user_id: "other-user", status: "CANCELLED", entry_atomic: "5000000", reward_atomic: "0", settled_at: "2026-12-14T12:00:00.000Z" } });
    await assert.rejects(() => refundPracticeEntry(wrongOwner, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /does not match/);

    const settled = createRefundClient({ transactions: [reservationTransaction(), settlementTransaction()] });
    await assert.rejects(() => refundPracticeEntry(settled, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /already been settled or rewarded/);

    const rewarded = createRefundClient({ transactions: [reservationTransaction(), rewardTransaction()] });
    await assert.rejects(() => refundPracticeEntry(rewarded, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /already been settled or rewarded/);

    const inconsistent = createRefundClient({ transactions: [reservationTransaction({ amountAtomic: "4999999" })] });
    await assert.rejects(() => refundPracticeEntry(inconsistent, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /wallet transaction is inconsistent/);
});

test("returns an existing matching refund idempotently without another mutation", async () => {
    const client = createRefundClient({
        wallet: { available_atomic: "100000000", reserved_atomic: "0" },
        transactions: [reservationTransaction(), refundTransaction()],
    });

    assert.deepEqual(await refundPracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), {
        availableAtomic: "100000000",
        reservedAtomic: "0",
        refundPerformed: false,
    });
    assert.equal(client.calls.some((call) => call.sql.includes("UPDATE practice.wallets")), false);
});

test("rejects missing wallet or entry, balance overflow, and insufficient reserved balance", async () => {
    const missingWallet = createRefundClient({ wallet: null });
    await assert.rejects(() => refundPracticeEntry(missingWallet, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /wallet is not initialized/);

    const missingEntry = createRefundClient({ entry: null });
    await assert.rejects(() => refundPracticeEntry(missingEntry, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /entry was not found/);

    const insufficient = createRefundClient({ wallet: { available_atomic: "95000000", reserved_atomic: "4999999" } });
    await assert.rejects(() => refundPracticeEntry(insufficient, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /reservation is missing/);

    const overflow = createRefundClient({ wallet: { available_atomic: "9223372036854775807", reserved_atomic: "5000000" } });
    await assert.rejects(() => refundPracticeEntry(overflow, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /available balance exceeds/);
});

test("propagates refund transaction insertion failure for caller rollback", async () => {
    const client = createRefundClient({ failOnRefundInsert: true });

    await assert.rejects(() => refundPracticeEntry(client, { userId: "user-1", contestId: "contest-1", entryId: "entry-1" }), /refund transaction insert failed/);
    assert.equal(client.calls.some((call) => call.sql.includes("UPDATE practice.wallets")), true);
});

function reconciledWalletRow(overrides = {}) {
    return {
        wallet_user_id: "user-1",
        stored_available_atomic: "100000000",
        stored_reserved_atomic: "0",
        calculated_available_atomic: "100000000",
        calculated_reserved_atomic: "0",
        active_entry_atomic: "0",
        welcome_count: 1,
        invalid_welcome_count: 0,
        invalid_unscoped_transaction_count: 0,
        invalid_reservation_count: 0,
        invalid_settlement_count: 0,
        invalid_reward_count: 0,
        invalid_refund_count: 0,
        invalid_entry_outcome_count: 0,
        invalid_entry_transaction_count: 0,
        ...overrides,
    };
}

test("reconciles exact Practice wallet balances and histories in one scoped snapshot", async () => {
    const calls = [];
    const client = {
        async query(sql, params) {
            calls.push({ sql, params });
            return { rowCount: 1, rows: [reconciledWalletRow()] };
        },
    };

    assert.deepEqual(await reconcilePracticeWallet(client, "user-1"), {
        wallet: { availableAtomic: "100000000", reservedAtomic: "0" },
        calculated: {
            availableAtomic: "100000000",
            reservedAtomic: "0",
            activeEntryReservedAtomic: "0",
        },
        differences: {
            availableAtomic: "0",
            reservedAtomic: "0",
            activeEntryReservedAtomic: "0",
        },
        isReconciled: true,
        issues: [],
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, ["user-1"]);
    assert.match(calls[0].sql, /WITH wallet AS/);
    assert.match(calls[0].sql, /user_transactions AS MATERIALIZED/);
    assert.match(calls[0].sql, /WHERE user_id = \$1/);
    assert.doesNotMatch(calls[0].sql, /UPDATE|INSERT|DELETE/);
});

test("reports exact BigInt balance differences and invalid wallet histories", async () => {
    const client = {
        async query() {
            return {
                rowCount: 1,
                rows: [reconciledWalletRow({
                    stored_available_atomic: "9223372036854775807",
                    stored_reserved_atomic: "10",
                    calculated_available_atomic: "9223372036854775800",
                    calculated_reserved_atomic: "5",
                    active_entry_atomic: "7",
                    welcome_count: 0,
                    invalid_welcome_count: 1,
                    invalid_unscoped_transaction_count: 2,
                    invalid_reservation_count: 3,
                    invalid_settlement_count: 4,
                    invalid_reward_count: 5,
                    invalid_refund_count: 6,
                    invalid_entry_outcome_count: 7,
                    invalid_entry_transaction_count: 8,
                })],
            };
        },
    };

    const reconciliation = await reconcilePracticeWallet(client, "user-1");

    assert.deepEqual(reconciliation.differences, {
        availableAtomic: "7",
        reservedAtomic: "5",
        activeEntryReservedAtomic: "3",
    });
    assert.equal(reconciliation.isReconciled, false);
    assert.deepEqual(reconciliation.issues, [
        { code: "MISSING_OR_INVALID_WELCOME", count: 1 },
        { code: "INVALID_UNSCOPED_TRANSACTION", count: 2 },
        { code: "INVALID_ENTRY_RESERVATION", count: 3 },
        { code: "INVALID_ENTRY_SETTLEMENT", count: 4 },
        { code: "INVALID_ENTRY_REWARD", count: 5 },
        { code: "INVALID_ENTRY_REFUND", count: 6 },
        { code: "INVALID_ENTRY_OUTCOME", count: 7 },
        { code: "INVALID_ENTRY_TRANSACTION", count: 8 },
        { code: "AVAILABLE_BALANCE_MISMATCH", count: 1 },
        { code: "RESERVED_BALANCE_MISMATCH", count: 1 },
        { code: "ACTIVE_ENTRY_RESERVE_MISMATCH", count: 1 },
    ]);
});

test("handles a missing Practice wallet explicitly without attempting repair", async () => {
    const client = {
        async query() {
            return {
                rowCount: 1,
                rows: [reconciledWalletRow({
                    wallet_user_id: null,
                    stored_available_atomic: null,
                    stored_reserved_atomic: null,
                    calculated_available_atomic: "0",
                    calculated_reserved_atomic: "0",
                    active_entry_atomic: "0",
                    welcome_count: 0,
                })],
            };
        },
    };

    assert.deepEqual(await reconcilePracticeWallet(client, "missing-user"), {
        wallet: null,
        calculated: {
            availableAtomic: "0",
            reservedAtomic: "0",
            activeEntryReservedAtomic: "0",
        },
        differences: null,
        isReconciled: false,
        issues: [{ code: "MISSING_WALLET", count: 1 }],
    });
});

test("propagates reconciliation database failures", async () => {
    const client = { async query() { throw new Error("diagnostic database failure"); } };

    await assert.rejects(() => reconcilePracticeWallet(client, "user-1"), /diagnostic database failure/);
});
