"use strict";

const { maskedName, atomicAmount } = require("./contest-board.service");

const PERIODS = Object.freeze(["DAILY", "WEEKLY", "MONTHLY", "ALL_TIME"]);
const PAGE_SIZE = 100;
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTRUMENT_CODE = /^[A-Z0-9^][A-Z0-9 ^_.:/-]{0,39}$/i;

class LeaderboardInputError extends Error {
    constructor(message) {
        super(message);
        this.name = "LeaderboardInputError";
    }
}

// A calendar period is based on the contest's confirmed settlement time, not
// the date of joining, the latest quote, or the time a reward is displayed.
// India uses UTC+05:30; the week starts Monday, 00:00 IST.
function periodWindow(period, now = new Date()) {
    if (!PERIODS.includes(period)) throw new LeaderboardInputError("Invalid leaderboard period.");
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Invalid clock.");
    const asOf = now.toISOString();
    if (period === "ALL_TIME") return { startAt: null, endAt: null, asOf };
    const local = new Date(now.getTime() + IST_OFFSET_MS);
    const year = local.getUTCFullYear();
    const month = local.getUTCMonth();
    const day = local.getUTCDate();
    let start = Date.UTC(year, month, day) - IST_OFFSET_MS;
    let end = start + DAY_MS;
    if (period === "WEEKLY") {
        start -= ((local.getUTCDay() + 6) % 7) * DAY_MS;
        end = start + 7 * DAY_MS;
    } else if (period === "MONTHLY") {
        start = Date.UTC(year, month, 1) - IST_OFFSET_MS;
        end = Date.UTC(year, month + 1, 1) - IST_OFFSET_MS;
    }
    return { startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString(), asOf };
}

function normalizeFilters(query = {}) {
    if (!query || typeof query !== "object" || Array.isArray(query) ||
        Object.keys(query).some(key => !["period", "instrument"].includes(key))) {
        throw new LeaderboardInputError("Invalid leaderboard filters.");
    }
    const period = query.period === undefined ? "WEEKLY" : query.period;
    if (typeof period !== "string" || !PERIODS.includes(period)) throw new LeaderboardInputError("Invalid leaderboard period.");
    const instrument = query.instrument === undefined ? "ALL" : query.instrument;
    if (typeof instrument !== "string" || !INSTRUMENT_CODE.test(instrument) || instrument !== instrument.trim()) {
        throw new LeaderboardInputError("Invalid market instrument.");
    }
    return { period, instrument };
}

// One read-only snapshot. All settled valid Practice predictions count, even
// if they lost or no winner qualified. A win is the stored WON entry status.
// Accuracy is a clamped relative accuracy using verified final market values.
// Average the full numeric precision; round only the response for display.
// RANK() gives shared rank and skips subsequent positions (1, 1, 3).
// Separate position provides deterministic order without breaking a tie.
const GLOBAL_LEADERBOARD_SQL = `
WITH eligible AS (
    SELECT e.user_id, e.status, e.reward_atomic, i.code AS instrument_code,
           i.display_name AS instrument_name,
           GREATEST(0::numeric, 100::numeric *
               (1 - ABS(e.prediction_value - c.settlement_value) / NULLIF(c.settlement_value, 0))) AS accuracy
    FROM practice.contests c
    JOIN practice.contest_entries e ON e.contest_id = c.id
    JOIN public.market_instruments i ON i.id = c.instrument_id
    WHERE c.status = 'SETTLED' AND e.status IN ('WON', 'LOST')
      AND c.settled_at IS NOT NULL AND c.settled_at <= $2::timestamptz
      AND ($1::timestamptz IS NULL OR c.settled_at >= $1::timestamptz)
      AND e.settled_at IS NOT NULL AND e.settled_at <= $2::timestamptz
      AND c.settlement_value > 0
      AND c.settlement_value NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      AND e.prediction_value > 0
      AND e.prediction_value NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
), stats AS (
    SELECT user_id, COUNT(*) AS played,
           COUNT(*) FILTER (WHERE status = 'WON') AS wins,
           COUNT(*) FILTER (WHERE status = 'LOST') AS losses,
           AVG(accuracy) AS mean_accuracy,
           SUM(reward_atomic)::text AS rewards_atomic
    FROM eligible
    WHERE $3::text = 'ALL' OR instrument_code = $3::text
    GROUP BY user_id
), ranked AS (
    SELECT stats.*,
           RANK() OVER (ORDER BY wins DESC, mean_accuracy DESC) AS global_rank,
           ROW_NUMBER() OVER (ORDER BY wins DESC, mean_accuracy DESC, user_id) AS position
    FROM stats
), summary AS (
    SELECT COUNT(*) AS total_players FROM ranked
), filters AS (
    SELECT COALESCE(
        json_agg(json_build_object('code', instrument_code, 'name', instrument_name)
                 ORDER BY instrument_name, instrument_code), '[]'::json
    ) AS instruments
    FROM (SELECT DISTINCT instrument_code, instrument_name FROM eligible) AS markets
)
SELECT summary.total_players::text, filters.instruments,
       r.global_rank::text, r.position::text, r.played::text, r.wins::text, r.losses::text,
       ROUND(r.mean_accuracy, 2)::text AS accuracy,
       ROUND(100::numeric * r.wins / NULLIF(r.played, 0), 2)::text AS win_rate,
       r.rewards_atomic, COALESCE(r.user_id = $4::uuid, FALSE) AS is_current_user,
       kyc.full_name
FROM summary CROSS JOIN filters
LEFT JOIN ranked r ON r.position <= 100 OR r.user_id = $4::uuid
LEFT JOIN LATERAL (
    SELECT full_name FROM public.aadhaar_kyc_verifications
    WHERE user_id = r.user_id AND status = 'verified' AND provider = 'sandbox_digilocker'
    ORDER BY created_at DESC LIMIT 1
) kyc ON TRUE
ORDER BY r.position NULLS LAST
`;

