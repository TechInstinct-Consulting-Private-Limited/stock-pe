const pool = require("../config/database");
const { createNotification, notifyContestCreated, notifyContestLifecycle } = require("./profile-notification.service");
const { formatAtomicUsdt, settlePracticeEntry, refundPracticeEntry } = require("./practice/wallet.service");
const { toAtomicUsdt } = require("../utils/usdt-amount");
const { settleDemoUsdtEntry, refundDemoUsdtEntry, atomicToDemoUsdt } = require('./demo-usdt.service');
const {
    buildTradingSchedule,
    makePublicId,
    makePracticePublicId,
    CONTEST_TEMPLATE_RULES
} = require("./contest-bulk-schedule.service");
const {
    calculateRankRewards,
    normalizePrizeDistribution,
    calculatePracticeRankRewards,
    normalizePracticePrizeDistribution,
    normalizePracticeSettlementValue,
    calculatePracticeHybridRewards
} = require('./prize-distribution.service');

const CONTEST_STATUSES = new Set(["DRAFT", "SOON", "OPEN", "LIVE", "CLOSED", "SETTLED", "CANCELLED"]);
const CONTEST_TYPES = new Set(["CUSTOM", "DAY_OPEN", "ONE_HOUR", "MIDDAY", "CLOSING", "NEXT_DAY_CLOSE"]);
const MAX_POSTGRES_INTEGER = 2147483647;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;
const TRANSITIONS = {
    DRAFT: new Set(["SOON", "CANCELLED"]),
    SOON: new Set(["OPEN", "CANCELLED"]),
    OPEN: new Set(["LIVE", "CANCELLED"]),
    LIVE: new Set(["CLOSED", "CANCELLED"]),
    CLOSED: new Set(["SETTLED", "CANCELLED"]),
    SETTLED: new Set(),
    CANCELLED: new Set(),
};

function operationalError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.isOperational = true;
    return error;
}

function isPracticeConfigurationDuplicate(error) {
    return (
        error?.code === "23505" &&
        error?.constraint === "uq_practice_contest_configuration"
    );
}

function asDate(value, fieldName) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) throw operationalError(400, `${fieldName} must be a valid date/time`);
    return date;
}

function asPositiveLegacyInteger(value, fieldName) {
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_POSTGRES_INTEGER) {
        throw operationalError(400, `${fieldName} must be a positive integer within PostgreSQL INTEGER limits`);
    }
    return parsed;
}

// This is intentionally not wired into the legacy contest persistence path:
// demo_dashboard_contests still stores integer credit columns. Practice schema
// integration can reuse this exact atomic validator without converting values.
function validatePracticeUsdtContestAmounts({ entryAmount, prizePoolAmount }) {
    function asAtomic(value, fieldName) {
        let atomic;
        try {
            atomic = toAtomicUsdt(value);
        } catch {
            throw operationalError(400, `${fieldName} must be a positive USDT amount with up to 6 decimal places`);
        }
        if (atomic > MAX_POSTGRES_BIGINT) {
            throw operationalError(400, `${fieldName} exceeds PostgreSQL BIGINT limits`);
        }
        return atomic.toString();
    }

    return {
        entryAtomic: asAtomic(entryAmount, "entryAmount"),
        prizePoolAtomic: asAtomic(prizePoolAmount, "prizePoolAmount"),
    };
}

// Internal migration path only. Existing Admin requests keep their current contract.
function validatePracticeCreationAmounts(input) {
    if (input.currency !== "DEMO_USDT") {
        throw operationalError(400, "Practice contests require DEMO_USDT");
    }
    function exactAmount(value, field) {
        if (typeof value !== "string" && !Number.isSafeInteger(value)) {
            throw operationalError(400, `${field} must be a decimal string or safe integer`);
        }
        return value;
    }
    return validatePracticeUsdtContestAmounts({
        entryAmount: exactAmount(input.entryCredits, "entryCredits"),
        prizePoolAmount: exactAmount(input.prizePoolCredits, "prizePoolCredits"),
    });
}



function validatePracticeWinnerConfiguration(
    input,
    playerCapacity,
    prizePoolAtomic
) {
    const winnerPolicy =
        input.winnerPolicy === undefined
            ? 'LEGACY_CLOSEST_V1'
            : input.winnerPolicy;

    if (
        ![
            'LEGACY_CLOSEST_V1',
            'ACCURACY_HYBRID_V2'
        ].includes(winnerPolicy)
    ) {
        throw operationalError(
            400,
            'Invalid Practice winner policy'
        );
    }

    if (winnerPolicy === 'LEGACY_CLOSEST_V1') {
        if (
            input.minimumParticipants != null ||
            input.maxPredictionErrorBps != null ||
            input.maxPaidWinners != null
        ) {
            throw operationalError(
                400,
                'Legacy contests cannot use hybrid winner configuration'
            );
        }

        return {
            winnerPolicy,
            minimumParticipants: null,
            maxPredictionErrorBps: null,
            maxPaidWinners: null,
            prizeDistribution:
                normalizePracticePrizeDistribution(
                    input.prizeDistribution
                )
        };
    }

    function boundedInteger(value, field, min, max) {
        if (
            !['number', 'string'].includes(typeof value) ||
            !/^[1-9]\d*$/.test(String(value))
        ) {
            throw operationalError(
                400,
                `${field} must be a positive integer`
            );
        }

        const parsed = Number(value);

        if (
            !Number.isSafeInteger(parsed) ||
            parsed < min ||
            parsed > max
        ) {
            throw operationalError(
                400,
                `${field} must be between ${min} and ${max}`
            );
        }

        return parsed;
    }

    const minimumParticipants = boundedInteger(
        input.minimumParticipants,
        'minimumParticipants',
        2,
        playerCapacity
    );

    const maxPredictionErrorBps = boundedInteger(
        input.maxPredictionErrorBps,
        'maxPredictionErrorBps',
        1,
        10000
    );

    const maxPaidWinners = boundedInteger(
        input.maxPaidWinners,
        'maxPaidWinners',
        2,
        playerCapacity
    );

    const prizeDistribution =
        normalizePracticePrizeDistribution(
            input.prizeDistribution,
            maxPaidWinners
        );

    const pool = BigInt(prizePoolAtomic);

    // Reject prize pools that cannot support positive
    // atomic rewards across the configured rank tiers.
    for (const tier of prizeDistribution) {
        const bps = BigInt(
            Math.round(tier.percent * 100)
        );

        const rankCount = BigInt(
            tier.endRank - tier.startRank + 1
        );

        if (pool * bps < 10000n * rankCount) {
            throw operationalError(
                400,
                'Prize pool is too small for the configured prize distribution'
            );
        }
    }

    return {
        winnerPolicy,
        minimumParticipants,
        maxPredictionErrorBps,
        maxPaidWinners,
        prizeDistribution
    };
}





function validateContestInput(input, { practice = false } = {}) {
    const title = String(input.title || "").trim();
    const question = String(input.question || "").trim();
    const publicId = String(input.publicId || "").trim().toLowerCase();
    const instrumentCode = String(input.instrumentCode || "").trim().toUpperCase();
    const amounts = practice
        ? validatePracticeCreationAmounts(input)
        : {
            entryCredits: asPositiveLegacyInteger(input.entryCredits, "entryCredits"),
            prizePoolCredits: asPositiveLegacyInteger(input.prizePoolCredits, "prizePoolCredits"),
        };
    const playerCapacity = asPositiveLegacyInteger(input.playerCapacity, "playerCapacity");
    const opensAt = asDate(input.opensAt, "opensAt");
    const closesAt = asDate(input.closesAt, "closesAt");
    const lifecycleMode = String(input.lifecycleMode || "MANUAL").trim().toUpperCase();
    const contestType = String(input.contestType || "CUSTOM").trim().toUpperCase();
    const liveAt = lifecycleMode === "SCHEDULED" ? asDate(input.liveAt, "liveAt") : null;
    const winnerConfiguration = practice
        ? validatePracticeWinnerConfiguration(
            input,
            playerCapacity,
            amounts.prizePoolAtomic
        )
        : null;

    const prizeDistribution = practice
        ? winnerConfiguration.prizeDistribution
        : normalizePrizeDistribution(
            input.prizeDistribution
        );

    if (!title || !question || !instrumentCode || !/^[a-z0-9-]{3,80}$/.test(publicId)) {
        throw operationalError(400, "title, question, instrumentCode, and a valid publicId are required");
    }
    if (!["MANUAL", "SCHEDULED"].includes(lifecycleMode)) throw operationalError(400, "lifecycleMode must be MANUAL or SCHEDULED");
    if (!CONTEST_TYPES.has(contestType)) throw operationalError(400, "Invalid contestType");
    if (closesAt <= opensAt) throw operationalError(400, "closesAt must be after opensAt");
    if (lifecycleMode === "SCHEDULED" && (liveAt <= opensAt || liveAt >= closesAt)) throw operationalError(400, "liveAt must be after opensAt and before closesAt");

    return {
        title,
        question,
        publicId,
        instrumentCode,
        ...amounts,
        playerCapacity,
        opensAt,
        liveAt,
        closesAt,
        lifecycleMode,
        contestType,
        ...(practice ? winnerConfiguration : {}),
        prizeDistribution
    };
}

