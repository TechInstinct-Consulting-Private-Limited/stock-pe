const pool = require("../config/database");
const { createNotification } = require("./profile-notification.service");
const { reserveDemoUsdt } = require('./demo-usdt.service');
const { ensurePracticeWallet, reservePracticeEntry, formatAtomicUsdt } = require('./practice/wallet.service');

async function withTransaction(work) {
    const client = await pool.connect();
    try { await client.query("BEGIN"); const result = await work(client); await client.query("COMMIT"); return result; }
    catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
}

function operationalError(statusCode, message) {
    const error = new Error(message); error.statusCode = statusCode; error.isOperational = true; return error;
}

async function ensureAccount(client, userId) {
    const result = await client.query(
        `INSERT INTO demo_credit_accounts (user_id) VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
         RETURNING available_credits, reserved_credits`, [userId]
    );
    return result.rows[0];
}

async function getDemoCreditBalance({ userId }) {
    await pool.query(
        "INSERT INTO demo_credit_accounts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
        [userId]
    );
    const result = await pool.query(
        "SELECT available_credits, reserved_credits FROM demo_credit_accounts WHERE user_id = $1",
        [userId]
    );
    const account = result.rows[0];
    return {
        availableCredits: Number(account.available_credits),
        reservedCredits: Number(account.reserved_credits),
    };
}

function normalizePredictionValue(value) {
    if (value === undefined || value === null || value === "") return null;
    const predictionValue = Number(value);
    if (!Number.isFinite(predictionValue) || predictionValue <= 0) {
        throw operationalError(400, "predictionValue must be a positive number");
    }
    return Math.round(predictionValue * 10000) / 10000;
}

function normalizePracticePrediction(value) {
    if (typeof value !== "string" && typeof value !== "number") throw operationalError(400, "A prediction is required");
    const text = String(value).trim();
    if (!/^\d{1,16}(?:\.\d{1,4})?$/.test(text) || !/[1-9]/.test(text)) {
        throw operationalError(400, "predictionValue must be positive with up to 4 decimal places");
    }
    return text;
}

