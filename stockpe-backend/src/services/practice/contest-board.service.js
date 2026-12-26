"use strict";

// One SQL snapshot supplies lifecycle, reference, and entries together. Never
// read legacy demo tables, and never publish predictions before entry lock.
const BOARD_SQL = `
WITH contest AS (
    SELECT c.*,
           CASE
               WHEN c.status = 'LIVE' AND c.live_at IS NOT NULL
                   AND c.live_at <= NOW() AND NOW() < c.closes_at THEN 'PROVISIONAL'
               WHEN c.status = 'SETTLED' AND c.settled_at IS NOT NULL
                   AND c.settled_at <= NOW() AND c.settlement_value > 0
                   AND c.settlement_value NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
                   THEN 'FINAL'
               ELSE 'HIDDEN'
           END AS ranking_mode
    FROM practice.contests c
    WHERE c.public_id = $1 AND c.status <> 'DRAFT'
), reference AS (
    SELECT c.*,
           CASE WHEN c.ranking_mode = 'FINAL' THEN c.settlement_value
                WHEN c.ranking_mode = 'PROVISIONAL' THEN quote.value::numeric END AS reference_value,
           CASE WHEN c.ranking_mode = 'PROVISIONAL' THEN quote.observed_at END AS reference_observed_at,
           CASE WHEN c.ranking_mode = 'PROVISIONAL' THEN quote.provider_key END AS reference_provider
    FROM contest c
    LEFT JOIN LATERAL (
        SELECT s.value, s.observed_at, s.provider_key
        FROM market_price_snapshots s
        WHERE c.ranking_mode = 'PROVISIONAL'
          AND s.instrument_id = c.instrument_id
          AND s.provider_key IN ('dhan', 'dhan-live', 'yahoo-chart', 'yahoo-finance')
          AND s.observed_at >= c.live_at
          AND s.observed_at <= NOW()
          AND s.observed_at <= c.closes_at
          AND s.observed_at >= NOW() - INTERVAL '20 minutes'
          AND s.value::numeric > 0
          AND s.value::numeric NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
        ORDER BY s.observed_at DESC,
                 CASE s.provider_key WHEN 'dhan-live' THEN 3 WHEN 'dhan' THEN 2 ELSE 1 END DESC,
                 s.value DESC
        LIMIT 1
    ) quote ON TRUE
), ranked AS (
    SELECT e.id AS entry_id, e.user_id, e.status AS entry_status, e.joined_at,
           e.prediction_value::text AS prediction_value,
           CASE WHEN r.ranking_mode = 'FINAL' THEN e.settlement_rank
                WHEN r.reference_value IS NOT NULL
                     THEN RANK() OVER (ORDER BY ABS(e.prediction_value - r.reference_value))
                END AS board_rank,
           CASE WHEN r.ranking_mode = 'FINAL' THEN e.prediction_error::text END AS prediction_error,
           CASE WHEN r.ranking_mode = 'FINAL' THEN e.winner_eligible END AS winner_eligible,
           CASE WHEN r.ranking_mode = 'FINAL' THEN e.reward_atomic::text END AS reward_atomic,
           CASE WHEN r.reference_value IS NOT NULL THEN
               ROUND(GREATEST(0::numeric, 100 * (1 - ABS(e.prediction_value - r.reference_value) / r.reference_value)), 2)::text
           END AS accuracy
    FROM reference r
    JOIN practice.contest_entries e ON e.contest_id = r.id
    WHERE (r.ranking_mode = 'PROVISIONAL' AND e.status = 'ACTIVE')
       OR (r.ranking_mode = 'FINAL' AND e.status IN ('WON', 'LOST'))
), ordered AS (
    SELECT ranked.*,
           ROW_NUMBER() OVER (ORDER BY board_rank NULLS LAST, joined_at, entry_id) AS board_position,
           COUNT(*) OVER () AS board_count
    FROM ranked
)
SELECT r.public_id, r.status AS contest_status, r.ranking_mode,
       r.reference_value::text, r.reference_observed_at, r.reference_provider,
       CASE WHEN r.ranking_mode = 'FINAL' THEN r.settled_at END AS declared_at,
       o.entry_id, o.entry_status, o.prediction_value, o.board_rank, o.prediction_error,
       o.winner_eligible, o.reward_atomic, o.accuracy, o.board_count, o.board_position,
       (o.user_id = $2) AS is_current_user, kyc.full_name
FROM reference r
LEFT JOIN ordered o ON o.board_position <= 100 OR o.user_id = $2
LEFT JOIN LATERAL (
    SELECT full_name FROM aadhaar_kyc_verifications
    WHERE user_id = o.user_id AND status = 'verified' AND provider = 'sandbox_digilocker'
    ORDER BY created_at DESC LIMIT 1
) kyc ON TRUE
ORDER BY o.board_position NULLS LAST
`;

