const test = require("node:test");
const assert = require("node:assert/strict");
const {
    buildTradingSchedule,
    makePublicId,
    makePracticePublicId
} = require("../src/services/contest-bulk-schedule.service");

test("bulk schedule skips weekends and explicitly excluded exchange holidays", () => {
    const { items, skipped } = buildTradingSchedule({
        startDate: "2026-10-30", // Friday
        tradingDays: 3,
        opensTime: "09:15",
        liveTime: "15:15",
        closesTime: "15:35",
        excludedDates: ["2026-11-02"],
        now: new Date("2026-10-01T00:00:00Z"),
    });
    assert.deepEqual(items.map((item) => item.date), ["2026-10-30", "2026-11-03", "2026-11-04"]);
    assert.deepEqual(skipped.map((item) => item.reason), ["WEEKEND", "WEEKEND", "EXCLUDED_DATE"]);
});

test("bulk schedule rejects an invalid lifecycle time order", () => {
    assert.throws(() => buildTradingSchedule({
        startDate: "2026-11-03", tradingDays: 1,
        opensTime: "15:15", liveTime: "09:15", closesTime: "15:35",
        now: new Date("2026-10-01T00:00:00Z"),
    }), /opensTime must be before liveTime/);
});

test("bulk schedule public ids are unique per contest type on the same target date", () => {
    const dayOpen = makePublicId("NIFTY50", "2026-11-05", 1, "DAY_OPEN");
    const tenAm = makePublicId("NIFTY50", "2026-11-05", 1, "ONE_HOUR");

    assert.notEqual(dayOpen, tenAm);
    assert.equal(dayOpen, "nifty50-dayopen-20261105-01");
    assert.equal(tenAm, "nifty50-onehour-20261105-01");
});

test("bulk schedule rejects impossible calendar dates", () => {
    for (const startDate of [
        "2027-02-29",
        "2027-02-30",
        "2027-04-31",
        "2027-06-31",
        "2027-13-01",
        "2027-01-00",
    ]) {
        assert.throws(
            () => buildTradingSchedule({
                startDate,
                tradingDays: 1,
                opensTime: "09:15",
                liveTime: "15:15",
                closesTime: "15:35",
                now: new Date("2026-12-01T00:00:00Z"),
            }),
            /date/i,
            `Invalid date accepted: ${startDate}`
        );
    }
});

test("bulk schedule accepts valid leap-year dates", () => {
    const result = buildTradingSchedule({
        startDate: "2028-02-29",
        tradingDays: 1,
        opensTime: "09:15",
        liveTime: "15:15",
        closesTime: "15:35",
        now: new Date("2028-01-01T00:00:00Z"),
    });

    assert.equal(result.items[0].date, "2028-02-29");
});

test("bulk schedule rejects invalid excluded holiday dates", () => {
    assert.throws(
        () => buildTradingSchedule({
            startDate: "2027-03-01",
            tradingDays: 1,
            opensTime: "09:15",
            liveTime: "15:15",
            closesTime: "15:35",
            excludedDates: ["2027-02-30"],
            now: new Date("2027-01-01T00:00:00Z"),
        }),
        /excludedDates must be a valid YYYY-MM-DD date/
    );
});





test("Practice public IDs are unique for the same contest configuration", () => {
    const first = makePracticePublicId(
        "NIFTY50", "2026-12-22", "CLOSING"
    );

    const second = makePracticePublicId(
        "NIFTY50", "2026-12-22", "CLOSING"
    );

    assert.notEqual(first, second);
});

test("Practice public ID satisfies backend validation rules", () => {
    const publicId = makePracticePublicId(
        "NIFTY50", "2026-12-22", "NEXT_DAY_CLOSE"
    );

    assert.match(publicId, /^[a-z0-9][a-z0-9-]{2,79}$/);
    assert.ok(publicId.length <= 80);
});

