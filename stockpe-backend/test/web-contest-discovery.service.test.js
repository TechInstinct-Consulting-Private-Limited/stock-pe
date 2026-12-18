"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const databasePath = require.resolve("../src/config/database");
const originalDatabaseModule = require.cache[databasePath];
const queryCalls = [];

const sampleRow = {
    public_id: "nifty-50-closing",
    title: "NIFTY 50 Closing Prediction",
    question: "Will NIFTY 50 close above 25,000?",
    status: "OPEN",
    contest_type: "CLOSING",
    player_capacity: "100",
    player_count: "2",
    opens_at: "2026-12-12T04:00:00.000Z",
    live_at: "2026-12-12T05:00:00.000Z",
    closes_at: "2026-12-12T10:00:00.000Z",
    prize_distribution: [{ label: "1st", percent: 100 }],
    settlement_source: "NSE reference",
    settlement_value: null,
    instrument_code: "NIFTY50",
    instrument_name: "NIFTY 50",
    instrument_exchange: "NSE",
    instrument_category: "INDEX",
    entry_atomic: "50000000",
    prize_pool_atomic: "1000000000",
    current_price: "25123.4500",
    change_percent: "0.1200",
    price_provider: "licensed-provider",
    price_observed_at: "2026-12-12T05:01:00.000Z",
};

require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
        async query(sql, values) {
            queryCalls.push({ sql, values });

            if (/COUNT\(\*\)::INTEGER AS total/.test(sql)) {
                return { rows: [{ total: "1" }], rowCount: 1 };
            }

            if (values?.[0] === "not-found") {
                return { rows: [], rowCount: 0 };
            }

            return { rows: [sampleRow], rowCount: 1 };
        },
    },
};

const {
    normalizeListQuery,
    serializeContest,
    listWebContests,
    getWebContestByPublicId,
} = require("../src/web/services/contest-discovery.service");

test.after(() => {
    if (originalDatabaseModule) {
        require.cache[databasePath] = originalDatabaseModule;
    } else {
        delete require.cache[databasePath];
    }
});

test("contest listing validates bounded query parameters before database access", () => {
    const before = queryCalls.length;

    assert.throws(
        () => normalizeListQuery({ pageSize: "101" }),
        { code: "VALIDATION_ERROR" }
    );
    assert.throws(
        () => normalizeListQuery({ status: "SETTLED" }),
        { code: "VALIDATION_ERROR" }
    );
    assert.throws(
        () => normalizeListQuery({ q: "x".repeat(101) }),
        { code: "VALIDATION_ERROR" }
    );

    assert.equal(queryCalls.length, before);
});

test("contest listing accepts the supported Practice lifecycle filters", () => {
    for (const [requested, expected] of [
        ["all", "ALL"],
        ["open", "OPEN"],
        ["soon", "SOON"],
        ["live", "LIVE"],
    ]) {
        assert.equal(
            normalizeListQuery({ status: requested }).status,
            expected
        );
    }
});