const PUBLIC_ID = /^[a-z0-9][a-z0-9-]{2,79}$/i;

function maskedName(fullName) {
    const initials = String(fullName || "").trim().split(/\s+/u)
        .slice(0, 2).map(word => Array.from(word)[0])
        .filter(initial => initial && /^\p{L}$/u.test(initial));
    return initials.length ? initials.map(initial => initial + "\u2022\u2022\u2022").join(" ") : "Player";
}

function atomicAmount(value) {
    if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
    const digits = value.padStart(7, "0");
    return digits.slice(0, -6) + "." + digits.slice(-6);
}

function iso(value) {
    if (value == null) return null;
    const timestamp = new Date(value);
    return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null;
}

function presentBoard(rows) {
    if (!rows.length) return null;
    const first = rows[0];
    const mode = first.ranking_mode;
    const visible = (mode === "PROVISIONAL" && first.contest_status === "LIVE")
        || (mode === "FINAL" && first.contest_status === "SETTLED");
    const final = visible && mode === "FINAL";
    const entries = visible ? rows.filter(row => row.entry_id &&
        (final ? ["WON", "LOST"].includes(row.entry_status) : row.entry_status === "ACTIVE")).map(row => ({
        id: row.entry_id,
        name: maskedName(row.full_name),
        isCurrentUser: row.is_current_user === true,
        predictionValue: row.prediction_value,
        rank: (final || first.reference_value != null) && Number.isSafeInteger(Number(row.board_rank))
            && Number(row.board_rank) > 0 ? Number(row.board_rank) : null,
        status: row.entry_status,
        accuracy: first.reference_value != null ? row.accuracy ?? null : null,
        predictionError: final ? row.prediction_error ?? null : null,
        winnerEligible: final && typeof row.winner_eligible === "boolean" ? row.winner_eligible : null,
        reward: final ? atomicAmount(row.reward_atomic) : null,
    })) : [];
    return {
        publicId: first.public_id,
        mode: "practice",
        currency: "DEMO_USDT",
        status: first.contest_status,
        rankingMode: visible ? mode : "HIDDEN",
        referenceValue: visible ? first.reference_value ?? null : null,
        referenceObservedAt: visible && !final ? iso(first.reference_observed_at) : null,
        referenceProvider: visible && !final ? first.reference_provider ?? null : null,
        declaredAt: final ? iso(first.declared_at) : null,
        totalEntries: visible ? Number(first.board_count ?? 0) : null,
        entries,
    };
}

async function listPracticeContestBoard(publicId, currentUserId, query = (...args) => require("../../config/database").query(...args)) {
    if (typeof publicId !== "string" || !PUBLIC_ID.test(publicId)) throw new TypeError("Invalid contest identifier.");
    if (typeof currentUserId !== "string" || !currentUserId) throw new TypeError("Authentication required.");
    const result = await query(BOARD_SQL, [publicId, currentUserId]);
    return presentBoard(result.rows);
}

module.exports = { listPracticeContestBoard, presentBoard, maskedName, atomicAmount, BOARD_SQL, PUBLIC_ID };
