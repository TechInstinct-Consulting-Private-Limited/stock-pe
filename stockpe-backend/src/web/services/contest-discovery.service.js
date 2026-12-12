"use strict";

const WebError = require("../utils/web-error");

const SUPPORTED_STATUSES = new Set([
    "ALL",
    "OPEN",
    "SOON",
    "LIVE",
]);

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE = 10000;
const MAX_SEARCH_LENGTH = 100;
const PUBLIC_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,79}$/i;

function getPool() {
    return require("../../config/database");
}

function validationError(message) {
    return new WebError(
        400,
        "VALIDATION_ERROR",
        message
    );
}

function getSingleQueryValue(value, field) {
    if (Array.isArray(value) || (value && typeof value === "object")) {
        throw validationError(`Invalid ${field}.`);
    }

    return value;
}

function parsePositiveInteger(value, fallback, maximum, field) {
    const candidate = getSingleQueryValue(value, field);

    if (candidate === undefined || candidate === "") {
        return fallback;
    }

    if (
        typeof candidate !== "string" ||
        !/^[1-9]\d*$/.test(candidate)
    ) {
        throw validationError(`Invalid ${field}.`);
    }

    const parsed = Number(candidate);

    if (!Number.isSafeInteger(parsed) || parsed > maximum) {
        throw validationError(`Invalid ${field}.`);
    }

    return parsed;
}

function escapeLike(value) {
    return value.replace(/[\\%_]/g, "\\$&");
}

function normalizeListQuery(query = {}) {
    const requestedStatus = String(
        getSingleQueryValue(query.status, "status") || "ALL"
    ).toUpperCase();

    if (!SUPPORTED_STATUSES.has(requestedStatus)) {
        throw validationError(
            "status must be one of ALL, OPEN, SOON, or LIVE."
        );
    }

    const rawSearch = getSingleQueryValue(query.q, "search");
    const search = typeof rawSearch === "string"
        ? rawSearch.trim()
        : "";

    if (search.length > MAX_SEARCH_LENGTH) {
        throw validationError("Search is too long.");
    }

    return {
        status: requestedStatus,
        search,
        page: parsePositiveInteger(
            query.page,
            1,
            MAX_PAGE,
            "page"
        ),
        pageSize: parsePositiveInteger(
            query.pageSize,
            DEFAULT_PAGE_SIZE,
            MAX_PAGE_SIZE,
            "pageSize"
        ),
    };
}

function toNullableNumber(value) {
    if (value === null || value === undefined) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number) ? number : null;
}

function serializeContest(row) {
    const isDemoUsdt = row.demo_usdt === true || row.demo_usdt === "t";
    const currency = isDemoUsdt
        ? "DEMO_USDT"
        : "DEMO_CREDITS";
    const entryFee = isDemoUsdt
        ? Number(row.entry_atomic) / 1_000_000
        : Number(row.entry_credits);
    const prizePool = isDemoUsdt
        ? Number(row.prize_pool_atomic) / 1_000_000
        : Number(row.prize_pool_credits);
    const capacity = Number(row.player_capacity);
    const players = Number(row.player_count);

    return {
        publicId: row.public_id,
        title: row.title,
        question: row.question,
        contestType: row.contest_type || "CUSTOM",
        status: row.status,
        mode: "practice",
        instrument: {
            code: row.instrument_code,
            name: row.instrument_name,
            exchange: row.instrument_exchange,
            category: row.instrument_category,
        },
        market: {
            currentPrice: toNullableNumber(row.current_price),
            changePercent: toNullableNumber(row.change_percent),
            provider: row.price_provider || null,
            observedAt: row.price_observed_at || null,
        },
        entryFee: {
            amount: entryFee,
            currency,
        },
        prizePool: {
            amount: prizePool,
            currency,
        },
        participation: {
            players,
            capacity,
            fillPercent: capacity > 0
                ? Math.round((players / capacity) * 100)
                : 0,
        },
        schedule: {
            opensAt: row.opens_at,
            liveAt: row.live_at,
            closesAt: row.closes_at,
        },
        prizeDistribution: row.prize_distribution || [],
        settlement: {
            source: row.settlement_source || null,
            value: toNullableNumber(row.settlement_value),
        },
    };
}