test("Practice public ID handles custom contest type", () => {
    const publicId = makePracticePublicId(
        "NIFTY50", "2026-12-22", null
    );

    assert.match(
        publicId,
        /^nifty50-custom-20261222-[a-f0-9]{32}$/
    );
});

test("Practice public ID generation preserves uniqueness across batches", () => {
    const ids = new Set();

    for (let index = 0; index < 1000; index++) {
        ids.add(
            makePracticePublicId(
                "NIFTY50", "2026-12-22", "CLOSING"
            )
        );
    }

    assert.equal(ids.size, 1000);
});


test("fixed calendar range never extends beyond endDate", () => {
    const result = buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2027-01-22",
        contestType: "CLOSING",
        excludedDates: ["2026-12-25"],
        now: new Date("2026-12-22T09:30:00Z")
    });

    assert.equal(result.items.length, 22);
    assert.equal(result.items[0].date, "2026-12-23");
    assert.equal(result.items.at(-1).date, "2027-01-22");

    assert.ok(
        result.items.every(
            item => item.date <= "2027-01-22"
        )
    );

    assert.equal(
        result.skipped.filter(
            item => item.reason === "WEEKEND"
        ).length,
        8
    );

    assert.equal(
        result.skipped.filter(
            item => item.reason === "EXCLUDED_DATE"
        ).length,
        1
    );
});

test("calendar range rejects more than 31 days", () => {
    assert.throws(() => buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2027-01-23",
        contestType: "CLOSING"
    }), /Calendar range/);
});

test("calendar range rejects reversed dates", () => {
    assert.throws(() => buildTradingSchedule({
        startDate: "2027-01-22",
        endDate: "2026-12-23",
        contestType: "CLOSING"
    }), /Calendar range/);
});

test("calendar range rejects conflicting scheduling modes", () => {
    assert.throws(() => buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2027-01-22",
        tradingDays: 22,
        contestType: "CLOSING"
    }), /either endDate or tradingDays/);
});

test("calendar range skips already opened contests by default", () => {
    const result = buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2026-12-23",
        contestType: "CLOSING",
        now: new Date("2026-12-22T11:00:00Z")
    });

    assert.equal(result.items.length, 0);
    assert.equal(result.skipped[0].reason, "PAST_OPEN_TIME");
});

test("catch-up includes opened contests before lock time", () => {
    const result = buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2026-12-23",
        contestType: "CLOSING",
        allowStartedEntries: true,
        now: new Date("2026-12-22T11:00:00Z")
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].date, "2026-12-23");
});

test("catch-up skips contests at or after lock time", () => {
    for (const now of [
        "2026-12-23T09:29:00Z",
        "2026-12-23T09:30:00Z"
    ]) {
        const result = buildTradingSchedule({
            startDate: "2026-12-23",
            endDate: "2026-12-23",
            contestType: "CLOSING",
            allowStartedEntries: true,
            now: new Date(now)
        });

        assert.equal(result.items.length, 0);
        assert.equal(
            result.skipped[0].reason,
            "PAST_LOCK_TIME"
        );
    }
});

test("catch-up skips next-day contests with elapsed prior-day lock", () => {
    const result = buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2026-12-24",
        contestType: "NEXT_DAY_CLOSE",
        allowStartedEntries: true,
        now: new Date("2026-12-22T09:30:00Z")
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].date, "2026-12-24");
    assert.equal(result.skipped[0].date, "2026-12-23");
    assert.equal(result.skipped[0].reason, "PAST_LOCK_TIME");
});

test("catch-up rejects invalid boolean values", () => {
    assert.throws(() => buildTradingSchedule({
        startDate: "2026-12-23",
        endDate: "2027-01-22",
        contestType: "CLOSING",
        allowStartedEntries: "true"
    }), /must be a boolean/);
});

test("catch-up requires a fixed calendar range", () => {
    assert.throws(() => buildTradingSchedule({
        startDate: "2026-12-23",
        tradingDays: 1,
        contestType: "CLOSING",
        allowStartedEntries: true
    }), /requires a fixed calendar range/);
});