async function audit(client, adminUserId, action, contestId, metadata = {}) {
    await client.query(
        `INSERT INTO admin_audit_logs (admin_user_id, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, 'DEMO_CONTEST', $3, $4)`,
        [adminUserId, action, contestId, metadata]
    );
}

function formatPracticeContestRow(row) {
    return {
        ...row,

        entry_credits:
            formatAtomicUsdt(row.entry_credits),

        prize_pool_credits:
            formatAtomicUsdt(row.prize_pool_credits),

        distributed_prize_credits:
            row.distributed_prize_atomic == null
                ? null
                : formatAtomicUsdt(
                    row.distributed_prize_atomic
                ),

        unallocated_prize_credits:
            row.unallocated_prize_atomic == null
                ? null
                : formatAtomicUsdt(
                    row.unallocated_prize_atomic
                )
    };
}

async function listContests({ status = "ALL", practice = false }) {
    const requested = String(status).toUpperCase();
    if (requested !== "ALL" && !CONTEST_STATUSES.has(requested)) throw operationalError(400, "Invalid contest status");
    const values = requested === "ALL" ? [] : [requested];
    const where = requested === "ALL" ? "" : "WHERE contest.status = $1";
    const result = await pool.query(
        practice ? `SELECT contest.public_id, contest.title, contest.question, contest.status, contest.entry_atomic::text AS entry_credits,
                TRUE AS is_demo_usdt,
                contest.prize_pool_atomic::text AS prize_pool_credits,
                contest.prize_distribution,
                contest.player_capacity,
                contest.winner_policy,
                contest.minimum_participants,
                contest.max_prediction_error_bps,
                contest.max_paid_winners,
                contest.eligible_player_count,
                contest.paid_winner_count,
                contest.distributed_prize_atomic::text,
                contest.unallocated_prize_atomic::text,
                contest.settlement_outcome,
                (SELECT COUNT(*)::INTEGER FROM practice.contest_entries entry WHERE entry.contest_id=contest.id) AS player_count, contest.created_at, contest.opens_at,
                contest.live_at, contest.closes_at, contest.lifecycle_mode, contest.contest_type, contest.settlement_source, contest.cancelled_at, contest.cancelled_reason,
                contest.settled_at, contest.settlement_value, instrument.code AS instrument_code, instrument.display_name AS instrument_name
         FROM practice.contests contest
         JOIN market_instruments instrument ON instrument.id = contest.instrument_id
         ${where}
         ORDER BY contest.opens_at DESC` : `SELECT contest.public_id, contest.title, contest.question, contest.status, contest.entry_credits,
                EXISTS (SELECT 1 FROM demo_usdt_contests d WHERE d.contest_id=contest.id) AS is_demo_usdt,
                contest.prize_pool_credits, contest.prize_distribution, contest.player_capacity,
                (SELECT COUNT(*)::INTEGER FROM demo_contest_entries entry WHERE entry.contest_id=contest.id) AS player_count, contest.opens_at,
                contest.live_at, contest.closes_at, contest.lifecycle_mode, contest.contest_type, contest.settlement_source, contest.cancelled_at, contest.cancelled_reason,
                contest.settled_at, contest.settlement_value, instrument.code AS instrument_code, instrument.display_name AS instrument_name
         FROM demo_dashboard_contests contest
         JOIN market_instruments instrument ON instrument.id = contest.instrument_id
         ${where}
         ORDER BY contest.opens_at DESC`,
        values
    );
    return practice ? result.rows.map((row) => ({
        ...formatPracticeContestRow(row),
        created_at: row.created_at,
    })) : result.rows;
}

async function createContest({ adminUserId, input, practice = false }) {
    const contest = validateContestInput(input, { practice });
    if (practice && (typeof input.playerCapacity !== "number" && typeof input.playerCapacity !== "string" || !/^[1-9]\d*$/.test(String(input.playerCapacity)))) {
        throw operationalError(400, "playerCapacity must be a positive integer");
    }
    if (practice && !/^[a-z0-9][a-z0-9-]{2,79}$/.test(contest.publicId)) {
        throw operationalError(400, "Invalid publicId");
    }
    if (practice && input.displayOrder !== undefined && (!Number.isInteger(input.displayOrder) || input.displayOrder < -2147483648 || input.displayOrder > MAX_POSTGRES_INTEGER)) {
        throw operationalError(400, "Invalid displayOrder");
    }
    const settlementSource = String(input.settlementSource || "Demo market reference").trim();
    if (practice && !settlementSource) throw operationalError(400, "settlementSource is required");
    const requestedStatus = String(input.status || "DRAFT").toUpperCase();
    if (!new Set(["DRAFT", "SOON"]).has(requestedStatus)) throw operationalError(400, "New contests must start as DRAFT or SOON");
    // Scheduled contests are published into SOON immediately. The scheduler alone
    // advances them through OPEN, LIVE, CLOSED, and automatic demo settlement.
    const status = contest.lifecycleMode === "SCHEDULED" ? "SOON" : requestedStatus;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const instrument = await client.query("SELECT id FROM market_instruments WHERE code = $1 AND is_active = TRUE", [contest.instrumentCode]);
        if (!instrument.rowCount) throw operationalError(400, "Active instrument was not found");
        // Both storage paths share validation, transaction, audit and notification logic.
        // The Practice path is not selected by any existing HTTP controller.
  const result = await client.query(
    practice
        ? `INSERT INTO practice.contests (
            public_id, instrument_id, title, question,
            status, entry_atomic, prize_pool_atomic,
            player_capacity, opens_at, live_at, closes_at,
            lifecycle_mode, contest_type, settlement_source,
            prize_distribution, display_order, settlement_policy,
            winner_policy, minimum_participants,
            max_prediction_error_bps, max_paid_winners
        ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,
            CASE
                WHEN $12 = 'SCHEDULED'
                THEN 'YAHOO_TARGET_MINUTE_V1'
                ELSE NULL
            END,
            $17,$18,$19,$20
        )
        RETURNING id, public_id, status`
        : `INSERT INTO demo_dashboard_contests (
            public_id, instrument_id, title, question,
            status, entry_credits, prize_pool_credits,
            player_capacity, opens_at, live_at, closes_at,
            lifecycle_mode, contest_type, settlement_source,
            prize_distribution, display_order
        ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
        )
        RETURNING id, public_id, status`,
    [
        contest.publicId,
        instrument.rows[0].id,
        contest.title,
        contest.question,
        status,
        practice ? contest.entryAtomic : contest.entryCredits,
        practice ? contest.prizePoolAtomic : contest.prizePoolCredits,
        contest.playerCapacity,
        contest.opensAt,
        contest.liveAt,
        contest.closesAt,
        contest.lifecycleMode,
        contest.contestType,
        settlementSource,
        JSON.stringify(contest.prizeDistribution),
       Number.isInteger(input.displayOrder) ? input.displayOrder : 0,
            ...(practice ? [
                contest.winnerPolicy,
                contest.minimumParticipants,
                contest.maxPredictionErrorBps,
                contest.maxPaidWinners
            ] : [])
                ]
            );
        if (!practice && input.currency === 'DEMO_USDT') {
            await client.query(
                `INSERT INTO demo_usdt_contests (contest_id, entry_atomic, prize_pool_atomic) VALUES ($1,$2,$3)`,
                [result.rows[0].id, toAtomicUsdt(input.entryCredits).toString(), toAtomicUsdt(input.prizePoolCredits).toString()]
            );
        }
        await audit(
            client,
            adminUserId,
            "CONTEST_CREATED",
            result.rows[0].id,
            {
                publicId: contest.publicId,
                status,
                ...(practice ? {
                    winnerPolicy: contest.winnerPolicy,
                    minimumParticipants: contest.minimumParticipants,
                    maxPredictionErrorBps: contest.maxPredictionErrorBps,
                    maxPaidWinners: contest.maxPaidWinners,
                    prizeDistribution: contest.prizeDistribution
                } : {})
            }
        );
        if (status === "SOON") {
            await notifyContestCreated(client, { publicId: contest.publicId, title: contest.title, opensAt: contest.opensAt, practice });
        }
        await client.query("COMMIT");
        return result.rows[0];
    }  catch (error) {
            await client.query("ROLLBACK");

            if (practice && isPracticeConfigurationDuplicate(error)) {
                throw operationalError(
                    409,
                    "A contest with the same configuration already exists."
                );
            }

            if (error.code === "23505") {
                throw operationalError(
                    409,
                    "A contest with this publicId already exists"
                );
            }

            throw error;
        }




    finally {
        client.release();
    }
}