function buildListFilters({ status, search }) {
    const conditions = [
        "contest.status IN ('SOON', 'OPEN', 'LIVE')",
    ];
    const values = [];

    if (status !== "ALL") {
        values.push(status);
        conditions.push(`contest.status = $${values.length}`);
    }

    if (search) {
        values.push(`%${escapeLike(search)}%`);
        const placeholder = `$${values.length}`;
        conditions.push(`(
            contest.title ILIKE ${placeholder} ESCAPE '\\'
            OR instrument.code ILIKE ${placeholder} ESCAPE '\\'
            OR instrument.display_name ILIKE ${placeholder} ESCAPE '\\'
        )`);
    }

    return {
        where: conditions.join(" AND "),
        values,
    };
}

const CONTEST_SELECT = `
    SELECT
        contest.public_id,
        contest.title,
        contest.question,
        contest.status,
        contest.contest_type,
        contest.entry_credits,
        contest.prize_pool_credits,
        contest.player_capacity,
        contest.opens_at,
        contest.live_at,
        contest.closes_at,
        contest.prize_distribution,
        contest.settlement_source,
        contest.settlement_value,
        instrument.code AS instrument_code,
        instrument.display_name AS instrument_name,
        instrument.exchange AS instrument_exchange,
        instrument.category AS instrument_category,
        COALESCE(entry_counts.player_count, 0) AS player_count,
        EXISTS (
            SELECT 1
            FROM demo_usdt_contests AS demo_usdt
            WHERE demo_usdt.contest_id = contest.id
        ) AS demo_usdt,
        demo_usdt_amounts.entry_atomic,
        demo_usdt_amounts.prize_pool_atomic,
        snapshot.value::TEXT AS current_price,
        snapshot.change_percent::TEXT AS change_percent,
        snapshot.provider_key AS price_provider,
        snapshot.observed_at AS price_observed_at

    FROM demo_dashboard_contests AS contest

    INNER JOIN market_instruments AS instrument
        ON instrument.id = contest.instrument_id

    LEFT JOIN LATERAL (
        SELECT COUNT(*)::INTEGER AS player_count
        FROM demo_contest_entries AS entry
        WHERE entry.contest_id = contest.id
    ) AS entry_counts ON TRUE

    LEFT JOIN LATERAL (
        SELECT entry_atomic, prize_pool_atomic
        FROM demo_usdt_contests AS demo_usdt
        WHERE demo_usdt.contest_id = contest.id
    ) AS demo_usdt_amounts ON TRUE

    LEFT JOIN LATERAL (
        SELECT value, change_percent, provider_key, observed_at
        FROM market_price_snapshots AS snapshot
        WHERE snapshot.instrument_id = contest.instrument_id
        ORDER BY snapshot.observed_at DESC
        LIMIT 1
    ) AS snapshot ON TRUE`;

async function listWebContests(query) {
    const options = normalizeListQuery(query);
    const filters = buildListFilters(options);
    const pool = getPool();

    const countResult = await pool.query(
        `SELECT COUNT(*)::INTEGER AS total
         FROM demo_dashboard_contests AS contest
         INNER JOIN market_instruments AS instrument
            ON instrument.id = contest.instrument_id
         WHERE ${filters.where}`,
        filters.values
    );

    const pageValues = [
        ...filters.values,
        options.pageSize,
        (options.page - 1) * options.pageSize,
    ];
    const limitPlaceholder = `$${filters.values.length + 1}`;
    const offsetPlaceholder = `$${filters.values.length + 2}`;

    const contestsResult = await pool.query(
        `${CONTEST_SELECT}
         WHERE ${filters.where}
         ORDER BY
            contest.display_order ASC NULLS LAST,
            contest.closes_at ASC,
            contest.public_id ASC
         LIMIT ${limitPlaceholder}
         OFFSET ${offsetPlaceholder}`,
        pageValues
    );

    const total = Number(countResult.rows[0]?.total || 0);

    return {
        contests: contestsResult.rows.map(serializeContest),
        pagination: {
            page: options.page,
            pageSize: options.pageSize,
            total,
            totalPages: Math.ceil(total / options.pageSize),
        },
        filters: {
            status: options.status,
            search: options.search || null,
        },
    };
}

async function getWebContestByPublicId(publicId) {
    if (
        typeof publicId !== "string" ||
        !PUBLIC_ID_PATTERN.test(publicId)
    ) {
        throw validationError("Invalid contest identifier.");
    }

    const result = await getPool().query(
        `${CONTEST_SELECT}
         WHERE contest.public_id = $1
           AND contest.status <> 'DRAFT'
         LIMIT 1`,
        [publicId]
    );

    if (result.rowCount !== 1) {
        throw new WebError(
            404,
            "CONTEST_NOT_FOUND",
            "Contest was not found."
        );
    }

    return serializeContest(result.rows[0]);
}

module.exports = {
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    normalizeListQuery,
    listWebContests,
    getWebContestByPublicId,
};