function count(value) {
    const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : null;
    if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid leaderboard count.");
    return n;
}
function percent(value) {
    if (typeof value !== "string" || !/^\d{1,3}\.\d{2}$/.test(value) || Number(value) > 100) {
        throw new Error("Invalid leaderboard percentage.");
    }
    return value;
}
function presentPlayer(row, authenticated) {
    const position = count(row.position);
    const rank = count(row.global_rank);
    const played = count(row.played);
    const wins = count(row.wins);
    const losses = count(row.losses);
    const totalReward = atomicAmount(row.rewards_atomic);
    if (!position || !rank || rank > position || !played || wins + losses !== played || totalReward === null) {
        throw new Error("Invalid leaderboard player.");
    }
    return {
        position, rank, name: maskedName(row.full_name), played, wins, losses,
        accuracy: percent(row.accuracy), winRate: percent(row.win_rate),
        totalReward, isCurrentUser: authenticated && row.is_current_user === true,
    };
}
function presentLeaderboard(rows, options) {
    if (!Array.isArray(rows) || !rows.length || !Array.isArray(rows[0].instruments)) {
        throw new Error("Invalid leaderboard result.");
    }
    const totalPlayers = count(rows[0].total_players);
    const instruments = rows[0].instruments.map(item => {
        if (typeof item?.code !== "string" || !INSTRUMENT_CODE.test(item.code) ||
            item.code === "ALL" || typeof item.name !== "string" || !item.name.trim()) {
            throw new Error("Invalid leaderboard instrument.");
        }
        return { code: item.code, name: item.name };
    });
    const entries = [];
    let currentUser = null;
    const positions = new Set();
    for (const row of rows) {
        if (row.position == null) continue;
        const player = presentPlayer(row, options.authenticated);
        if (positions.has(player.position) || player.position > totalPlayers ||
            (player.position > PAGE_SIZE && !player.isCurrentUser)) throw new Error("Invalid leaderboard position.");
        positions.add(player.position);
        if (player.position <= PAGE_SIZE) entries.push(player);
        if (player.isCurrentUser) {
            if (currentUser !== null) throw new Error("Duplicate current leaderboard player.");
            currentUser = player;
        }
    }
    if (entries.length !== Math.min(totalPlayers, PAGE_SIZE) ||
        entries.some((entry, index) => entry.position !== index + 1)) throw new Error("Incomplete leaderboard results.");
    return {
        mode: "practice", currency: "DEMO_USDT", rankingPolicy: "WINS_ACCURACY_V1",
        period: options.period, instrument: options.instrument, timezone: "Asia/Kolkata",
        ...options.window, totalPlayers, limit: PAGE_SIZE, instruments, entries, currentUser,
    };
}

async function listPracticeGlobalLeaderboard({
    filters = {}, currentUserId = null, now = new Date(),
    query = (...args) => require("../../config/database").query(...args),
} = {}) {
    const normalized = normalizeFilters(filters);
    if (currentUserId !== null && (typeof currentUserId !== "string" || !UUID.test(currentUserId))) {
        throw new LeaderboardInputError("Invalid authenticated user.");
    }
    const window = periodWindow(normalized.period, now);
    const result = await query(GLOBAL_LEADERBOARD_SQL, [
        window.startAt, window.asOf, normalized.instrument, currentUserId,
    ]);
    return presentLeaderboard(result.rows, { ...normalized, window, authenticated: currentUserId !== null });
}

module.exports = { listPracticeGlobalLeaderboard, periodWindow, normalizeFilters,
    GLOBAL_LEADERBOARD_SQL, LeaderboardInputError, presentLeaderboard };