async function createBulkScheduledContests({ adminUserId, input, practice = false }) {
    const instrumentCode = String(input.instrumentCode || "").trim().toUpperCase();
    const practiceAmounts = practice ? validatePracticeCreationAmounts(input) : null;
    const entryCredits = practice ? null : Number(input.entryCredits);
    const prizePoolCredits = practice ? null : Number(input.prizePoolCredits);
    const playerCapacity = Number(input.playerCapacity);
    if (practice) {
        if (!instrumentCode || !["number", "string"].includes(typeof input.playerCapacity) || !/^[1-9]\d*$/.test(String(input.playerCapacity))) {
            throw operationalError(400, "instrumentCode and positive integer playerCapacity are required");
        }
        asPositiveLegacyInteger(input.playerCapacity, "playerCapacity");
        if (input.excludedDates !== undefined && !Array.isArray(input.excludedDates)) throw operationalError(400, "excludedDates must be an array");
    } else if (!instrumentCode || ![entryCredits, prizePoolCredits, playerCapacity].every(Number.isInteger)
        || entryCredits <= 0 || prizePoolCredits <= 0 || playerCapacity <= 0) {
        throw operationalError(400, "instrumentCode, entryCredits, prizePoolCredits, and playerCapacity are required");
    }

    const excludedDates = Array.isArray(input.excludedDates) ? input.excludedDates : [];
    let schedule;
    try {
        schedule = buildTradingSchedule({
            startDate: input.startDate,
            endDate: practice ? input.endDate : undefined,
            tradingDays: input.tradingDays,
            contestType: input.contestType,
            opensTime: input.opensTime || "09:15",
            liveTime: input.liveTime || "15:15",
            closesTime: input.closesTime || "15:35",
            allowStartedEntries: practice
                ? input.allowStartedEntries ?? false
                : false,
            excludedDates,
        });
    } catch (error) {
        throw operationalError(error.statusCode || 400, error.message);
    }

    const settlementSource = String(input.settlementSource || "Automatic market snapshot near scheduled close").trim();
    if (practice && !settlementSource) throw operationalError(400, "settlementSource is required");
const winnerConfiguration = practice
    ? validatePracticeWinnerConfiguration(
        input,
        playerCapacity,
        practiceAmounts.prizePoolAtomic
    )
    : null;

const prizeDistribution = practice
    ? JSON.stringify(
        winnerConfiguration.prizeDistribution
    )
    : null;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const instrument = await client.query(
            "SELECT id, display_name FROM market_instruments WHERE code=$1 AND is_active=TRUE FOR SHARE",
            [instrumentCode]
        );
        if (!instrument.rowCount) throw operationalError(400, "Active instrument was not found");

        const created = [];
        for (const [index, slot] of schedule.items.entries()) {
            if (practice && slot.liveAt.getTime() <= Date.now()) {
                    throw operationalError(
                        409,
                        "Contest lock time has already passed. Refresh the schedule preview and try again."
                    );
                }
                    // Practice contest identity is independent of batch sequence.
                    // Business-level duplicate protection is enforced separately.
                    const publicId = practice
                        ? makePracticePublicId(
                            instrumentCode,
                            slot.date,
                            slot.contestType
                        )
                        : makePublicId(
                            instrumentCode,
                            slot.date,
                            index + 1,
                            slot.contestType
                        );
            const rule = slot.contestType ? CONTEST_TEMPLATE_RULES[slot.contestType] : null;
            const title = `${instrument.rows[0].display_name} ${rule?.label || "Daily Prediction"}`;
            const targetLabel = rule?.targetTime ? `${rule.targetTime} IST` : "scheduled close";
            const question = `Predict the ${instrument.rows[0].display_name} value at ${targetLabel} for ${slot.date}.`;
            if (practice && !/^[a-z0-9][a-z0-9-]{2,79}$/.test(publicId)) throw operationalError(400, "Invalid publicId");
       const result = await client.query(
    practice
        ? `INSERT INTO practice.contests (
            public_id, instrument_id, title, question,
            status, entry_atomic, prize_pool_atomic,
            player_capacity, opens_at, live_at, closes_at,
            lifecycle_mode, contest_type, settlement_source,
            prize_distribution, display_order, settlement_policy,
            winner_policy, minimum_participants,
            max_prediction_error_bps, max_paid_winners
        ) VALUES (
            $1,$2,$3,$4,'SOON',$5,$6,$7,$8,$9,$10,
            'SCHEDULED',$11,$12,$13,$14,
            'YAHOO_TARGET_MINUTE_V1',
            $15,$16,$17,$18
        )
        RETURNING id, public_id, opens_at, live_at, closes_at`
        : `INSERT INTO demo_dashboard_contests (
            public_id, instrument_id, title, question,
            status, entry_credits, prize_pool_credits,
            player_capacity, opens_at, live_at, closes_at,
            lifecycle_mode, contest_type, settlement_source,
            prize_distribution, display_order
        ) VALUES (
            $1,$2,$3,$4,'SOON',$5,$6,$7,$8,$9,$10,
            'SCHEDULED',$11,$12,$13,$14
        )
        RETURNING id, public_id, opens_at, live_at, closes_at`,
    [
        publicId,
        instrument.rows[0].id,
        title,
        question,
        practice ? practiceAmounts.entryAtomic : entryCredits,
        practice ? practiceAmounts.prizePoolAtomic : prizePoolCredits,
        playerCapacity,
        slot.opensAt,
        slot.liveAt,
        slot.closesAt,
        slot.contestType || "CUSTOM",
        settlementSource,
        practice
            ? prizeDistribution
            : JSON.stringify(
                normalizePrizeDistribution(input.prizeDistribution)
            ),
            index,
            ...(practice ? [
                winnerConfiguration.winnerPolicy,
                winnerConfiguration.minimumParticipants,
                winnerConfiguration.maxPredictionErrorBps,
                winnerConfiguration.maxPaidWinners
            ] : [])
            ]
            );
            if (!practice && input.currency === "DEMO_USDT") {
                await client.query(
                    "INSERT INTO demo_usdt_contests (contest_id, entry_atomic, prize_pool_atomic) VALUES ($1,$2,$3)",
                    [result.rows[0].id, toAtomicUsdt(entryCredits).toString(), toAtomicUsdt(prizePoolCredits).toString()]
                );
            }
                await audit(
                    client,
                    adminUserId,
                    "BULK_CONTEST_SCHEDULED",
                    result.rows[0].id,
                    {
                        publicId,
                        date: slot.date,
                        contestType: slot.contestType || "CUSTOM",
                        ...(practice ? {
                            winnerPolicy: winnerConfiguration.winnerPolicy,
                            minimumParticipants: winnerConfiguration.minimumParticipants,
                            maxPredictionErrorBps: winnerConfiguration.maxPredictionErrorBps,
                            maxPaidWinners: winnerConfiguration.maxPaidWinners,
                            prizeDistribution: winnerConfiguration.prizeDistribution
                        } : {})
                    }
                );
            await notifyContestCreated(client, { publicId, title, opensAt: slot.opensAt, practice });
            created.push({ publicId, date: slot.date, opensAt: slot.opensAt, liveAt: slot.liveAt, closesAt: slot.closesAt });
        }
            if (
                practice &&
                schedule.items.some(
                    slot => slot.liveAt.getTime() <= Date.now()
                )
            ) {
                throw operationalError(
                    409,
                    "A contest lock time passed during bulk creation. No contests were created. Refresh the schedule and try again."
                );
            }

            await client.query("COMMIT");
            return { created, skipped: schedule.skipped };
    } catch (error) {
        await client.query("ROLLBACK");

        if (practice && isPracticeConfigurationDuplicate(error)) {
            throw operationalError(
                409,
                "A contest with the same configuration already exists for at least one selected date. No contests were created."
            );
        }

        if (error.code === "23505") {
            throw operationalError(
                409,
                "A scheduled contest already exists for at least one selected date"
            );
        }

        throw error;
    }finally {
            client.release();
        }
}

