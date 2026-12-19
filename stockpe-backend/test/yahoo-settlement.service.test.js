 const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;

let resolveYahooSettlementValue;

try {
    Module._load = function (id, ...args) {
        if (id === "../config/database") {
            return {
                query: async () => {
                    throw new Error(
                        "Database access is not allowed in resolver tests"
                    );
                },
            };
        }

        return originalLoad.call(this, id, ...args);
    };

    ({
        resolveYahooSettlementValue,
    } = require("../src/services/market-settlement.service"));
} finally {
    Module._load = originalLoad;
}

const symbol = "^NSEI";

const now = Date.parse("2026-12-18T12:00:00Z");

const dailyCandle = {
    symbol,
    provider: "yahoo-chart",
    interval: "1d",
    timestamp: "2026-12-18T03:45:00.000Z",
    open: "25709.60",
    high: "25850.00",
    low: "25600.00",
    close: "25728.55",
};

const minuteCandle = {
    symbol,
    provider: "yahoo-chart",
    interval: "1m",
    timestamp: "2026-12-18T04:30:00.000Z",
    open: "25625.25",
    high: "25630.00",
    low: "25620.00",
    close: "25628.00",
};

function resolve(overrides = {}) {
    return resolveYahooSettlementValue({
        symbol,
        contestType: "ONE_HOUR",
        targetAt: "2026-12-18T04:30:00.000Z",
        candles: [minuteCandle],
        now,
        ...overrides,
    });
}

test("DAY_OPEN uses daily opening price", () => {
    const result = resolve({
        contestType: "DAY_OPEN",
        targetAt: "2026-12-18T03:45:00.000Z",
        candles: [dailyCandle],
    });

    assert.equal(result.marketValue, "25709.6000");
    assert.equal(result.observationType, "DAILY_OPEN");
    assert.equal(result.priceField, "open");
});

test("ONE_HOUR uses exact minute opening price", () => {
    const result = resolve();

    assert.equal(result.marketValue, "25625.2500");
    assert.equal(result.observationType, "MINUTE_OPEN");
    assert.equal(result.priceField, "open");
});

test("MIDDAY uses 12 PM minute opening price", () => {
    const targetAt = "2026-12-18T06:30:00.000Z";

    const result = resolve({
        contestType: "MIDDAY",
        targetAt,
        candles: [
            {
                ...minuteCandle,
                timestamp: targetAt,
                open: "25706.55",
            },
        ],
    });

    assert.equal(result.marketValue, "25706.5500");
});

for (const contestType of [
    "CLOSING",
    "NEXT_DAY_CLOSE",
]) {
    test(`${contestType} uses daily closing price`, () => {
        const result = resolve({
            contestType,
            targetAt: "2026-12-18T10:00:00.000Z",
            candles: [dailyCandle],
        });

        assert.equal(result.marketValue, "25728.5500");
        assert.equal(result.observationType, "DAILY_CLOSE");
        assert.equal(result.priceField, "close");

        assert.equal(
            result.sourceTimestamp,
            dailyCandle.timestamp
        );
    });
}

test("CUSTOM uses exact target-minute open", () => {
    const result = resolve({
        contestType: "CUSTOM",
    });

    assert.equal(result.marketValue, "25625.2500");
});

test("rejects missing market data", () => {
    assert.equal(resolve({ candles: [] }), null);
});

test("rejects nearest-minute fallback", () => {
    assert.equal(
        resolve({
            candles: [
                {
                    ...minuteCandle,
                    timestamp: "2026-12-18T04:29:00.000Z",
                },
            ],
        }),
        null
    );
});

test("rejects duplicate candles", () => {
    assert.equal(
        resolve({
            candles: [minuteCandle, minuteCandle],
        }),
        null
    );
});

test("rejects incorrect instrument", () => {
    assert.equal(
        resolve({
            candles: [
                {
                    ...minuteCandle,
                    symbol: "^BSESN",
                },
            ],
        }),
        null
    );
});

test("rejects incorrect provider", () => {
    assert.equal(
        resolve({
            candles: [
                {
                    ...minuteCandle,
                    provider: "unknown",
                },
            ],
        }),
        null
    );
});

test("rejects incorrect candle interval", () => {
    assert.equal(
        resolve({
            candles: [
                {
                    ...minuteCandle,
                    interval: "1d",
                },
            ],
        }),
        null
    );
});

for (const open of [
    "0.00",
    "-100.00",
    "NaN",
    "Infinity",
    null,
    undefined,
]) {
    test(`rejects invalid price ${String(open)}`, () => {
        assert.equal(
            resolve({
                candles: [
                    {
                        ...minuteCandle,
                        open,
                    },
                ],
            }),
            null
        );
    });
}

test("rejects settlement before two-minute delay", () => {
    assert.equal(
        resolve({
            now: Date.parse("2026-12-18T04:31:59Z"),
        }),
        null
    );
});

test("rejects weekend target", () => {
    const targetAt = "2026-12-19T04:30:00.000Z";

    assert.equal(
        resolve({
            targetAt,
            now: Date.parse("2026-12-19T12:00:00Z"),
            candles: [
                {
                    ...minuteCandle,
                    timestamp: targetAt,
                },
            ],
        }),
        null
    );
});

test("rejects incorrect ONE_HOUR target time", () => {
    const targetAt = "2026-12-18T04:31:00.000Z";

    assert.equal(
        resolve({
            targetAt,
            candles: [
                {
                    ...minuteCandle,
                    timestamp: targetAt,
                },
            ],
        }),
        null
    );
});

test("rejects non-minute-aligned target", () => {
    assert.equal(
        resolve({
            targetAt: "2026-12-18T04:30:15.000Z",
        }),
        null
    );
});

test("rejects unsupported contest type", () => {
    assert.equal(
        resolve({
            contestType: "UNKNOWN",
        }),
        null
    );
});

test("rejects CUSTOM target outside market hours", () => {
    const targetAt = "2026-12-18T11:00:00.000Z";

    assert.equal(
        resolve({
            contestType: "CUSTOM",
            targetAt,
            candles: [
                {
                    ...minuteCandle,
                    timestamp: targetAt,
                },
            ],
        }),
        null
    );
});