async function joinPracticeLocked(client, { userId, publicId, predictionValue }) {
    const contest = await client.query(
        `SELECT id, title, entry_atomic::text, status, player_capacity, player_count,
                (opens_at > clock_timestamp()) AS not_started,
                (COALESCE(live_at, closes_at) <= clock_timestamp()) AS entry_deadline_passed
         FROM practice.contests WHERE public_id=$1 FOR UPDATE`, [publicId]);
    if (!contest.rowCount) throw operationalError(404, "Demo contest was not found");
    const row = contest.rows[0];
    if (row.status !== "OPEN" || row.not_started) throw operationalError(409, "This demo contest is not open for entry");
    if (row.entry_deadline_passed) throw operationalError(409, "The entry deadline has passed");
    const existing = await client.query("SELECT 1 FROM practice.contest_entries WHERE contest_id=$1 AND user_id=$2", [row.id, userId]);
    if (existing.rowCount) throw operationalError(409, "You have already joined this demo contest");
    const entries = await client.query("SELECT COUNT(*)::integer AS count FROM practice.contest_entries WHERE contest_id=$1", [row.id]);
    if (Number(entries.rows[0].count) !== Number(row.player_count)) throw operationalError(409, "Contest participant count is inconsistent");
    if (Number(row.player_count) >= Number(row.player_capacity)) throw operationalError(409, "This demo contest is full");
    const entry = await client.query(
        `INSERT INTO practice.contest_entries (contest_id,user_id,entry_atomic,prediction_value)
         VALUES ($1,$2,$3,$4) ON CONFLICT (contest_id,user_id) DO NOTHING
         RETURNING id,status,joined_at,prediction_value`, [row.id,userId,row.entry_atomic,predictionValue]);
    if (!entry.rowCount) throw operationalError(409, "You have already joined this demo contest");
    await ensurePracticeWallet(client, userId);
    await reservePracticeEntry(client, { userId, contestId: row.id, entryId: entry.rows[0].id });
    const updated = await client.query(
        `UPDATE practice.contests SET player_count=player_count+1,updated_at=NOW()
         WHERE id=$1 AND player_count < player_capacity AND status='OPEN'
           AND COALESCE(live_at,closes_at)>clock_timestamp() RETURNING id`, [row.id]);
    if (!updated.rowCount) throw operationalError(409, "The entry deadline has passed or contest is full");
    await createNotification(client, { userId, type: "CONTEST_JOINED", title: "Prediction submitted", message: `Your prediction for ${row.title} is active.`, metadata: { contestId: publicId, entryId: entry.rows[0].id } });
    return { entry: { id: entry.rows[0].id, contestId: publicId, contestTitle: row.title, status: entry.rows[0].status, entryCredits: formatAtomicUsdt(row.entry_atomic), predictionValue: entry.rows[0].prediction_value, joinedAt: entry.rows[0].joined_at } };
}

    async function joinDemoContest({
        userId,
        publicId,
        predictionValue,
        requireDemoUsdt = false,
        practice = false,
    }) {
    if (practice) {
        const normalized = normalizePracticePrediction(predictionValue);
        return withTransaction(client => joinPracticeLocked(client, { userId, publicId, predictionValue: normalized }));
    }
    const normalizedPredictionValue = normalizePredictionValue(predictionValue);
    return withTransaction(async (client) => {
        const contest = await client.query(
            `SELECT id, title, entry_credits, status, player_capacity,
                    (COALESCE(live_at, closes_at) <= NOW()) AS entry_deadline_passed
             FROM demo_dashboard_contests
             WHERE public_id = $1 FOR UPDATE`, [publicId]
        );
        if (!contest.rowCount) throw operationalError(404, "Demo contest was not found");
                const row = contest.rows[0];

                const currency = await client.query(
                    `SELECT entry_atomic::text
                    FROM demo_usdt_contests
                    WHERE contest_id = $1
                    FOR SHARE`,
                    [row.id]
                );

                if (requireDemoUsdt && !currency.rowCount) {
                    throw operationalError(
                        404,
                        "Demo contest was not found"
                    );
                }

                if (row.status !== "OPEN") {
                    throw operationalError(
                        409,
                        "This demo contest is not open for entry"
                    );
                }

                if (row.entry_deadline_passed) {
                    throw operationalError(
                        409,
                        "The entry deadline has passed"
                    );
                }

                const entries = await client.query(
                    "SELECT COUNT(*)::INTEGER AS count FROM demo_contest_entries WHERE contest_id = $1",
                    [row.id]
                );

                if (entries.rows[0].count >= row.player_capacity) {
                    throw operationalError(
                        409,
                        "This demo contest is full"
                    );
                }

                if (currency.rowCount && normalizedPredictionValue === null) {
                    throw operationalError(
                        400,
                        "A prediction is required"
                    );
                }
        if (!currency.rowCount) {
            const account = await ensureAccount(client, userId);
            if (account.available_credits < row.entry_credits) throw operationalError(409, "Insufficient demo credits");
        }
        const entry = await client.query(
            `INSERT INTO demo_contest_entries (contest_id, user_id, entry_credits, prediction_value)
             VALUES ($1, $2, $3, $4) ON CONFLICT (contest_id, user_id) DO NOTHING
             RETURNING id, status, joined_at, prediction_value`,
            [row.id, userId, row.entry_credits, normalizedPredictionValue]
        );
        if (!entry.rowCount) throw operationalError(409, "You have already joined this demo contest");
        if (currency.rowCount) {
            await reserveDemoUsdt(client, { userId, contestId: row.id, entryId: entry.rows[0].id, amountAtomic: currency.rows[0].entry_atomic });
        } else {
        await client.query(
            `UPDATE demo_credit_accounts SET available_credits = available_credits - $1,
             reserved_credits = reserved_credits + $1, updated_at = NOW() WHERE user_id = $2`, [row.entry_credits, userId]
        );
        await client.query(
            `INSERT INTO demo_credit_activity (user_id, entry_id, activity_type, amount_credits)
             VALUES ($1, $2, 'CONTEST_RESERVED', $3)`, [userId, entry.rows[0].id, row.entry_credits]
        );
        }
        await createNotification(client, { userId, type: "CONTEST_JOINED", title: "Prediction submitted", message: `Your prediction for ${row.title} is active.`, metadata: { contestId: publicId, entryId: entry.rows[0].id } });
        return { entry: { id: entry.rows[0].id, contestId: publicId, contestTitle: row.title, status: entry.rows[0].status, entryCredits: row.entry_credits, predictionValue: entry.rows[0].prediction_value, joinedAt: entry.rows[0].joined_at } };
    });
}