async function updateContest({ adminUserId, publicId, input, practice = false }) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const existing = await client.query(practice
            ? `SELECT id, status, lifecycle_mode,
                    live_at, contest_type,
                    prize_distribution, player_count,
                    winner_policy, minimum_participants,
                    max_prediction_error_bps,
                    max_paid_winners,
                    player_capacity, prize_pool_atomic::text
            FROM practice.contests
            WHERE public_id = $1
            FOR UPDATE`
            : "SELECT id, status, lifecycle_mode, live_at, contest_type, prize_distribution FROM demo_dashboard_contests WHERE public_id = $1 FOR UPDATE", [publicId]);
        if (!existing.rowCount) throw operationalError(404, "Demo contest was not found");
        if (!["DRAFT", "SOON"].includes(existing.rows[0].status)) throw operationalError(409, "Only DRAFT or SOON contests can be edited");
        if (practice) {
            const entries = await client.query("SELECT 1 FROM practice.contest_entries WHERE contest_id=$1 LIMIT 1", [existing.rows[0].id]);
            if (entries.rowCount || Number(existing.rows[0].player_count) !== 0) throw operationalError(409, "Contests with participants cannot be edited");
            if (!["number", "string"].includes(typeof input.playerCapacity) || !/^[1-9]\d*$/.test(String(input.playerCapacity))) throw operationalError(400, "playerCapacity must be a positive integer");
            if (!/^[a-z0-9][a-z0-9-]{2,79}$/.test(publicId)) throw operationalError(400, "Invalid publicId");
            if (input.displayOrder !== undefined && (!Number.isInteger(input.displayOrder) || input.displayOrder < -2147483648 || input.displayOrder > MAX_POSTGRES_INTEGER)) throw operationalError(400, "Invalid displayOrder");
        }
        const settlementSource = String(input.settlementSource || "Demo market reference").trim();
        if (practice && !settlementSource) throw operationalError(400, "settlementSource is required");

        const current = existing.rows[0];

        const contest = validateContestInput(
            {
                ...input,
                publicId,

                lifecycleMode:
                    input.lifecycleMode || current.lifecycle_mode,

                contestType:
                    input.contestType || current.contest_type,

                liveAt:
                    input.liveAt || current.live_at,

                prizeDistribution:
                    input.prizeDistribution ||
                    current.prize_distribution,

                ...(practice ? {
                    winnerPolicy:
                        input.winnerPolicy !== undefined
                            ? input.winnerPolicy
                            : current.winner_policy,

                    minimumParticipants:
                        input.minimumParticipants !== undefined
                            ? input.minimumParticipants
                            : current.minimum_participants,

                    maxPredictionErrorBps:
                        input.maxPredictionErrorBps !== undefined
                            ? input.maxPredictionErrorBps
                            : current.max_prediction_error_bps,

                    maxPaidWinners:
                        input.maxPaidWinners !== undefined
                            ? input.maxPaidWinners
                            : current.max_paid_winners
                } : {})
            },
            { practice }
        );

        if (practice && current.status === 'SOON') {
    const existingDistribution =
        normalizePracticePrizeDistribution(
            current.prize_distribution,
            current.winner_policy === 'ACCURACY_HYBRID_V2'
                ? current.max_paid_winners
                : null
        );

    const rulesChanged =
        contest.winnerPolicy !== current.winner_policy ||
        contest.minimumParticipants !== current.minimum_participants ||
        contest.maxPredictionErrorBps !== current.max_prediction_error_bps ||
        contest.maxPaidWinners !== current.max_paid_winners ||
        JSON.stringify(contest.prizeDistribution) !==
            JSON.stringify(existingDistribution);

    const hybridAmountsChanged =
        current.winner_policy === 'ACCURACY_HYBRID_V2' &&
        (
            contest.playerCapacity !== current.player_capacity ||
            BigInt(contest.prizePoolAtomic) !==
                BigInt(current.prize_pool_atomic)
        );

    if (rulesChanged || hybridAmountsChanged) {
        throw operationalError(
            409,
            'Published contest winner rules cannot be changed'
        );
    }
}

        const instrument = await client.query("SELECT id FROM market_instruments WHERE code = $1 AND is_active = TRUE", [contest.instrumentCode]);
        if (!instrument.rowCount) throw operationalError(400, "Active instrument was not found");
        await client.query(
            practice ? `UPDATE practice.contests SET instrument_id=$1,title=$2,question=$3,entry_atomic=$4,
             prize_pool_atomic=$5,player_capacity=$6,opens_at=$7,live_at=$8,closes_at=$9,lifecycle_mode=$10,contest_type=$11,settlement_source=$12,
             prize_distribution=$13,
                display_order=$14,
                winner_policy=$16,
                minimum_participants=$17,
                max_prediction_error_bps=$18,
                max_paid_winners=$19,
                updated_at=NOW()
                WHERE id=$15` : `UPDATE demo_dashboard_contests SET instrument_id=$1,title=$2,question=$3,entry_credits=$4,
             prize_pool_credits=$5,player_capacity=$6,opens_at=$7,live_at=$8,closes_at=$9,lifecycle_mode=$10,contest_type=$11,settlement_source=$12,
             prize_distribution=$13,display_order=$14,updated_at=NOW() WHERE id=$15`,
            [instrument.rows[0].id, contest.title, contest.question, practice ? contest.entryAtomic : contest.entryCredits, practice ? contest.prizePoolAtomic : contest.prizePoolCredits,
                contest.playerCapacity, contest.opensAt, contest.liveAt, contest.closesAt, contest.lifecycleMode, contest.contestType,
                settlementSource, JSON.stringify(contest.prizeDistribution), Number.isInteger(input.displayOrder) ? input.displayOrder : 0,
                existing.rows[0].id,

                ...(practice ? [
                    contest.winnerPolicy,
                    contest.minimumParticipants,
                    contest.maxPredictionErrorBps,
                    contest.maxPaidWinners
                ] : [])
                ]
        );
                await audit(
                    client,
                    adminUserId,
                    "CONTEST_UPDATED",
                    existing.rows[0].id,
                    {
                        publicId,
                        ...(practice ? {
                            winnerPolicy: contest.winnerPolicy,
                            minimumParticipants: contest.minimumParticipants,
                            maxPredictionErrorBps: contest.maxPredictionErrorBps,
                            maxPaidWinners: contest.maxPaidWinners,
                            prizeDistribution: contest.prizeDistribution
                        } : {})
                    }
                );
        await client.query("COMMIT");
        return { publicId, status: existing.rows[0].status };
        } catch (error) {
            await client.query("ROLLBACK");

            if (practice && isPracticeConfigurationDuplicate(error)) {
                throw operationalError(
                    409,
                    "Another contest with the same configuration already exists."
                );
            }

            throw error;
        }finally {
                client.release();
            }
}

function calculateWinnerRewards(entries, finalValue, prizePoolCredits, prizeDistribution) {
    return calculateRankRewards(entries, finalValue, prizePoolCredits, prizeDistribution)
        .map((result) => ({ ...result, rewardCredits: Number(result.reward) }));
}

async function settleLockedContest({ client, contest, publicId, finalValue, settlementNotes, notificationPrefix = "" }) {
    const demoCurrency = await client.query('SELECT entry_atomic::text, prize_pool_atomic::text FROM demo_usdt_contests WHERE contest_id=$1', [contest.id]);
    const entriesResult = await client.query(
        `SELECT id, user_id, entry_credits, prediction_value
         FROM demo_contest_entries WHERE contest_id=$1 AND status='ACTIVE'
         ORDER BY joined_at ASC FOR UPDATE`, [contest.id]
    );
    const rewards = calculateWinnerRewards(entriesResult.rows, finalValue, contest.prize_pool_credits, contest.prize_distribution);
    const winnerCount = rewards.filter((reward) => reward.isWinner).length;
    const demoRewards = demoCurrency.rowCount
        ? calculateRankRewards(entriesResult.rows, finalValue, demoCurrency.rows[0].prize_pool_atomic, contest.prize_distribution)
        : [];
    const demoRewardByEntryId = new Map(demoRewards.map((reward) => [reward.entry.id, reward.reward.toString()]));
    const totalRewardCredits = rewards.reduce((total, reward) => total + reward.rewardCredits, 0);

    for (const { entry, rank, isWinner, rewardCredits } of rewards) {
        const demoReward = demoCurrency.rowCount ? (demoRewardByEntryId.get(entry.id) || '0') : '0';
        await client.query(
            "UPDATE demo_contest_entries SET status=$1,reward_credits=$2,settlement_rank=$3,settled_at=NOW() WHERE id=$4",
            [isWinner ? "WON" : "LOST", rewardCredits, rank, entry.id]
        );
        if (demoCurrency.rowCount) {
            await settleDemoUsdtEntry(client, { userId: entry.user_id, contestId: contest.id, entryId: entry.id, entryAtomic: demoCurrency.rows[0].entry_atomic, rewardAtomic: demoReward });
        } else await client.query(
            `UPDATE demo_credit_accounts SET reserved_credits=reserved_credits-$1,
             available_credits=available_credits+$2,updated_at=NOW() WHERE user_id=$3`,
            [entry.entry_credits, rewardCredits, entry.user_id]
        );
        if (!demoCurrency.rowCount && rewardCredits > 0) {
            await client.query(
                `INSERT INTO demo_credit_activity (user_id,entry_id,activity_type,amount_credits)
                 VALUES ($1,$2,'CONTEST_REWARD',$3)`, [entry.user_id, entry.id, rewardCredits]
            );
        }
        await createNotification(client, {
            userId: entry.user_id,
            type: isWinner ? "CONTEST_WON" : "CONTEST_LOST",
            title: isWinner ? "Contest result: You won" : "Contest result: Not this time",
            message: isWinner
                ? demoCurrency.rowCount ? `${notificationPrefix}Your reward is ${atomicToDemoUsdt(demoReward)} Demo USDT.` : `${notificationPrefix}${contest.prize_pool_credits} demo-credit pool was settled. Your reward is ${rewardCredits} credits.`
                : `${notificationPrefix}Your contest prediction has been settled.`,
            metadata: { publicId, rank, rewardCredits, closingValue: finalValue, environment: "DEMO_ONLY" },
        });
    }

    await client.query(
        `UPDATE demo_dashboard_contests SET status='SETTLED',settled_at=NOW(),settlement_value=$1,
         settlement_notes=$2,updated_at=NOW() WHERE id=$3`,
        [finalValue, String(settlementNotes || "").trim() || null, contest.id]
    );
    if (totalRewardCredits > 0) {
        await client.query(
            `UPDATE demo_dashboard_metrics
             SET paid_out_credits=paid_out_credits+$1, updated_at=NOW()
             WHERE singleton=TRUE`,
            [totalRewardCredits]
        );
    }

    return { winnerCount, totalRewardCredits };
}

