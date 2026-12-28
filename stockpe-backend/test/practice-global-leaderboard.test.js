"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
    listPracticeGlobalLeaderboard, periodWindow, normalizeFilters,
    GLOBAL_LEADERBOARD_SQL, LeaderboardInputError,
} = require("../src/services/practice/global-leaderboard.service");

const now = new Date("2026-12-28T12:00:00.000Z");
const viewer = "b228fa9b-fc72-4cd8-bb4b-611b5e966cb7";
const market = { code: "^NSEI", name: "NIFTY 50" };
function row(position, rank, overrides = {}) {
    return {
        total_players: "3", instruments: [market], position: String(position),
        global_rank: String(rank), played: "5", wins: "3", losses: "2",
        accuracy: "99.90", win_rate: "60.00", rewards_atomic: "500000000",
        full_name: "Abhishek Chandane", is_current_user: false, ...overrides,
    };
}
function empty(instruments = []) { return [{ total_players: "0", instruments, position: null }]; }
function options(rows, overrides = {}) {
    return { now, query: async () => ({ rows }), ...overrides };
}

test("IST daily windows include midnight and never follow the host timezone", () => {
    assert.deepEqual(periodWindow("DAILY", new Date("2026-12-28T18:29:59.000Z")), {
        startAt: "2026-12-27T18:30:00.000Z", endAt: "2026-12-28T18:30:00.000Z", asOf: "2026-12-28T18:29:59.000Z",
    });
    assert.equal(periodWindow("DAILY", new Date("2026-12-28T18:30:00Z")).startAt, "2026-12-28T18:30:00.000Z");
});
test("weekly windows start Monday 00:00 IST, including Sunday midnight transition", () => {
    const previous = periodWindow("WEEKLY", new Date("2026-12-27T18:29:59Z"));
    const next = periodWindow("WEEKLY", new Date("2026-12-27T18:30:00Z"));
    assert.equal(previous.startAt, "2026-12-20T18:30:00.000Z");
    assert.equal(previous.endAt, next.startAt);
    assert.equal(next.startAt, "2026-12-27T18:30:00.000Z");
    assert.equal(next.endAt, "2027-01-03T18:30:00.000Z");
});
test("monthly and all-time windows handle leap years and year transitions", () => {
    const december = periodWindow("MONTHLY", now);
    assert.equal(december.startAt, "2026-11-30T18:30:00.000Z");
    assert.equal(december.endAt, "2026-12-31T18:30:00.000Z");
    assert.equal(periodWindow("MONTHLY", new Date("2028-02-29T12:00:00Z")).endAt, "2028-02-29T18:30:00.000Z");
    assert.deepEqual(periodWindow("ALL_TIME", now), { startAt: null, endAt: null, asOf: now.toISOString() });
});
test("only supported filters are accepted; user IDs, mode and currency cannot be selected by clients", async () => {
    assert.deepEqual(normalizeFilters(), { period: "WEEKLY", instrument: "ALL" });
    assert.deepEqual(normalizeFilters({ period: "ALL_TIME", instrument: "^NSEI" }), { period: "ALL_TIME", instrument: "^NSEI" });
    for (const filters of [
        null, [], { period: "YEARLY" }, { period: ["DAILY"] }, { instrument: ["ALL"] },
        { instrument: "" }, { instrument: " ALL" }, { instrument: "NIFTY'; DROP TABLE users" },
        { currentUserId: viewer }, { mode: "real" }, { currency: "INR" }, { limit: 1000 },
    ]) {
        assert.throws(() => normalizeFilters(filters), LeaderboardInputError);
    }
    await assert.rejects(listPracticeGlobalLeaderboard({
        currentUserId: "not-a-uuid", query: () => assert.fail("do not query"),
    }), LeaderboardInputError);
});
test("SQL ranks stored wins before full numeric mean, counts losses and excludes non-final and invalid values", async () => {
    assert.match(GLOBAL_LEADERBOARD_SQL, /FROM practice\.contests c\s+JOIN practice\.contest_entries e/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /c\.status = 'SETTLED' AND e\.status IN \('WON', 'LOST'\)/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /c\.settled_at >= \$1::timestamptz/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /c\.settled_at <= \$2::timestamptz/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /e\.settled_at <= \$2::timestamptz/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /c\.settlement_value > 0/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /e\.prediction_value > 0/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /'NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /GREATEST\(0::numeric, 100::numeric \*/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /ABS\(e\.prediction_value - c\.settlement_value\)/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /COUNT\(\*\) FILTER \(WHERE status = 'WON'\)/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /COUNT\(\*\) FILTER \(WHERE status = 'LOST'\)/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /AVG\(accuracy\) AS mean_accuracy/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /RANK\(\) OVER \(ORDER BY wins DESC, mean_accuracy DESC\)/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /ROUND\(r\.mean_accuracy, 2\)/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /SUM\(reward_atomic\)::text/);
    assert.match(GLOBAL_LEADERBOARD_SQL, /r\.position <= 100 OR r\.user_id = \$4::uuid/);
    assert.doesNotMatch(GLOBAL_LEADERBOARD_SQL, /\b(?:INSERT|UPDATE|DELETE|demo_contest_entries|demo_dashboard_contests)\b/i);
    let calls = 0;
    await listPracticeGlobalLeaderboard({
        filters: { period: "WEEKLY", instrument: "^NSEI" }, now, currentUserId: viewer,
        query: async (sql, params) => {
            calls++;
            assert.equal(sql, GLOBAL_LEADERBOARD_SQL);
            assert.deepEqual(params, ["2026-12-27T18:30:00.000Z", now.toISOString(), "^NSEI", viewer]);
            return { rows: empty([market]) };
        },
    });
    assert.equal(calls, 1);
});
test("ties stay tied, only masked names and display aggregates leave the server, rewards stay exact", async () => {
    const rows = [
        row(1, 1, { full_name: "Sanjay Deshmukh", rewards_atomic: "9223372036854775807" }),
        row(2, 1, { is_current_user: true, user_id: viewer, mobile: "9999888877" }),
        row(3, 3, { full_name: "9999888877", wins: "2", losses: "3", accuracy: "100.00", win_rate: "40.00" }),
    ];
    const result = await listPracticeGlobalLeaderboard(options(rows, { currentUserId: viewer }));
    assert.equal(result.rankingPolicy, "WINS_ACCURACY_V1");
    assert.equal(result.mode, "practice");
    assert.equal(result.currency, "DEMO_USDT");
    assert.equal(result.timezone, "Asia/Kolkata");
    assert.deepEqual(result.entries.map(entry => entry.rank), [1, 1, 3]);
    assert.deepEqual(result.entries.map(entry => entry.name), ["S••• D•••", "A••• C•••", "Player"]);
    assert.equal(result.entries[0].totalReward, "9223372036854.775807");
    assert.equal(result.entries[2].accuracy, "100.00");
    assert.deepEqual(result.currentUser, result.entries[1]);
    const json = JSON.stringify(result);
    for (const privateValue of ["Abhishek", "Chandane", "Sanjay", "9999888877", viewer, "user_id", "full_name", "mobile"]) {
        assert.equal(json.includes(privateValue), false);
    }
    const publicResult = await listPracticeGlobalLeaderboard(options(rows));
    assert.equal(publicResult.currentUser, null);
    assert.equal(publicResult.entries.some(entry => entry.isCurrentUser), false);
});
test("top 100 and the viewer outside top 100 have separate positions, including shared ranks", async () => {
    const rows = Array.from({ length: 100 }, (_, n) => row(n + 1, 1, { total_players: "101" }));
    rows.push(row(101, 1, { total_players: "101", is_current_user: true }));
    const result = await listPracticeGlobalLeaderboard(options(rows, { currentUserId: viewer }));
    assert.equal(result.totalPlayers, 101);
    assert.equal(result.entries.length, 100);
    assert.equal(result.currentUser.position, 101);
    assert.equal(result.currentUser.rank, 1);
    assert.equal(result.entries.some(entry => entry.isCurrentUser), false);
});
test("empty periods are not synthetic rankings; filters remain available across selected instrument", async () => {
    const result = await listPracticeGlobalLeaderboard(options(empty([market]), { filters: { instrument: "UNKNOWN" } }));
    assert.equal(result.totalPlayers, 0);
    assert.deepEqual(result.entries, []);
    assert.deepEqual(result.instruments, [market]);
    assert.equal(result.currentUser, null);
});
test("corrupt or truncated database responses fail instead of displaying fabricated ranks or money", async () => {
    for (const rows of [
        [], [row(1, 1)],
        [row(1, 1, { total_players: "1", accuracy: "NaN" })],
        [row(1, 1, { total_players: "1", rewards_atomic: "-100" })],
        [row(1, 1, { total_players: "1", wins: "7" })],
    ]) {
        await assert.rejects(listPracticeGlobalLeaderboard(options(rows)));
    }
});

function load(relativePath, dependencies) {
    const source = fs.readFileSync(path.join(__dirname, relativePath), "utf8");
    const module = { exports: {} };
    vm.runInNewContext(source, {
        module, require: name => {
            assert.ok(Object.hasOwn(dependencies, name), "unexpected dependency: " + name);
            return dependencies[name];
        },
    });
    return module.exports;
}
test("public route is registered before mobile auth; both Practice routes are guarded, old routes stay intact", () => {
    const calls = [];
    const router = { get: (...args) => calls.push(["get", ...args]), use: (...args) => calls.push(["use", ...args]) };
    const auth = () => {};
    const practice = { list: () => {}, publicList: () => {} };
    const legacy = { list: () => {}, profile: () => {} };
    const limit = () => {};
    let rateOptions;
    const mode = () => {}, feature = () => {};
    load("../src/routes/leaderboard.routes.js", {
        express: { Router: () => router },
        "../middleware/auth": { requireAuth: auth },
        "../controllers/leaderboard.controller": legacy,
        "../controllers/practice-global-leaderboard.controller": practice,
        "../web/middleware/feature-guard.middleware": {
            requireMode: name => { assert.equal(name, "practice"); return mode; },
            requireFeature: name => { assert.equal(name, "practiceContests"); return feature; },
        },
        "express-rate-limit": opts => { rateOptions = opts; return limit; },
    });
    assert.equal(rateOptions.limit, 30);
    assert.deepEqual(calls, [
        ["get", "/practice/public", limit, mode, feature, practice.publicList],
        ["use", auth],
        ["get", "/practice", mode, feature, practice.list],
        ["get", "/", legacy.list],
        ["get", "/:userId", legacy.profile],
    ]);
});
test("controller takes authenticated identity from server auth, never public requests or query identity", async () => {
    const calls = [];
    class WebError extends Error {
        constructor(statusCode, code, message) { super(message); this.statusCode = statusCode; this.code = code; }
    }
    const controller = load("../src/controllers/practice-global-leaderboard.controller.js", {
        "../web/utils/web-error": WebError,
        "../web/utils/api-response": { sendSuccess: (res, data) => { res.data = data; } },
        "../services/practice/global-leaderboard.service": {
            LeaderboardInputError,
            listPracticeGlobalLeaderboard: async params => {
                calls.push(params);
                normalizeFilters(params.filters);
                return { ok: true };
            },
        },
    });
    const response = { set: (name, value) => { assert.equal(name, "Cache-Control"); assert.equal(value, "no-store"); } };
    await controller.list({ auth: { sub: viewer }, query: { period: "DAILY" } }, response, assert.fail);
    assert.equal(calls[0].currentUserId, viewer);
    assert.equal(response.data.ok, true);
    await controller.publicList({ auth: { sub: viewer } }, response, assert.fail);
    assert.equal(calls[1].currentUserId, null);
    await controller.publicList({ query: { currentUserId: viewer } }, response, error => assert.equal(error.statusCode, 400));
    await controller.list({}, response, error => assert.equal(error.statusCode, 401));
    assert.equal(calls.length, 3);
});

test("Website leaderboard is mounted after trusted BFF and Web session guards, and Practice-only", () => {
    const calls = [];
    const router = {
        use: (...args) => calls.push(["use", ...args]),
        get: (...args) => calls.push(["get", ...args]),
        post: (...args) => calls.push(["post", ...args]),
    };
    const bff = () => {}, webSession = () => {}, webAuth = () => {}, mode = () => {}, feature = () => {};
    const joinLimiter = () => {};
    const discovery = { listContests: () => {}, getContest: () => {} };
    const participation = { status: () => {}, join: () => {}, mine: () => {} };
    const webList = () => {};
    load("../src/web/routes/contests.routes.js", {
        express: { Router: () => router },
        "express-rate-limit": () => joinLimiter,
        "../utils/web-error": class extends Error {},
        "../middleware/bff-auth.middleware": bff,
        "../middleware/session-auth.middleware": webSession,
        "../middleware/feature-guard.middleware": {
            requireFeature: name => {
                assert.ok(["webAuthentication", "practiceContests"].includes(name));
                return name === "webAuthentication" ? webAuth : feature;
            },
            requireMode: name => { assert.equal(name, "practice"); return mode; },
        },
        "../controllers/contest.controller": discovery,
        "../controllers/practice-participation.controller": participation,
        "../../controllers/practice-global-leaderboard.controller": { webList },
    });
    assert.deepEqual(calls, [
        ["use", webAuth], ["use", bff], ["use", webSession],
        ["get", "/", mode, feature, discovery.listContests],
        ["get", "/mine", mode, feature, participation.mine],
        ["get", "/leaderboard/global", mode, feature, webList],
        ["get", "/:publicId/participation", mode, feature, participation.status],
        ["post", "/:publicId/join", mode, feature, joinLimiter, participation.join],
        ["get", "/:publicId", mode, feature, discovery.getContest],
    ]);
});

test("Website identity is exclusively req.webAuth.userId; Mobile never falls back to Website identity", async () => {
    const calls = [];
    const mobileViewer = "e0d97fa6-0025-4e33-b962-bb7d047fa9b1";
    class WebError extends Error {
        constructor(statusCode, code, message) { super(message); this.statusCode = statusCode; this.code = code; }
    }
    const controller = load("../src/controllers/practice-global-leaderboard.controller.js", {
        "../web/utils/web-error": WebError,
        "../web/utils/api-response": { sendSuccess: (res, data) => { res.data = data; } },
        "../services/practice/global-leaderboard.service": {
            LeaderboardInputError,
            listPracticeGlobalLeaderboard: async params => {
                normalizeFilters(params.filters);
                calls.push(params);
                return { currentUser: { rank: 7 } };
            },
        },
    });
    const response = { set: (name, value) => { assert.equal(name, "Cache-Control"); assert.equal(value, "no-store"); } };
    const both = { webAuth: { userId: viewer }, auth: { sub: mobileViewer }, query: { period: "ALL_TIME" } };
    await controller.webList(both, response, assert.fail);
    assert.equal(calls[0].currentUserId, viewer);
    assert.equal(response.data.currentUser.rank, 7);
    await controller.list(both, response, assert.fail);
    assert.equal(calls[1].currentUserId, mobileViewer);
    await controller.publicList(both, response, assert.fail);
    assert.equal(calls[2].currentUserId, null);
    await controller.webList({ auth: both.auth }, response, error => assert.equal(error.statusCode, 401));
    await controller.list({ webAuth: both.webAuth }, response, error => assert.equal(error.statusCode, 401));
    await controller.webList({ webAuth: both.webAuth, query: { userId: mobileViewer } }, response, error => assert.equal(error.statusCode, 400));
    assert.equal(calls.length, 3);
});