async function getMyDemoContests({ userId, status = "ALL", practice = false }) {
    const requested = String(status).toUpperCase();
    if (practice) {
        if (!["ALL", "ACTIVE", "WON", "LOST", "CANCELLED"].includes(requested)) throw operationalError(400, "Invalid contest status");
        const values = requested === "ALL" ? [userId] : [userId, requested];
        const clause = requested === "ALL" ? "" : "AND entry.status = $2";
        const result = await pool.query(
            `SELECT entry.id, entry.status, entry.entry_atomic::text AS entry_credits,
                    entry.prediction_value,
                    entry.reward_atomic::text AS reward_credits,
                    entry.prediction_error::text AS prediction_error,
                    entry.winner_eligible,
                    entry.settlement_rank,
                    entry.joined_at,
                    entry.settled_at,
                    'DEMO_USDT' AS currency, contest.public_id, contest.title, contest.question,
                    contest.status AS contest_status, contest.contest_type, contest.opens_at,
                    contest.live_at, contest.closes_at, contest.settlement_value,
                    contest.settlement_source,
                    contest.winner_policy,
                    contest.minimum_participants,
                    contest.max_prediction_error_bps,
                    contest.max_paid_winners,
                    contest.settlement_outcome,
                    contest.eligible_player_count,
                    contest.paid_winner_count,
                    contest.distributed_prize_atomic::text AS distributed_prize_atomic,
                    contest.unallocated_prize_atomic::text AS unallocated_prize_atomic,
                    contest.cancelled_at,
                    contest.cancelled_reason,
                    instrument.code AS instrument_code,
                    instrument.display_name AS instrument_name,
                    snapshot.value::text AS current_price, snapshot.observed_at AS price_observed_at
             FROM practice.contest_entries entry
             JOIN practice.contests contest ON contest.id = entry.contest_id
             JOIN market_instruments instrument ON instrument.id = contest.instrument_id
             LEFT JOIN LATERAL (
                 SELECT value, observed_at
                 FROM market_price_snapshots
                 WHERE instrument_id = contest.instrument_id
                 ORDER BY observed_at DESC
                 LIMIT 1
             ) snapshot ON TRUE
             WHERE entry.user_id = $1 ${clause} ORDER BY entry.joined_at DESC, entry.id DESC`, values);
        return { status: requested, entries: result.rows.map(row => ({ ...row,
            entry_credits: formatAtomicUsdt(row.entry_credits),
            reward_credits: formatAtomicUsdt(row.reward_credits),
            demo_usdt_reward: formatAtomicUsdt(row.reward_credits) })) };
    }
    if (!["ALL", "ACTIVE", "WON", "LOST"].includes(requested)) throw operationalError(400, "status must be ALL, ACTIVE, WON, or LOST");
    const values = requested === "ALL" ? [userId] : [userId, requested];
    const clause = requested === "ALL" ? "" : "AND entry.status = $2";
    const result = await pool.query(
        `SELECT entry.id, entry.status, entry.entry_credits, entry.prediction_value, entry.reward_credits, entry.settlement_rank, entry.joined_at, entry.settled_at,
                CASE WHEN demo.contest_id IS NULL THEN 'DEMO_CREDITS' ELSE 'DEMO_USDT' END AS currency,
                COALESCE((SELECT (a.amount_atomic::numeric / 1000000)::text FROM demo_usdt_activity a
                    WHERE a.entry_id=entry.id AND a.activity_type='REWARD'), '0') AS demo_usdt_reward,
                contest.public_id, contest.title, contest.settlement_value
         FROM demo_contest_entries entry JOIN demo_dashboard_contests contest ON contest.id = entry.contest_id
         LEFT JOIN demo_usdt_contests demo ON demo.contest_id=contest.id
         WHERE entry.user_id = $1 ${clause} ORDER BY entry.joined_at DESC`, values
    );
    return { status: requested, entries: result.rows };
}

module.exports = { getDemoCreditBalance, getMyDemoContests, joinDemoContest };