// Caller owns the transaction and holds the contest row lock.
async function settleLockedPracticeContest({
    client,
    contest,
    publicId,
    finalValue,
    settlementNotes,
    settlementSource = null
}) {
    const entries = await client.query(
        `SELECT id, user_id, status,
                prediction_value::text, joined_at
         FROM practice.contest_entries
         WHERE contest_id = $1
         ORDER BY user_id, id
         FOR UPDATE`,
        [contest.id]
    );

    if (
        entries.rows.length !== Number(contest.player_count) ||
        entries.rows.some(entry => entry.status !== 'ACTIVE')
    ) {
        throw operationalError(
            409,
            "Practice contest participant state is inconsistent"
        );
    }

    const policy = contest.winner_policy;

    if (
        policy !== 'LEGACY_CLOSEST_V1' &&
        policy !== 'ACCURACY_HYBRID_V2'
    ) {
        throw operationalError(
            409,
            "Unsupported Practice winner policy"
        );
    }

    const isHybrid = policy === 'ACCURACY_HYBRID_V2';

    const pool = BigInt(contest.prize_pool_atomic);

    let rewards;
    let hybridResult = null;

    if (isHybrid) {
        hybridResult = calculatePracticeHybridRewards(
            entries.rows,
            finalValue,
            contest.prize_pool_atomic,
            contest.prize_distribution,
            {
                minimumParticipants:
                    contest.minimum_participants,

                maxPredictionErrorBps:
                    contest.max_prediction_error_bps,

                maxPaidWinners:
                    contest.max_paid_winners
            }
        );

        rewards = hybridResult.rewards;

    } else {
        rewards = calculatePracticeRankRewards(
            entries.rows,
            finalValue,
            contest.prize_pool_atomic,
            contest.prize_distribution
        );
    }

    const total = rewards.reduce(
        (sum, result) => sum + result.reward,
        0n
    );

    if (isHybrid) {
        if (
            total < 0n ||
            total > pool ||
            total !== hybridResult.distributedPrize ||
            total + hybridResult.unallocatedPrize !== pool
        ) {
            throw operationalError(
                409,
                "Hybrid prize allocation is inconsistent"
            );
        }

        if (
            hybridResult.eligibleCount === 0 &&
            total !== 0n
        ) {
            throw operationalError(
                409,
                "Ineligible entries cannot receive rewards"
            );
        }

        if (
            hybridResult.eligibleCount === 1 &&
            (
                total <= 0n ||
                total >= pool ||
                hybridResult.paidWinnerCount !== 1
            )
        ) {
            throw operationalError(
                409,
                "Single winner allocation is inconsistent"
            );
        }

        if (
            hybridResult.eligibleCount > 1 &&
            (
                total !== pool ||
                hybridResult.paidWinnerCount < 2
            )
        ) {
            throw operationalError(
                409,
                "Full prize redistribution is inconsistent"
            );
        }

        if (
            rewards.some(
                result =>
                    !result.eligible &&
                    result.reward > 0n
            )
        ) {
            throw operationalError(
                409,
                "Ineligible entry received a reward"
            );
        }

    } else {
        const expectedTotal =
            entries.rows.length ? pool : 0n;

        if (total !== expectedTotal) {
            throw operationalError(
                409,
                "Practice prize allocation is inconsistent"
            );
        }
    }

    // Preserve original user-ID order for wallet locks.
    for (const result of rewards) {
        const {
            entry,
            rank,
            reward,
            isWinner
        } = result;

        const updated = isHybrid
            ? await client.query(
                `UPDATE practice.contest_entries
                 SET status = $1,
                     reward_atomic = $2,
                     settlement_rank = $3,
                     settled_at = NOW(),
                     prediction_error = $6,
                     winner_eligible = $7
                 WHERE id = $4
                   AND contest_id = $5
                   AND status = 'ACTIVE'
                 RETURNING id`,
                [
                    isWinner ? 'WON' : 'LOST',
                    reward.toString(),
                    rank,
                    entry.id,
                    contest.id,
                    result.predictionError,
                    result.eligible
                ]
            )
            : await client.query(
                `UPDATE practice.contest_entries
                 SET status=$1,
                     reward_atomic=$2,
                     settlement_rank=$3,
                     settled_at=NOW()
                 WHERE id=$4
                   AND contest_id=$5
                   AND status='ACTIVE'
                 RETURNING id`,
                [
                    isWinner ? 'WON' : 'LOST',
                    reward.toString(),
                    rank,
                    entry.id,
                    contest.id
                ]
            );

        if (updated.rowCount !== 1) {
            throw operationalError(
                409,
                "Practice entry already finalized"
            );
        }

        const walletResult = await settlePracticeEntry(
            client,
            {
                userId: entry.user_id,
                contestId: contest.id,
                entryId: entry.id
            }
        );

        if (!walletResult.settlementPerformed) {
            throw operationalError(
                409,
                "Practice entry already settled"
            );
        }

        const exactReward = formatAtomicUsdt(reward);

        const displayReward = exactReward
            .replace(/0+$/, '')
            .replace(/\.$/, '');

        await createNotification(client, {
            userId: entry.user_id,

            type: isWinner
                ? 'CONTEST_WON'
                : 'CONTEST_LOST',

            title: isWinner
                ? 'Contest result: You won'
                : 'Contest result: Not this time',

            message: isWinner
                ? `Your reward is ${displayReward} Demo USDT.`
                : 'Your contest prediction has been settled.',

            metadata: {
                publicId,
                rank,
                rewardCredits: exactReward,
                closingValue: finalValue,
                environment: 'DEMO_ONLY',

                ...(isHybrid ? {
                    winnerPolicy: policy,
                    winnerEligible: result.eligible,
                    predictionError: result.predictionError
                } : {})
            }
        });
    }

    const updated = isHybrid
        ? await client.query(
            `UPDATE practice.contests
             SET status = 'SETTLED',
                 settled_at = NOW(),
                 settlement_value = $1,
                 settlement_notes = $2,
                 settlement_source =
                     COALESCE($3, settlement_source),
                 updated_at = NOW(),
                 eligible_player_count = $5,
                 paid_winner_count = $6,
                 distributed_prize_atomic = $7,
                 unallocated_prize_atomic = $8,
                 settlement_outcome = $9
             WHERE id = $4
               AND status = 'CLOSED'
             RETURNING id`,
            [
                finalValue,
                String(settlementNotes || '').trim() || null,
                settlementSource,
                contest.id,
                hybridResult.eligibleCount,
                hybridResult.paidWinnerCount,
                hybridResult.distributedPrize.toString(),
                hybridResult.unallocatedPrize.toString(),
                hybridResult.settlementOutcome
            ]
        )
        : await client.query(
            `UPDATE practice.contests
             SET status='SETTLED',
                 settled_at=NOW(),
                 settlement_value=$1,
                 settlement_notes=$2,
                 settlement_source=
                     COALESCE($3,settlement_source),
                 updated_at=NOW()
             WHERE id=$4
               AND status='CLOSED'
             RETURNING id`,
            [
                finalValue,
                String(settlementNotes || '').trim() || null,
                settlementSource,
                contest.id
            ]
        );

    if (updated.rowCount !== 1) {
        throw operationalError(
            409,
            "Practice contest already finalized"
        );
    }

    return {
        winnerCount: rewards.filter(
            result => result.isWinner
        ).length,

        totalRewardCredits: formatAtomicUsdt(total),

        ...(isHybrid ? {
            winnerPolicy: policy,

            eligiblePlayerCount:
                hybridResult.eligibleCount,

            paidWinnerCount:
                hybridResult.paidWinnerCount,

            distributedPrizeCredits:
                formatAtomicUsdt(
                    hybridResult.distributedPrize
                ),

            unallocatedPrizeCredits:
                formatAtomicUsdt(
                    hybridResult.unallocatedPrize
                ),

            settlementOutcome:
                hybridResult.settlementOutcome
        } : {})
    };
}