test("contest listing uses parameterized search, stable ordering, and pagination", async () => {
        queryCalls.length = 0;

        const result = await listWebContests({
            status: "open",
            q: "NIFTY_50%",
            page: "2",
            pageSize: "10",
        });

        assert.equal(queryCalls.length, 2);
        assert.match(
        queryCalls[0].sql,
        /FROM practice\.contests AS contest/
        );

        assert.match(
            queryCalls[1].sql,
            /FROM practice\.contest_entries AS entry/
        );

        assert.match(
            queryCalls[1].sql,
            /contest\.entry_atomic/
        );
        assert.doesNotMatch(queryCalls[0].sql, /demo_(dashboard_contests|usdt_contests|contest_entries)/);
        assert.doesNotMatch(queryCalls[1].sql, /demo_(dashboard_contests|usdt_contests|contest_entries)/);
    assert.deepEqual(queryCalls[0].values, [
        "OPEN",
        "%NIFTY\\_50\\%%",
    ]);
    assert.deepEqual(queryCalls[1].values, [
        "OPEN",
        "%NIFTY\\_50\\%%",
        10,
        10,
    ]);
    assert.match(queryCalls[1].sql, /contest\.display_order ASC NULLS LAST/);
    assert.match(queryCalls[1].sql, /contest\.public_id ASC/);
    assert.match(queryCalls[1].sql, /LIMIT \$3/);
    assert.match(queryCalls[1].sql, /OFFSET \$4/);

    assert.deepEqual(result.pagination, {
        page: 2,
        pageSize: 10,
        total: 1,
        totalPages: 1,
    });
    assert.equal(result.filters.status, "OPEN");
    assert.equal(result.contests.length, 1);
    assert.deepEqual(result.contests[0].entryFee, {
        amount: "50.000000",
        currency: "DEMO_USDT",
    });
    assert.deepEqual(result.contests[0].prizePool, {
        amount: "1000.000000",
        currency: "DEMO_USDT",
    });
    assert.equal(result.contests[0].participation.fillPercent, 2);
    assert.equal(result.contests[0].participation.availableSlots, 98);
    assert.equal(result.contests[0].market.provider, "licensed-provider");
});


test("contest details validate public IDs and return only serialized public fields", async () => {
    queryCalls.length = 0;

    await assert.rejects(
        () => getWebContestByPublicId("../invalid"),
        { code: "VALIDATION_ERROR" }
    );

    assert.equal(queryCalls.length, 0);

    await assert.rejects(
        () => getWebContestByPublicId("not-found"),
        { code: "CONTEST_NOT_FOUND" }
    );

    const contest = await getWebContestByPublicId("nifty-50-closing");

    assert.equal(queryCalls.length, 2);

    assert.deepEqual(queryCalls[1].values, [
        "nifty-50-closing"
    ]);

    assert.match(
        queryCalls[1].sql,
        /contest\.status <> 'DRAFT'/
    );

    assert.match(
        queryCalls[1].sql,
        /FROM practice\.contests AS contest/
    );
    assert.doesNotMatch(queryCalls[1].sql, /demo_(dashboard_contests|usdt_contests|contest_entries)/);

    assert.equal(contest.publicId, "nifty-50-closing");
    assert.equal(contest.mode, "practice");
    assert.equal(contest.entryFee.currency, "DEMO_USDT");
    assert.equal(contest.prizePool.currency, "DEMO_USDT");

    assert.equal(
        Object.hasOwn(contest, "internalProviderToken"),
        false
    );
});

test("Practice discovery returns an empty result when no contests match", async () => {
    const originalQuery = require.cache[databasePath].exports.query;

    require.cache[databasePath].exports.query = async (sql) => {
        queryCalls.push({ sql, values: [] });

        if (/COUNT\(\*\)::INTEGER AS total/.test(sql)) {
            return { rows: [{ total: "0" }], rowCount: 1 };
        }

        return { rows: [], rowCount: 0 };
    };

    try {
        const empty = await listWebContests({ status: "ALL" });
        assert.deepEqual(empty.contests, []);
        assert.deepEqual(empty.pagination, {
            page: 1,
            pageSize: 20,
            total: 0,
            totalPages: 0,
        });
    } finally {
        require.cache[databasePath].exports.query = originalQuery;
    }

});

test("Practice discovery serializes maximum BIGINT atomic amounts without precision loss", () => {
    const large = serializeContest({
        ...sampleRow,
        entry_atomic: "9223372036854775807",
        prize_pool_atomic: "9223372036854775807",
    });

    assert.deepEqual(large.entryFee, {
        amount: "9223372036854.775807",
        currency: "DEMO_USDT",
    });
    assert.deepEqual(large.prizePool, {
        amount: "9223372036854.775807",
        currency: "DEMO_USDT",
    });
});