async function settleContest({
    adminUserId,
    publicId,
    closingValue,
    settlementNotes,
    settlementSource,
    sourceReference,
    marketValueVerified,
    practice = false,
}) {
    const finalValue = practice ? normalizePracticeSettlementValue(closingValue) : Number(closingValue);
    if (!practice && (!Number.isFinite(finalValue) || finalValue <= 0)) throw operationalError(400, "closingValue must be a positive number");
    const reason = typeof settlementNotes === "string"
    ? settlementNotes.trim()
    : "";

const source = typeof settlementSource === "string"
    ? settlementSource.trim()
    : "";

const reference = typeof sourceReference === "string"
    ? sourceReference.trim()
    : "";

if (practice) {
    if (!adminUserId) {
        throw operationalError(403, "Admin authorization required");
    }

    if (reason.length < 10 || reason.length > 1000) {
        throw operationalError(
            400,
            "Settlement reason must contain 10 to 1000 characters"
        );
    }

    if (!["NSE", "BSE", "DHAN", "OTHER"].includes(source)) {
        throw operationalError(
            400,
            "Valid market data source required"
        );
    }

    if (!reference || reference.length > 500) {
        throw operationalError(
            400,
            "Valid market data source reference required"
        );
    }

    if (marketValueVerified !== true) {
        throw operationalError(
            400,
            "Market value verification confirmation required"
        );
    }
}
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
            const contestResult = await client.query(
                practice
                    ? `SELECT id, status, prize_pool_atomic::text,
                            prize_distribution, player_count,
                            winner_policy,
                            minimum_participants,
                            max_prediction_error_bps,
                            max_paid_winners,
                            lifecycle_mode, closes_at,
                            (closes_at <= NOW()) AS target_reached
                    FROM practice.contests
                    WHERE public_id=$1
                    FOR UPDATE`
                    : `SELECT id, status, prize_pool_credits,
                            prize_distribution
                    FROM demo_dashboard_contests
                    WHERE public_id=$1
                    FOR UPDATE`,
                [publicId]
            );
        if (!contestResult.rowCount) throw operationalError(404, "Demo contest was not found");
        const contest = contestResult.rows[0];
        if (contest.status !== "CLOSED") throw operationalError(409, "Only CLOSED contests can be settled");

        if (
            practice &&
            contest.lifecycle_mode === "SCHEDULED" &&
            contest.target_reached !== true
        ) {
            throw operationalError(
                409,
                "Scheduled contest target time has not been reached"
            );
        }

      const settlement = await (
            practice
                ? settleLockedPracticeContest
                : settleLockedContest
        )({
            client,
            contest,
            publicId,
            finalValue,
            settlementNotes: practice
                ? `Manual settlement: ${reason}\nSource reference: ${reference}`
                : settlementNotes,
            settlementSource: practice ? source : null,
        });
await audit(
    client,
    adminUserId,
    "CONTEST_SETTLED",
    contest.id,
    {
        publicId,
        closingValue: finalValue,
        winnerCount: settlement.winnerCount,

        ...(practice ? {
            settlementMethod: "MANUAL",
            settlementSource: source,
            sourceReference: reference,
            settlementReason: reason,
            marketValueVerified: true,
            targetAt: contest.closes_at,
        } : {}),
    }
);


        if (practice) await client.query(
            `INSERT INTO practice.contest_lifecycle_events (contest_id,previous_status,next_status,trigger_source,actor_user_id)
             VALUES ($1,'CLOSED','SETTLED','ADMIN',$2)`, [contest.id, adminUserId]);
        await client.query("COMMIT");
        try { await notifyContestLifecycle(publicId, "SETTLED", { practice }); }
        catch (notificationError) { console.error(`[Notifications] Settlement notification skipped for ${publicId}:`, notificationError.message); }
        return { publicId, closingValue: finalValue, winnerCount: settlement.winnerCount, status: "SETTLED" };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function autoSettleScheduledContests({ practice = false } = {}) {
    const table = practice
        ? "practice.contests"
        : "demo_dashboard_contests";

    const candidates = await pool.query(
        practice
            ? `SELECT contest.public_id
               FROM practice.contests contest
               WHERE contest.lifecycle_mode = 'SCHEDULED'
                 AND contest.status = 'CLOSED'
               AND contest.closes_at <= NOW() - INTERVAL '2 minutes'
                AND contest.settlement_policy = 'YAHOO_TARGET_MINUTE_V1'
                 AND EXISTS (
                     SELECT 1
                     FROM market_settlement_observations observation
                     WHERE observation.instrument_id = contest.instrument_id
                       AND observation.exchange_at = contest.closes_at
                      AND observation.provider_key = 'yahoo-chart'
                        AND observation.observation_type = CASE
                            WHEN contest.contest_type = 'DAY_OPEN'
                                THEN 'DAILY_OPEN'
                            WHEN contest.contest_type IN (
                                'CLOSING', 'NEXT_DAY_CLOSE'
                            )
                                THEN 'DAILY_CLOSE'
                            ELSE 'MINUTE_OPEN'
                        END
                     GROUP BY observation.exchange_at
                     HAVING COUNT(DISTINCT observation.market_value) = 1
                        AND MAX(observation.received_at)
                            <= NOW() - INTERVAL '30 seconds'
                 )
               ORDER BY contest.closes_at ASC, contest.id ASC
               LIMIT 50`
            : `SELECT public_id FROM ${table}
               WHERE lifecycle_mode = 'SCHEDULED'
                 AND status = 'CLOSED'
               ORDER BY closes_at ASC
               LIMIT 50`
    );

    const settlements = [];

    for (const candidate of candidates.rows) {
        const client = await pool.connect();

        try {
            await client.query("BEGIN");

            const contestResult = await client.query(
                `SELECT id, public_id, status,
                    ${practice
                        ? `prize_pool_atomic::text,
                        player_count,
                        contest_type,
                        settlement_policy,
                        winner_policy,
                        minimum_participants,
                        max_prediction_error_bps,
                        max_paid_winners`
                        : "prize_pool_credits"},
                    prize_distribution, instrument_id, closes_at
                 FROM ${table}
                 WHERE public_id = $1
                   AND lifecycle_mode = 'SCHEDULED'
                 FOR UPDATE`,
                [candidate.public_id]
            );

            if (
                !contestResult.rowCount ||
                contestResult.rows[0].status !== "CLOSED"
            ) {
                await client.query("COMMIT");
                continue;
            }

            const contest = contestResult.rows[0];

            if (
                practice &&
                contest.settlement_policy !== "YAHOO_TARGET_MINUTE_V1"
            ) {
                await client.query("COMMIT");
                continue;
            }

         const observationType =
            contest.contest_type === "DAY_OPEN"
                ? "DAILY_OPEN"
                : ["CLOSING", "NEXT_DAY_CLOSE"].includes(
                    contest.contest_type
                )
                    ? "DAILY_CLOSE"
                    : "MINUTE_OPEN";

            const snapshotResult = practice
                ? await client.query(
                    `SELECT
                        MIN(market_value)::text AS value,
                        exchange_at AS observed_at,
                        MIN(provider_key) AS provider_key,
                        MIN(source_timestamp) AS source_timestamp
                     FROM market_settlement_observations
                     WHERE instrument_id = $1
                       AND exchange_at = $2::timestamptz
                       AND observation_type = $3
                       AND provider_key = 'yahoo-chart'
                     GROUP BY exchange_at
                     HAVING COUNT(DISTINCT market_value) = 1
                        AND MAX(received_at)
                            <= NOW() - INTERVAL '30 seconds'`,
                    [
                        contest.instrument_id,
                        contest.closes_at,
                        observationType,
                    ]
                )
                : await client.query(
                    `SELECT value::text AS value,
                            observed_at,
                            provider_key
                     FROM market_price_snapshots
                     WHERE instrument_id = $1
                       AND observed_at >= $2::timestamptz
                           - INTERVAL '10 minutes'
                       AND observed_at <= $2::timestamptz
                           + INTERVAL '10 minutes'
                     ORDER BY ABS(
                         EXTRACT(EPOCH FROM observed_at - $2::timestamptz)
                     ) ASC, observed_at DESC
                     LIMIT 1`,
                    [contest.instrument_id, contest.closes_at]
                );

            if (!snapshotResult.rowCount) {
                await client.query("COMMIT");
                continue;
            }

            const snapshot = snapshotResult.rows[0];

            const closingValue = practice
                ? normalizePracticeSettlementValue(snapshot.value)
                : Number(snapshot.value);

            if (
                !practice &&
                (!Number.isFinite(closingValue) || closingValue <= 0)
            ) {
                await client.query("COMMIT");
                continue;
            }

            const settlement = await (
                practice
                    ? settleLockedPracticeContest
                    : settleLockedContest
            )({
                client,
                contest,
                publicId: contest.public_id,
                finalValue: closingValue,

                settlementSource: practice
                    ? `Yahoo Finance (${observationType})`
                    : null,

                settlementNotes: practice
                    ? JSON.stringify({
                        method: "AUTOMATIC",
                        policy: contest.settlement_policy,
                        provider: snapshot.provider_key,
                        observationType,
                        targetAt: snapshot.observed_at.toISOString(),
                        sourceTimestamp: snapshot.source_timestamp,
                        settlementValue: closingValue,
                    })
                    : `Automatic demo settlement using ${snapshot.provider_key} snapshot observed near the scheduled closing time at ${snapshot.observed_at.toISOString()}. Not an official market close.`,
notificationPrefix: "Automatic demo settlement: ",
            });

            await client.query(
                `INSERT INTO ${
                    practice
                        ? "practice.contest_lifecycle_events"
                        : "demo_contest_lifecycle_events"
                }
                 (contest_id, previous_status, next_status, trigger_source)
                 VALUES ($1, 'CLOSED', 'SETTLED', 'SCHEDULER')`,
                [contest.id]
            );

            await client.query("COMMIT");

            settlements.push({
                publicId: contest.public_id,
                closingValue,
                winnerCount: settlement.winnerCount,
                totalRewardCredits: settlement.totalRewardCredits,
                status: "SETTLED",
            });

        } catch (error) {
            await client.query("ROLLBACK");

            console.error(
                `[ContestLifecycle] Automatic settlement skipped for ${candidate.public_id}:`,
                error.message
            );
        } finally {
            client.release();
        }
    }

    return { settlements };
}



function hasInsufficientPracticeParticipants(contest) {
    if (contest.winner_policy === 'LEGACY_CLOSEST_V1') {
        return false;
    }

    if (contest.winner_policy !== 'ACCURACY_HYBRID_V2') {
        throw operationalError(
            409,
            'Unsupported Practice winner policy'
        );
    }

    const minimum = contest.minimum_participants;
    const count = contest.player_count;

    if (
        !Number.isInteger(minimum) ||
        minimum < 2 ||
        !Number.isInteger(count) ||
        count < 0
    ) {
        throw operationalError(
            409,
            'Invalid Practice participation configuration'
        );
    }

    return count < minimum;
}


// Caller must own the transaction and contest row lock.
async function refundLockedPracticeContestEntries({
    client,
    contest,
    publicId,
    reason
}) {
    const entries = await client.query(
        `SELECT id,user_id,status,entry_atomic::text
         FROM practice.contest_entries
         WHERE contest_id=$1
         ORDER BY user_id,id
         FOR UPDATE`,
        [contest.id]
    );

    if (
        entries.rows.length !== Number(contest.player_count) ||
        entries.rows.some(entry => entry.status !== 'ACTIVE')
    ) {
        throw operationalError(
            409,
            'Inconsistent participant state'
        );
    }

    for (const entry of entries.rows) {
        const updated = await client.query(
            `UPDATE practice.contest_entries
             SET status='CANCELLED',
                 settled_at=NOW()
             WHERE id=$1
               AND status='ACTIVE'
             RETURNING id`,
            [entry.id]
        );

        if (updated.rowCount !== 1) {
            throw operationalError(
                409,
                'Entry already finalized'
            );
        }

        const refund = await refundPracticeEntry(client, {
            userId: entry.user_id,
            contestId: contest.id,
            entryId: entry.id
        });

        if (!refund.refundPerformed) {
            throw operationalError(
                409,
                'Entry already refunded'
            );
        }

        await createNotification(client, {
            userId: entry.user_id,
            type: 'CONTEST_CANCELLED',
            title: 'Contest cancelled',

            message: reason === 'INSUFFICIENT_PARTICIPANTS'
                ? 'The contest did not meet the minimum participation requirement. Your Demo USDT entry was fully refunded.'
                : 'Your Demo USDT entry was fully refunded.',

            metadata: {
                publicId,
                entryId: entry.id,
                refundAmount: formatAtomicUsdt(entry.entry_atomic),
                reason: reason || null
            },

            idempotencyKey: `practice:refund:${entry.id}`
        });
    }

    return {
        refundedParticipants: entries.rows.length
    };
}





async function changePracticeStatus({
    adminUserId,
    publicId,
    status,
    reason
}) {
    let next = String(status || '').toUpperCase();

    let cancellationReason =
        typeof reason === 'string' ? reason.trim() : '';

    if (!CONTEST_STATUSES.has(next) || next === 'SETTLED') {
        throw operationalError(
            400,
            'Invalid status; use settlement endpoint for SETTLED'
        );
    }

    if (next === 'CANCELLED' && !cancellationReason) {
        throw operationalError(
            400,
            'Cancellation reason required'
        );
    }

    const client = await pool.connect();

    let contest;
    let insufficientParticipants = false;

    try {
        await client.query('BEGIN');

        const result = await client.query(
            `SELECT id,status,lifecycle_mode,title,
                    opens_at,player_count,
                    winner_policy,minimum_participants
             FROM practice.contests
             WHERE public_id=$1
             FOR UPDATE`,
            [publicId]
        );

        if (!result.rowCount) {
            throw operationalError(
                404,
                'Practice contest not found'
            );
        }

        contest = result.rows[0];

        if (
            !TRANSITIONS[contest.status]?.has(next) ||
            (
                contest.lifecycle_mode === 'SCHEDULED' &&
                next !== 'CANCELLED'
            )
        ) {
            throw operationalError(
                409,
                'Invalid contest transition'
            );
        }

        // Minimum participation check before entering LIVE.
        if (
            next === 'LIVE' &&
            hasInsufficientPracticeParticipants(contest)
        ) {
            next = 'CANCELLED';
            cancellationReason = 'INSUFFICIENT_PARTICIPANTS';
            insufficientParticipants = true;
        }

        if (next === 'CANCELLED') {
            await refundLockedPracticeContestEntries({
                client,
                contest,
                publicId,
                reason: cancellationReason
            });
        }

        const updated = await client.query(
            `UPDATE practice.contests
             SET status=$1,
                 cancelled_at=CASE
                     WHEN $1='CANCELLED' THEN NOW()
                     ELSE cancelled_at
                 END,
                 cancelled_reason=CASE
                     WHEN $1='CANCELLED' THEN $2
                     ELSE cancelled_reason
                 END,
                 settlement_outcome=CASE
                     WHEN $5 THEN 'INSUFFICIENT_PARTICIPANTS'
                     ELSE settlement_outcome
                 END,
                 updated_at=NOW()
             WHERE id=$3 AND status=$4
             RETURNING id`,
            [
                next,
                cancellationReason || null,
                contest.id,
                contest.status,
                insufficientParticipants
            ]
        );

        if (updated.rowCount !== 1) {
            throw operationalError(
                409,
                'Contest already changed'
            );
        }

        await client.query(
            `INSERT INTO practice.contest_lifecycle_events
             (contest_id,previous_status,next_status,
              trigger_source,actor_user_id,reason)
             VALUES ($1,$2,$3,'ADMIN',$4,$5)`,
            [
                contest.id,
                contest.status,
                next,
                adminUserId,
                cancellationReason || null
            ]
        );

        await audit(
            client,
            adminUserId,
            `CONTEST_${next}`,
            contest.id,
            {
                publicId,
                previousStatus: contest.status,
                reason: cancellationReason || null
            }
        );

        if (next === 'SOON') {
            await notifyContestCreated(client, {
                publicId,
                title: contest.title,
                opensAt: contest.opens_at,
                practice: true
            });
        }

        await client.query('COMMIT');

    } catch (error) {
        await client.query('ROLLBACK');
        throw error;

    } finally {
        client.release();
    }

    try {
        await notifyContestLifecycle(
            publicId,
            next,
            { practice: true }
        );
    } catch (error) {
        console.error(
            '[Notifications] Practice transition notification skipped:',
            error.message
        );
    }

    return {
        publicId,
        previousStatus: contest.status,
        status: next,

        ...(insufficientParticipants ? {
            reason: 'INSUFFICIENT_PARTICIPANTS'
        } : {})
    };
}

async function changeContestStatus({ adminUserId, publicId, status, reason, settlementNotes, outcomes, practice = false }) {
    if (practice) return changePracticeStatus({ adminUserId, publicId, status, reason });
    const nextStatus = String(status || "").toUpperCase();
    if (!CONTEST_STATUSES.has(nextStatus)) throw operationalError(400, "Invalid contest status");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const contest = await client.query("SELECT id, status, lifecycle_mode, title, opens_at FROM demo_dashboard_contests WHERE public_id=$1 FOR UPDATE", [publicId]);
        if (!contest.rowCount) throw operationalError(404, "Demo contest was not found");
        const current = contest.rows[0].status;
        if (contest.rows[0].lifecycle_mode === "SCHEDULED") {
            throw operationalError(409, "Scheduled contests are advanced and settled automatically");
        }
        if (!TRANSITIONS[current].has(nextStatus)) throw operationalError(409, `Cannot move contest from ${current} to ${nextStatus}`);
        if (nextStatus === "SETTLED") throw operationalError(400, "Use the settlement endpoint with a closingValue");
        if (nextStatus === "CANCELLED" && !String(reason || "").trim()) throw operationalError(400, "A cancellation reason is required");

        if (nextStatus === "CANCELLED") {
            const demoCurrency = await client.query('SELECT entry_atomic::text FROM demo_usdt_contests WHERE contest_id=$1', [contest.rows[0].id]);
            const entries = await client.query(
                `UPDATE demo_contest_entries SET status='CANCELLED', settled_at=NOW()
                 WHERE contest_id=$1 AND status='ACTIVE' RETURNING id,user_id,entry_credits`, [contest.rows[0].id]
            );
            for (const entry of entries.rows) {
                if (demoCurrency.rowCount) {
                    await refundDemoUsdtEntry(client, { userId: entry.user_id, contestId: contest.rows[0].id, entryId: entry.id, entryAtomic: demoCurrency.rows[0].entry_atomic });
                    await createNotification(client, { userId: entry.user_id, type: "CONTEST_CANCELLED", title: "Contest cancelled", message: "Your Demo USDT entry was refunded.", metadata: { publicId, entryId: entry.id } });
                    continue;
                }
                await client.query(
                    `UPDATE demo_credit_accounts SET available_credits=available_credits+$1,
                     reserved_credits=reserved_credits-$1,updated_at=NOW() WHERE user_id=$2`,
                    [entry.entry_credits, entry.user_id]
                );
                await createNotification(client, { userId: entry.user_id, type: "CONTEST_CANCELLED", title: "Contest cancelled", message: `Your ${entry.entry_credits} demo credits were released.`, metadata: { publicId, entryId: entry.id } });
                await client.query(
                    `INSERT INTO demo_credit_activity (user_id,entry_id,activity_type,amount_credits)
                     VALUES ($1,$2,'CONTEST_RELEASED',$3)`, [entry.user_id, entry.id, entry.entry_credits]
                );
            }
        }
        await client.query(
            `UPDATE demo_dashboard_contests SET status=$1, cancelled_at=CASE WHEN $1='CANCELLED' THEN NOW() ELSE cancelled_at END,
             cancelled_reason=CASE WHEN $1='CANCELLED' THEN $2 ELSE cancelled_reason END,
             settled_at=CASE WHEN $1='SETTLED' THEN NOW() ELSE settled_at END,
             settlement_notes=CASE WHEN $1='SETTLED' THEN $3 ELSE settlement_notes END, updated_at=NOW()
             WHERE id=$4`, [nextStatus, String(reason || "").trim() || null, String(settlementNotes || "").trim() || null, contest.rows[0].id]
        );
        await audit(client, adminUserId, `CONTEST_${nextStatus}`, contest.rows[0].id, {
            publicId, previousStatus: current, reason: reason || null,
            outcomeCount: nextStatus === "SETTLED" ? outcomes.length : undefined,
        });
        await client.query("COMMIT");
        try {
            if (nextStatus === "SOON") {
                const notificationClient = await pool.connect();
                try {
                    await notificationClient.query("BEGIN");
                    await notifyContestCreated(notificationClient, {
                        publicId,
                        title: contest.rows[0].title,
                        opensAt: contest.rows[0].opens_at,
                    });
                    await notificationClient.query("COMMIT");
                } catch (notificationError) {
                    await notificationClient.query("ROLLBACK");
                    throw notificationError;
                } finally {
                    notificationClient.release();
                }
            } else if (["OPEN", "LIVE", "CLOSED"].includes(nextStatus)) {
                await notifyContestLifecycle(publicId, nextStatus);
            }
        } catch (notificationError) {
            // The contest transition is already durable; a delivery problem must not undo it.
            console.error(`[Notifications] Lifecycle notification skipped for ${publicId}:`, notificationError.message);
        }
        return { publicId, previousStatus: current, status: nextStatus };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function getContestEntries(publicId, { practice = false } = {}) {
    const result = await pool.query(
        practice ? `SELECT entry.id, entry.status, entry.entry_atomic::text AS entry_credits, entry.prediction_value, entry.reward_atomic::text AS reward_credits, entry.settlement_rank, entry.joined_at, users.mobile,
            TRUE AS is_demo_usdt,
            entry.reward_atomic::text AS demo_usdt_reward,
            entry.prediction_error::text AS prediction_error,
            entry.winner_eligible
         FROM practice.contest_entries entry
         JOIN practice.contests contest ON contest.id=entry.contest_id
         JOIN users ON users.id=entry.user_id
         WHERE contest.public_id=$1 ORDER BY entry.joined_at DESC` : `SELECT entry.id, entry.status, entry.entry_credits, entry.prediction_value, entry.reward_credits, entry.settlement_rank, entry.joined_at, users.mobile,
                EXISTS (SELECT 1 FROM demo_usdt_contests d WHERE d.contest_id=contest.id) AS is_demo_usdt,
                (SELECT (a.amount_atomic::numeric / 1000000)::text FROM demo_usdt_activity a WHERE a.entry_id=entry.id AND a.activity_type='REWARD') AS demo_usdt_reward
         FROM demo_contest_entries entry
         JOIN demo_dashboard_contests contest ON contest.id=entry.contest_id
         JOIN users ON users.id=entry.user_id
         WHERE contest.public_id=$1 ORDER BY entry.joined_at DESC`, [publicId]
    );
    return result.rows.map((row) => ({ ...row, ...(practice ? { entry_credits: formatAtomicUsdt(row.entry_credits), reward_credits: formatAtomicUsdt(row.reward_credits), demo_usdt_reward: formatAtomicUsdt(row.demo_usdt_reward) } : {}), mobile: `${row.mobile.slice(0, 2)}******${row.mobile.slice(-2)}` }));
}

async function getContestDetails(publicId, { practice = false } = {}) {
    const contestResult = await pool.query(
        practice ? `SELECT contest.public_id, contest.title, contest.question, contest.status, contest.lifecycle_mode, contest.contest_type,
                TRUE AS is_demo_usdt,
                contest.entry_atomic::text AS entry_credits,
                contest.prize_pool_atomic::text AS prize_pool_credits,
                contest.prize_distribution,
                contest.player_capacity,
                contest.winner_policy,
                contest.minimum_participants,
                contest.max_prediction_error_bps,
                contest.max_paid_winners,
                contest.eligible_player_count,
                contest.paid_winner_count,
                contest.distributed_prize_atomic::text,
                contest.unallocated_prize_atomic::text,
                contest.settlement_outcome,
                contest.cancelled_at,
                contest.cancelled_reason,
                (SELECT COUNT(*)::INTEGER FROM practice.contest_entries entry WHERE entry.contest_id=contest.id) AS player_count,
                contest.created_at, contest.opens_at, contest.live_at, contest.closes_at, contest.settled_at,
                contest.settlement_value::TEXT AS settlement_value, contest.settlement_source, contest.settlement_notes,
                instrument.code AS instrument_code, instrument.display_name AS instrument_name,
                snapshot.value::TEXT AS market_value, snapshot.change_percent::TEXT AS market_change_percent,
                snapshot.observed_at AS market_observed_at, snapshot.provider_key AS market_provider
         FROM practice.contests contest
         JOIN market_instruments instrument ON instrument.id=contest.instrument_id
         LEFT JOIN LATERAL (
            SELECT value, change_percent, observed_at, provider_key
            FROM market_price_snapshots
            WHERE instrument_id=contest.instrument_id
            ORDER BY observed_at DESC LIMIT 1
         ) snapshot ON TRUE
         WHERE contest.public_id=$1` : `SELECT contest.public_id, contest.title, contest.question, contest.status, contest.lifecycle_mode, contest.contest_type,
                EXISTS (SELECT 1 FROM demo_usdt_contests d WHERE d.contest_id=contest.id) AS is_demo_usdt,
                contest.entry_credits, contest.prize_pool_credits, contest.prize_distribution, contest.player_capacity,
                (SELECT COUNT(*)::INTEGER FROM demo_contest_entries entry WHERE entry.contest_id=contest.id) AS player_count,
                contest.created_at, contest.opens_at, contest.live_at, contest.closes_at, contest.settled_at,
                contest.settlement_value::TEXT AS settlement_value, contest.settlement_source, contest.settlement_notes,
                instrument.code AS instrument_code, instrument.display_name AS instrument_name,
                snapshot.value::TEXT AS market_value, snapshot.change_percent::TEXT AS market_change_percent,
                snapshot.observed_at AS market_observed_at, snapshot.provider_key AS market_provider
         FROM demo_dashboard_contests contest
         JOIN market_instruments instrument ON instrument.id=contest.instrument_id
         LEFT JOIN LATERAL (
            SELECT value, change_percent, observed_at, provider_key
            FROM market_price_snapshots
            WHERE instrument_id=contest.instrument_id
            ORDER BY observed_at DESC LIMIT 1
         ) snapshot ON TRUE
         WHERE contest.public_id=$1`,
        [publicId]
    );
    if (!contestResult.rowCount) throw operationalError(404, "Demo contest was not found");
    const timelineResult = await pool.query(
        practice ? `SELECT previous_status, next_status, trigger_source, occurred_at
         FROM practice.contest_lifecycle_events event
         JOIN practice.contests contest ON contest.id=event.contest_id
         WHERE contest.public_id=$1 ORDER BY occurred_at ASC` : `SELECT previous_status, next_status, trigger_source, occurred_at
         FROM demo_contest_lifecycle_events event
         JOIN demo_dashboard_contests contest ON contest.id=event.contest_id
         WHERE contest.public_id=$1 ORDER BY occurred_at ASC`,
        [publicId]
    );
    return { contest: practice ? formatPracticeContestRow(contestResult.rows[0]) : contestResult.rows[0], timeline: timelineResult.rows, entries: await getContestEntries(publicId, { practice }) };
}

module.exports = { autoSettleScheduledContests, calculateWinnerRewards, changeContestStatus, createBulkScheduledContests, createContest, getContestDetails, getContestEntries, listContests, settleContest, updateContest, validateContestInput, validatePracticeUsdtContestAmounts };




module.exports.hasInsufficientPracticeParticipants =
    hasInsufficientPracticeParticipants;

module.exports.refundLockedPracticeContestEntries =
    refundLockedPracticeContestEntries;
