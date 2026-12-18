"use strict";

const { toAtomicUsdt } = require("../../utils/usdt-amount");

const MAX_BIGINT = 9223372036854775807n;

function formatAtomicUsdt(value) {
    const atomic = BigInt(value);
    const negative = atomic < 0n;
    const absolute = negative ? -atomic : atomic;
    const whole = absolute / 1000000n;
    const fraction = String(absolute % 1000000n).padStart(6, "0");

    return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function normalizePaginationValue(value, fallback, maximum, label) {
    if (value === undefined) return fallback;

    const normalized = typeof value === "number" ? String(value) : String(value).trim();
    if (!/^\d+$/.test(normalized)) {
        throw new Error(`${label} must be a positive integer`);
    }

    const parsed = Number(normalized);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
        throw new Error(`${label} must be between 1 and ${maximum}`);
    }

    return parsed;
}

function normalizeTransactionPagination(options = {}) {
    const page = normalizePaginationValue(options.page, 1, 10000, "page");
    const pageSize = normalizePaginationValue(options.pageSize, 20, 100, "pageSize");

    return { page, pageSize, offset: (page - 1) * pageSize };
}

function getPracticeWelcomeAtomic(value = process.env.DEMO_USDT_STARTING_BALANCE || "100") {
    const atomic = toAtomicUsdt(value);

    if (atomic > MAX_BIGINT) {
        throw new Error("Practice welcome balance exceeds the supported limit");
    }

    return atomic.toString();
}

function practiceWelcomeIdempotencyKey(userId) {
    return `practice-wallet-welcome:${userId}`;
}

function practiceEntryReservationIdempotencyKey(entryId) {
    return `practice-entry-reserved:${entryId}`;
}

function operationalError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.isOperational = true;
    return error;
}

function parseStoredAtomic(value, label) {
    try {
        const atomic = BigInt(value);
        if (atomic <= 0n || atomic > MAX_BIGINT) {
            throw new Error("out of range");
        }
        return atomic;
    } catch {
        throw operationalError(409, `${label} is invalid`);
    }
}

function parseStoredNonNegativeAtomic(value, label) {
    try {
        const atomic = BigInt(value);
        if (atomic < 0n || atomic > MAX_BIGINT) {
            throw new Error("out of range");
        }
        return atomic;
    } catch {
        throw operationalError(409, `${label} is invalid`);
    }
}

// The caller owns the transaction. Do not add BEGIN/COMMIT here: wallet
// creation, funding, and any caller operation must succeed or roll back together.
async function ensurePracticeWallet(client, userId) {
    const welcomeAtomic = getPracticeWelcomeAtomic();
    const inserted = await client.query(
        `INSERT INTO practice.wallets (user_id)
         VALUES ($1)
         ON CONFLICT (user_id) DO NOTHING
         RETURNING user_id`,
        [userId]
    );

    if (inserted.rowCount) {
        const welcome = await client.query(
            `INSERT INTO practice.wallet_transactions (
                user_id, transaction_type, amount_atomic,
                available_delta_atomic, reserved_delta_atomic, idempotency_key
             )
             VALUES ($1, 'WELCOME', $2, $2, 0, $3)
             ON CONFLICT (idempotency_key) DO NOTHING
             RETURNING id`,
            [userId, welcomeAtomic, practiceWelcomeIdempotencyKey(userId)]
        );

        if (!welcome.rowCount) {
            throw new Error("Practice wallet welcome funding invariant failed");
        }

        const funded = await client.query(
            `UPDATE practice.wallets
             SET available_atomic = available_atomic + $2::BIGINT,
                 updated_at = NOW()
             WHERE user_id = $1
             RETURNING available_atomic::text, reserved_atomic::text`,
            [userId, welcomeAtomic]
        );

        if (!funded.rowCount) {
            throw new Error("Practice wallet was not found after creation");
        }

        return funded.rows[0];
    }

    const existing = await client.query(
        `SELECT available_atomic::text, reserved_atomic::text
         FROM practice.wallets
         WHERE user_id = $1`,
        [userId]
    );

    if (!existing.rowCount) {
        throw new Error("Practice wallet was not found after creation conflict");
    }

    return existing.rows[0];
}

async function getPracticeWalletBalance(client, userId) {
    const result = await client.query(
        `SELECT available_atomic::text, reserved_atomic::text
         FROM practice.wallets
         WHERE user_id = $1`,
        [userId]
    );

    if (!result.rowCount) return null;

    const { available_atomic: availableAtomic, reserved_atomic: reservedAtomic } = result.rows[0];
    const totalAtomic = BigInt(availableAtomic) + BigInt(reservedAtomic);

    return {
        currency: "DEMO_USDT",
        available: formatAtomicUsdt(availableAtomic),
        reserved: formatAtomicUsdt(reservedAtomic),
        total: formatAtomicUsdt(totalAtomic),
    };
}

async function getPracticeWalletTransactions(client, userId, options = {}) {
    const { page, pageSize, offset } = normalizeTransactionPagination(options);
    // The scoped CTE gives the count and page one statement snapshot. The LEFT
    // JOIN retains total_count when OFFSET places the requested page past the
    // last row.
    const result = await client.query(
        `WITH scoped_transactions AS MATERIALIZED (
             SELECT wallet_transaction.id,
                    wallet_transaction.transaction_type,
                    wallet_transaction.amount_atomic::text,
                    wallet_transaction.available_delta_atomic::text,
                    wallet_transaction.reserved_delta_atomic::text,
                    wallet_transaction.entry_id,
                    wallet_transaction.created_at,
                    contest.public_id AS contest_public_id,
                    contest.title AS contest_title
             FROM practice.wallet_transactions AS wallet_transaction
             LEFT JOIN practice.contests AS contest ON contest.id = wallet_transaction.contest_id
             WHERE wallet_transaction.user_id = $1
         ),
         scoped_total AS (
             SELECT COUNT(*)::INTEGER AS total_count
             FROM scoped_transactions
         ),
         paged_transactions AS (
             SELECT *
             FROM scoped_transactions
             ORDER BY created_at DESC, id DESC
             LIMIT $2 OFFSET $3
         )
         SELECT paged_transactions.*, scoped_total.total_count
         FROM scoped_total
         LEFT JOIN paged_transactions ON TRUE
         ORDER BY paged_transactions.created_at DESC NULLS LAST,
                  paged_transactions.id DESC NULLS LAST`,
        [userId, pageSize, offset]
    );
    const total = result.rowCount ? Number(result.rows[0].total_count) : 0;

    return {
        transactions: result.rows.filter((row) => row.id).map((row) => ({
            id: row.id,
            type: row.transaction_type,
            amount: formatAtomicUsdt(row.amount_atomic),
            availableDelta: formatAtomicUsdt(row.available_delta_atomic),
            reservedDelta: formatAtomicUsdt(row.reserved_delta_atomic),
            contest: row.contest_public_id
                ? { publicId: row.contest_public_id, title: row.contest_title }
                : null,
            entryId: row.entry_id,
            createdAt: row.created_at,
        })),
        pagination: {
            page,
            pageSize,
            total,
            totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
    };
}

// Required lock order for future participation flows: contest, then entry,
// then wallet. This function begins after the caller has locked its contest.
async function reservePracticeEntry(client, { userId, contestId, entryId }) {
    const entryResult = await client.query(
        `SELECT id, contest_id, user_id, status, entry_atomic::text, settled_at
         FROM practice.contest_entries
         WHERE id = $1
         FOR UPDATE`,
        [entryId]
    );
    if (!entryResult.rowCount) {
        throw operationalError(404, "Practice contest entry was not found");
    }

    const entry = entryResult.rows[0];
    if (entry.user_id !== userId || entry.contest_id !== contestId) {
        throw operationalError(409, "Practice contest entry does not match the requested user or contest");
    }
    if (entry.status !== "ACTIVE" || entry.settled_at !== null) {
        throw operationalError(409, "Practice contest entry is not reservable");
    }

    const entryAtomic = parseStoredAtomic(entry.entry_atomic, "Practice contest entry amount");
    const walletResult = await client.query(
        `SELECT available_atomic::text, reserved_atomic::text
         FROM practice.wallets
         WHERE user_id = $1
         FOR UPDATE`,
        [userId]
    );
    if (!walletResult.rowCount) {
        throw operationalError(409, "Practice wallet is not initialized");
    }

    const wallet = walletResult.rows[0];
    const availableAtomic = BigInt(wallet.available_atomic);
    const reservedAtomic = BigInt(wallet.reserved_atomic);
    const idempotencyKey = practiceEntryReservationIdempotencyKey(entryId);
    const transactions = await client.query(
        `SELECT id, user_id, contest_id, entry_id, transaction_type,
                amount_atomic::text, available_delta_atomic::text,
                reserved_delta_atomic::text, idempotency_key
         FROM practice.wallet_transactions
         WHERE entry_id = $1
         FOR UPDATE`,
        [entryId]
    );
    const reservation = transactions.rows.find((transaction) => transaction.transaction_type === "ENTRY_RESERVED");
    const finalized = transactions.rows.find((transaction) => (
        transaction.transaction_type === "ENTRY_SETTLED"
        || transaction.transaction_type === "ENTRY_REFUNDED"
        || transaction.transaction_type === "REWARD_CREDITED"
    ));

    if (finalized) {
        throw operationalError(409, "Practice contest entry has already been finalized");
    }
    if (transactions.rows.length > (reservation ? 1 : 0)) {
        throw operationalError(409, "Practice contest entry has inconsistent wallet transactions");
    }
    if (reservation) {
        const expectedAmount = entryAtomic.toString();
        if (
            reservation.user_id !== userId
            || reservation.contest_id !== contestId
            || reservation.entry_id !== entryId
            || reservation.idempotency_key !== idempotencyKey
            || reservation.amount_atomic !== expectedAmount
            || reservation.available_delta_atomic !== (-entryAtomic).toString()
            || reservation.reserved_delta_atomic !== expectedAmount
        ) {
            throw operationalError(409, "Practice contest entry reservation is inconsistent");
        }

        return {
            availableAtomic: wallet.available_atomic,
            reservedAtomic: wallet.reserved_atomic,
            reservationPerformed: false,
        };
    }

    if (availableAtomic < entryAtomic) {
        throw operationalError(409, "Insufficient Practice wallet balance");
    }
    if (reservedAtomic < 0n || reservedAtomic > MAX_BIGINT - entryAtomic) {
        throw operationalError(409, "Practice wallet reserved balance exceeds the supported limit");
    }

    const updated = await client.query(
        `UPDATE practice.wallets
         SET available_atomic = available_atomic - $2::BIGINT,
             reserved_atomic = reserved_atomic + $2::BIGINT,
             updated_at = NOW()
         WHERE user_id = $1
           AND available_atomic >= $2::BIGINT
           AND reserved_atomic <= $3::BIGINT - $2::BIGINT
         RETURNING available_atomic::text, reserved_atomic::text`,
        [userId, entryAtomic.toString(), MAX_BIGINT.toString()]
    );
    if (!updated.rowCount) {
        throw operationalError(409, "Insufficient Practice wallet balance");
    }

    await client.query(
        `INSERT INTO practice.wallet_transactions (
            user_id, contest_id, entry_id, transaction_type, amount_atomic,
            available_delta_atomic, reserved_delta_atomic, idempotency_key
         )
         VALUES ($1, $2, $3, 'ENTRY_RESERVED', $4, -$4::BIGINT, $4, $5)`,
        [userId, contestId, entryId, entryAtomic.toString(), idempotencyKey]
    );

    return {
        availableAtomic: updated.rows[0].available_atomic,
        reservedAtomic: updated.rows[0].reserved_atomic,
        reservationPerformed: true,
    };
}

function assertMatchingEntryTransaction(transaction, expected) {
    if (
        transaction.user_id !== expected.userId
        || transaction.contest_id !== expected.contestId
        || transaction.entry_id !== expected.entryId
        || transaction.amount_atomic !== expected.amountAtomic
        || transaction.available_delta_atomic !== expected.availableDeltaAtomic
        || transaction.reserved_delta_atomic !== expected.reservedDeltaAtomic
        || transaction.idempotency_key !== expected.idempotencyKey
    ) {
        throw operationalError(409, "Practice contest entry wallet transaction is inconsistent");
    }
}

function requireSingleTransaction(transactions, type) {
    const matches = transactions.filter((transaction) => transaction.transaction_type === type);
    if (matches.length > 1) {
        throw operationalError(409, "Practice contest entry has duplicate wallet transactions");
    }
    return matches[0] || null;
}

// The caller must lock the contest first, set a WON or LOST entry outcome with
// reward_atomic and settled_at, then call this function to lock entry and wallet.
async function settlePracticeEntry(client, { userId, contestId, entryId }) {
    const entryResult = await client.query(
        `SELECT id, contest_id, user_id, status, entry_atomic::text,
                reward_atomic::text, settled_at
         FROM practice.contest_entries
         WHERE id = $1
         FOR UPDATE`,
        [entryId]
    );
    if (!entryResult.rowCount) {
        throw operationalError(404, "Practice contest entry was not found");
    }

    const entry = entryResult.rows[0];
    if (entry.user_id !== userId || entry.contest_id !== contestId) {
        throw operationalError(409, "Practice contest entry does not match the requested user or contest");
    }
    if (!['WON', 'LOST'].includes(entry.status)) {
        throw operationalError(409, "Practice contest entry outcome is not settled");
    }
    if (entry.settled_at === null || entry.settled_at === undefined) {
        throw operationalError(409, "Practice contest entry settlement timestamp is required");
    }

    const entryAtomic = parseStoredAtomic(entry.entry_atomic, "Practice contest entry amount");
    const rewardAtomic = parseStoredNonNegativeAtomic(entry.reward_atomic, "Practice contest entry reward");
    if ((entry.status === "WON" && rewardAtomic <= 0n) || (entry.status === "LOST" && rewardAtomic !== 0n)) {
        throw operationalError(409, "Practice contest entry outcome and reward are inconsistent");
    }

    const walletResult = await client.query(
        `SELECT available_atomic::text, reserved_atomic::text
         FROM practice.wallets
         WHERE user_id = $1
         FOR UPDATE`,
        [userId]
    );
    if (!walletResult.rowCount) {
        throw operationalError(409, "Practice wallet is not initialized");
    }

    const wallet = walletResult.rows[0];
    const availableAtomic = parseStoredNonNegativeAtomic(wallet.available_atomic, "Practice wallet available balance");
    const reservedAtomic = parseStoredNonNegativeAtomic(wallet.reserved_atomic, "Practice wallet reserved balance");
    const transactionsResult = await client.query(
        `SELECT id, user_id, contest_id, entry_id, transaction_type,
                amount_atomic::text, available_delta_atomic::text,
                reserved_delta_atomic::text, idempotency_key
         FROM practice.wallet_transactions
         WHERE entry_id = $1
         FOR UPDATE`,
        [entryId]
    );
    const transactions = transactionsResult.rows;
    const allowedTypes = new Set([
        "ENTRY_RESERVED",
        "ENTRY_SETTLED",
        "REWARD_CREDITED",
        "ENTRY_REFUNDED",
    ]);
    if (transactions.some((transaction) => !allowedTypes.has(transaction.transaction_type))) {
        throw operationalError(409, "Practice contest entry has inconsistent wallet transactions");
    }

    const reservation = requireSingleTransaction(transactions, "ENTRY_RESERVED");
    const settlement = requireSingleTransaction(transactions, "ENTRY_SETTLED");
    const reward = requireSingleTransaction(transactions, "REWARD_CREDITED");
    const refund = requireSingleTransaction(transactions, "ENTRY_REFUNDED");
    if (!reservation) {
        throw operationalError(409, "Practice contest entry reservation is missing");
    }

    const expectedAmount = entryAtomic.toString();
    assertMatchingEntryTransaction(reservation, {
        userId,
        contestId,
        entryId,
        amountAtomic: expectedAmount,
        availableDeltaAtomic: (-entryAtomic).toString(),
        reservedDeltaAtomic: expectedAmount,
        idempotencyKey: practiceEntryReservationIdempotencyKey(entryId),
    });
    if (refund) {
        assertMatchingEntryTransaction(refund, {
            userId,
            contestId,
            entryId,
            amountAtomic: expectedAmount,
            availableDeltaAtomic: expectedAmount,
            reservedDeltaAtomic: (-entryAtomic).toString(),
            idempotencyKey: `practice-entry-refunded:${entryId}`,
        });
        throw operationalError(409, "Practice contest entry has already been refunded");
    }

    if (settlement) {
        assertMatchingEntryTransaction(settlement, {
            userId,
            contestId,
            entryId,
            amountAtomic: expectedAmount,
            availableDeltaAtomic: "0",
            reservedDeltaAtomic: (-entryAtomic).toString(),
            idempotencyKey: `practice-entry-settled:${entryId}`,
        });
    }
    if (reward) {
        if (entry.status !== "WON") {
            throw operationalError(409, "Practice losing entry has an unexpected reward transaction");
        }
        const expectedReward = rewardAtomic.toString();
        assertMatchingEntryTransaction(reward, {
            userId,
            contestId,
            entryId,
            amountAtomic: expectedReward,
            availableDeltaAtomic: expectedReward,
            reservedDeltaAtomic: "0",
            idempotencyKey: `practice-entry-reward:${entryId}`,
        });
    }

    if (settlement && (entry.status === "LOST" || reward)) {
        return {
            availableAtomic: wallet.available_atomic,
            reservedAtomic: wallet.reserved_atomic,
            settlementPerformed: false,
        };
    }
    if (settlement || reward) {
        throw operationalError(409, "Practice contest entry has partial settlement history");
    }
    if (reservedAtomic < entryAtomic) {
        throw operationalError(409, "Practice wallet reservation is missing");
    }
    if (availableAtomic > MAX_BIGINT - rewardAtomic) {
        throw operationalError(409, "Practice wallet available balance exceeds the supported limit");
    }

    const updated = await client.query(
        `UPDATE practice.wallets
         SET available_atomic = available_atomic + $3::BIGINT,
             reserved_atomic = reserved_atomic - $2::BIGINT,
             updated_at = NOW()
         WHERE user_id = $1
           AND reserved_atomic >= $2::BIGINT
           AND available_atomic <= $4::BIGINT - $3::BIGINT
         RETURNING available_atomic::text, reserved_atomic::text`,
        [userId, entryAtomic.toString(), rewardAtomic.toString(), MAX_BIGINT.toString()]
    );
    if (!updated.rowCount) {
        throw operationalError(409, "Practice wallet reservation is missing");
    }

    await client.query(
        `INSERT INTO practice.wallet_transactions (
            user_id, contest_id, entry_id, transaction_type, amount_atomic,
            available_delta_atomic, reserved_delta_atomic, idempotency_key
         )
         VALUES ($1, $2, $3, 'ENTRY_SETTLED', $4, 0, -$4::BIGINT, $5)`,
        [userId, contestId, entryId, entryAtomic.toString(), `practice-entry-settled:${entryId}`]
    );
    if (entry.status === "WON") {
        await client.query(
            `INSERT INTO practice.wallet_transactions (
                user_id, contest_id, entry_id, transaction_type, amount_atomic,
                available_delta_atomic, reserved_delta_atomic, idempotency_key
             )
             VALUES ($1, $2, $3, 'REWARD_CREDITED', $4, $4, 0, $5)`,
            [userId, contestId, entryId, rewardAtomic.toString(), `practice-entry-reward:${entryId}`]
        );
    }

    return {
        availableAtomic: updated.rows[0].available_atomic,
        reservedAtomic: updated.rows[0].reserved_atomic,
        settlementPerformed: true,
    };
}

// The caller must lock the contest first, mark the entry CANCELLED with a
// settled_at value, then call this function to lock entry and wallet.
async function refundPracticeEntry(client, { userId, contestId, entryId }) {
    const entryResult = await client.query(
        `SELECT id, contest_id, user_id, status, entry_atomic::text,
                reward_atomic::text, settled_at
         FROM practice.contest_entries
         WHERE id = $1
         FOR UPDATE`,
        [entryId]
    );
    if (!entryResult.rowCount) {
        throw operationalError(404, "Practice contest entry was not found");
    }

    const entry = entryResult.rows[0];
    if (entry.user_id !== userId || entry.contest_id !== contestId) {
        throw operationalError(409, "Practice contest entry does not match the requested user or contest");
    }
    if (entry.status !== "CANCELLED" || entry.settled_at === null || entry.settled_at === undefined) {
        throw operationalError(409, "Practice contest entry is not refundable");
    }

    const entryAtomic = parseStoredAtomic(entry.entry_atomic, "Practice contest entry amount");
    const rewardAtomic = parseStoredNonNegativeAtomic(entry.reward_atomic, "Practice contest entry reward");
    if (rewardAtomic !== 0n) {
        throw operationalError(409, "Practice cancelled entry has an unexpected reward");
    }

    const walletResult = await client.query(
        `SELECT available_atomic::text, reserved_atomic::text
         FROM practice.wallets
         WHERE user_id = $1
         FOR UPDATE`,
        [userId]
    );
    if (!walletResult.rowCount) {
        throw operationalError(409, "Practice wallet is not initialized");
    }

    const wallet = walletResult.rows[0];
    const availableAtomic = parseStoredNonNegativeAtomic(wallet.available_atomic, "Practice wallet available balance");
    const reservedAtomic = parseStoredNonNegativeAtomic(wallet.reserved_atomic, "Practice wallet reserved balance");
    const transactionsResult = await client.query(
        `SELECT id, user_id, contest_id, entry_id, transaction_type,
                amount_atomic::text, available_delta_atomic::text,
                reserved_delta_atomic::text, idempotency_key
         FROM practice.wallet_transactions
         WHERE entry_id = $1
         FOR UPDATE`,
        [entryId]
    );
    const transactions = transactionsResult.rows;
    const allowedTypes = new Set([
        "ENTRY_RESERVED",
        "ENTRY_SETTLED",
        "REWARD_CREDITED",
        "ENTRY_REFUNDED",
    ]);
    if (transactions.some((transaction) => !allowedTypes.has(transaction.transaction_type))) {
        throw operationalError(409, "Practice contest entry has inconsistent wallet transactions");
    }

    const reservation = requireSingleTransaction(transactions, "ENTRY_RESERVED");
    const settlement = requireSingleTransaction(transactions, "ENTRY_SETTLED");
    const reward = requireSingleTransaction(transactions, "REWARD_CREDITED");
    const refund = requireSingleTransaction(transactions, "ENTRY_REFUNDED");
    if (!reservation) {
        throw operationalError(409, "Practice contest entry reservation is missing");
    }

    const expectedAmount = entryAtomic.toString();
    assertMatchingEntryTransaction(reservation, {
        userId,
        contestId,
        entryId,
        amountAtomic: expectedAmount,
        availableDeltaAtomic: (-entryAtomic).toString(),
        reservedDeltaAtomic: expectedAmount,
        idempotencyKey: practiceEntryReservationIdempotencyKey(entryId),
    });
    if (settlement || reward) {
        throw operationalError(409, "Practice contest entry has already been settled or rewarded");
    }
    if (refund) {
        assertMatchingEntryTransaction(refund, {
            userId,
            contestId,
            entryId,
            amountAtomic: expectedAmount,
            availableDeltaAtomic: expectedAmount,
            reservedDeltaAtomic: (-entryAtomic).toString(),
            idempotencyKey: `practice-entry-refunded:${entryId}`,
        });
        return {
            availableAtomic: wallet.available_atomic,
            reservedAtomic: wallet.reserved_atomic,
            refundPerformed: false,
        };
    }
    if (transactions.length !== 1) {
        throw operationalError(409, "Practice contest entry has inconsistent wallet transactions");
    }
    if (reservedAtomic < entryAtomic) {
        throw operationalError(409, "Practice wallet reservation is missing");
    }
    if (availableAtomic > MAX_BIGINT - entryAtomic) {
        throw operationalError(409, "Practice wallet available balance exceeds the supported limit");
    }

    const updated = await client.query(
        `UPDATE practice.wallets
         SET available_atomic = available_atomic + $2::BIGINT,
             reserved_atomic = reserved_atomic - $2::BIGINT,
             updated_at = NOW()
         WHERE user_id = $1
           AND reserved_atomic >= $2::BIGINT
           AND available_atomic <= $3::BIGINT - $2::BIGINT
         RETURNING available_atomic::text, reserved_atomic::text`,
        [userId, entryAtomic.toString(), MAX_BIGINT.toString()]
    );
    if (!updated.rowCount) {
        throw operationalError(409, "Practice wallet reservation is missing");
    }

    await client.query(
        `INSERT INTO practice.wallet_transactions (
            user_id, contest_id, entry_id, transaction_type, amount_atomic,
            available_delta_atomic, reserved_delta_atomic, idempotency_key
         )
         VALUES ($1, $2, $3, 'ENTRY_REFUNDED', $4, $4, -$4::BIGINT, $5)`,
        [userId, contestId, entryId, entryAtomic.toString(), `practice-entry-refunded:${entryId}`]
    );

    return {
        availableAtomic: updated.rows[0].available_atomic,
        reservedAtomic: updated.rows[0].reserved_atomic,
        refundPerformed: true,
    };
}

function atomicDifference(left, right) {
    return (BigInt(left) - BigInt(right)).toString();
}

function diagnosticIssue(issues, code, count = 1) {
    if (count > 0) issues.push({ code, count });
}

async function reconcilePracticeWallet(client, userId) {
    // One statement keeps wallet, transaction, and entry aggregates in the
    // same PostgreSQL snapshot. It is intentionally diagnostic and read-only.
    const result = await client.query(
        `WITH wallet AS (
             SELECT user_id, available_atomic, reserved_atomic
             FROM practice.wallets
             WHERE user_id = $1
         ),
         user_transactions AS MATERIALIZED (
             SELECT id, user_id, contest_id, entry_id, transaction_type,
                    amount_atomic, available_delta_atomic, reserved_delta_atomic,
                    idempotency_key
             FROM practice.wallet_transactions
             WHERE user_id = $1
         ),
         transaction_totals AS (
             SELECT
                 COALESCE(SUM(available_delta_atomic), 0)::text AS calculated_available_atomic,
                 COALESCE(SUM(reserved_delta_atomic), 0)::text AS calculated_reserved_atomic,
                 COUNT(*) FILTER (WHERE transaction_type = 'WELCOME')::integer AS welcome_count,
                 COUNT(*) FILTER (WHERE transaction_type = 'WELCOME' AND (
                     amount_atomic <= 0
                     OR available_delta_atomic <> amount_atomic
                     OR reserved_delta_atomic <> 0
                     OR contest_id IS NOT NULL
                     OR entry_id IS NOT NULL
                     OR idempotency_key <> 'practice-wallet-welcome:' || user_id::text
                 ))::integer AS invalid_welcome_count,
                 COUNT(*) FILTER (WHERE transaction_type <> 'WELCOME' AND (contest_id IS NULL OR entry_id IS NULL))::integer AS invalid_unscoped_transaction_count
             FROM user_transactions
         ),
         entry_transactions AS (
             SELECT
                 entry.id,
                 entry.status,
                 entry.entry_atomic,
                 entry.reward_atomic,
                 entry.settled_at,
                 COUNT(transaction.id) FILTER (WHERE transaction.transaction_type = 'ENTRY_RESERVED')::integer AS reservation_count,
                 MAX(transaction.amount_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_RESERVED') AS reservation_amount_atomic,
                 MAX(transaction.available_delta_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_RESERVED') AS reservation_available_delta_atomic,
                 MAX(transaction.reserved_delta_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_RESERVED') AS reservation_reserved_delta_atomic,
                 MAX(transaction.idempotency_key) FILTER (WHERE transaction.transaction_type = 'ENTRY_RESERVED') AS reservation_idempotency_key,
                 COUNT(transaction.id) FILTER (WHERE transaction.transaction_type = 'ENTRY_SETTLED')::integer AS settlement_count,
                 MAX(transaction.amount_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_SETTLED') AS settlement_amount_atomic,
                 MAX(transaction.available_delta_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_SETTLED') AS settlement_available_delta_atomic,
                 MAX(transaction.reserved_delta_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_SETTLED') AS settlement_reserved_delta_atomic,
                 MAX(transaction.idempotency_key) FILTER (WHERE transaction.transaction_type = 'ENTRY_SETTLED') AS settlement_idempotency_key,
                 COUNT(transaction.id) FILTER (WHERE transaction.transaction_type = 'REWARD_CREDITED')::integer AS reward_count,
                 MAX(transaction.amount_atomic) FILTER (WHERE transaction.transaction_type = 'REWARD_CREDITED') AS reward_amount_atomic,
                 MAX(transaction.available_delta_atomic) FILTER (WHERE transaction.transaction_type = 'REWARD_CREDITED') AS reward_available_delta_atomic,
                 MAX(transaction.reserved_delta_atomic) FILTER (WHERE transaction.transaction_type = 'REWARD_CREDITED') AS reward_reserved_delta_atomic,
                 MAX(transaction.idempotency_key) FILTER (WHERE transaction.transaction_type = 'REWARD_CREDITED') AS reward_idempotency_key,
                 COUNT(transaction.id) FILTER (WHERE transaction.transaction_type = 'ENTRY_REFUNDED')::integer AS refund_count,
                 MAX(transaction.amount_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_REFUNDED') AS refund_amount_atomic,
                 MAX(transaction.available_delta_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_REFUNDED') AS refund_available_delta_atomic,
                 MAX(transaction.reserved_delta_atomic) FILTER (WHERE transaction.transaction_type = 'ENTRY_REFUNDED') AS refund_reserved_delta_atomic,
                 MAX(transaction.idempotency_key) FILTER (WHERE transaction.transaction_type = 'ENTRY_REFUNDED') AS refund_idempotency_key,
                 COUNT(transaction.id)::integer AS entry_transaction_count
             FROM practice.contest_entries AS entry
             LEFT JOIN user_transactions AS transaction ON transaction.entry_id = entry.id
             WHERE entry.user_id = $1
             GROUP BY entry.id, entry.status, entry.entry_atomic, entry.reward_atomic, entry.settled_at
         ),
         entry_diagnostics AS (
             SELECT
                 COALESCE(SUM(entry_atomic) FILTER (WHERE status = 'ACTIVE'), 0)::text AS active_entry_atomic,
                 COUNT(*) FILTER (WHERE
                     reservation_count <> 1
                     OR reservation_amount_atomic <> entry_atomic
                     OR reservation_available_delta_atomic <> -entry_atomic
                     OR reservation_reserved_delta_atomic <> entry_atomic
                     OR reservation_idempotency_key <> 'practice-entry-reserved:' || id::text
                 )::integer AS invalid_reservation_count,
                 COUNT(*) FILTER (WHERE
                     (status IN ('WON', 'LOST') AND (
                         settlement_count <> 1
                         OR settlement_amount_atomic <> entry_atomic
                         OR settlement_available_delta_atomic <> 0
                         OR settlement_reserved_delta_atomic <> -entry_atomic
                         OR settlement_idempotency_key <> 'practice-entry-settled:' || id::text
                     ))
                     OR (status IN ('ACTIVE', 'CANCELLED') AND settlement_count <> 0)
                 )::integer AS invalid_settlement_count,
                 COUNT(*) FILTER (WHERE
                     (status = 'WON' AND (
                         reward_count <> 1
                         OR reward_amount_atomic <> reward_atomic
                         OR reward_available_delta_atomic <> reward_atomic
                         OR reward_reserved_delta_atomic <> 0
                         OR reward_idempotency_key <> 'practice-entry-reward:' || id::text
                     ))
                     OR (status <> 'WON' AND reward_count <> 0)
                 )::integer AS invalid_reward_count,
                 COUNT(*) FILTER (WHERE
                     (status = 'CANCELLED' AND (
                         refund_count <> 1
                         OR refund_amount_atomic <> entry_atomic
                         OR refund_available_delta_atomic <> entry_atomic
                         OR refund_reserved_delta_atomic <> -entry_atomic
                         OR refund_idempotency_key <> 'practice-entry-refunded:' || id::text
                     ))
                     OR (status <> 'CANCELLED' AND refund_count <> 0)
                 )::integer AS invalid_refund_count,
                 COUNT(*) FILTER (WHERE
                     (status = 'ACTIVE' AND (reward_atomic <> 0 OR settled_at IS NOT NULL))
                     OR (status = 'WON' AND (reward_atomic <= 0 OR settled_at IS NULL))
                     OR (status IN ('LOST', 'CANCELLED') AND (reward_atomic <> 0 OR settled_at IS NULL))
                 )::integer AS invalid_entry_outcome_count,
                 COUNT(*) FILTER (WHERE entry_transaction_count <> reservation_count + settlement_count + reward_count + refund_count)::integer AS invalid_entry_transaction_count
             FROM entry_transactions
         )
         SELECT
             wallet.user_id AS wallet_user_id,
             wallet.available_atomic::text AS stored_available_atomic,
             wallet.reserved_atomic::text AS stored_reserved_atomic,
             transaction_totals.calculated_available_atomic,
             transaction_totals.calculated_reserved_atomic,
             entry_diagnostics.active_entry_atomic,
             transaction_totals.welcome_count,
             transaction_totals.invalid_welcome_count,
             transaction_totals.invalid_unscoped_transaction_count,
             entry_diagnostics.invalid_reservation_count,
             entry_diagnostics.invalid_settlement_count,
             entry_diagnostics.invalid_reward_count,
             entry_diagnostics.invalid_refund_count,
             entry_diagnostics.invalid_entry_outcome_count,
             entry_diagnostics.invalid_entry_transaction_count
         FROM (SELECT 1) AS anchor
         LEFT JOIN wallet ON TRUE
         CROSS JOIN transaction_totals
         CROSS JOIN entry_diagnostics`,
        [userId]
    );
    const row = result.rows[0];
    if (!row || !row.wallet_user_id) {
        return {
            wallet: null,
            calculated: {
                availableAtomic: row?.calculated_available_atomic || "0",
                reservedAtomic: row?.calculated_reserved_atomic || "0",
                activeEntryReservedAtomic: row?.active_entry_atomic || "0",
            },
            differences: null,
            isReconciled: false,
            issues: [{ code: "MISSING_WALLET", count: 1 }],
        };
    }

    const stored = {
        availableAtomic: row.stored_available_atomic,
        reservedAtomic: row.stored_reserved_atomic,
    };
    const calculated = {
        availableAtomic: row.calculated_available_atomic,
        reservedAtomic: row.calculated_reserved_atomic,
        activeEntryReservedAtomic: row.active_entry_atomic,
    };
    const differences = {
        availableAtomic: atomicDifference(stored.availableAtomic, calculated.availableAtomic),
        reservedAtomic: atomicDifference(stored.reservedAtomic, calculated.reservedAtomic),
        activeEntryReservedAtomic: atomicDifference(stored.reservedAtomic, calculated.activeEntryReservedAtomic),
    };
    const issues = [];
    if (row.welcome_count !== 1 || row.invalid_welcome_count > 0) {
        diagnosticIssue(issues, "MISSING_OR_INVALID_WELCOME");
    }
    diagnosticIssue(issues, "INVALID_UNSCOPED_TRANSACTION", row.invalid_unscoped_transaction_count);
    diagnosticIssue(issues, "INVALID_ENTRY_RESERVATION", row.invalid_reservation_count);
    diagnosticIssue(issues, "INVALID_ENTRY_SETTLEMENT", row.invalid_settlement_count);
    diagnosticIssue(issues, "INVALID_ENTRY_REWARD", row.invalid_reward_count);
    diagnosticIssue(issues, "INVALID_ENTRY_REFUND", row.invalid_refund_count);
    diagnosticIssue(issues, "INVALID_ENTRY_OUTCOME", row.invalid_entry_outcome_count);
    diagnosticIssue(issues, "INVALID_ENTRY_TRANSACTION", row.invalid_entry_transaction_count);
    if (differences.availableAtomic !== "0") {
        diagnosticIssue(issues, "AVAILABLE_BALANCE_MISMATCH");
    }
    if (differences.reservedAtomic !== "0") {
        diagnosticIssue(issues, "RESERVED_BALANCE_MISMATCH");
    }
    if (differences.activeEntryReservedAtomic !== "0") {
        diagnosticIssue(issues, "ACTIVE_ENTRY_RESERVE_MISMATCH");
    }

    return {
        wallet: stored,
        calculated,
        differences,
        isReconciled: issues.length === 0,
        issues,
    };
}

module.exports = {
    MAX_BIGINT,
    ensurePracticeWallet,
    formatAtomicUsdt,
    getPracticeWalletBalance,
    getPracticeWalletTransactions,
    getPracticeWelcomeAtomic,
    normalizeTransactionPagination,
    practiceEntryReservationIdempotencyKey,
    practiceWelcomeIdempotencyKey,
    reservePracticeEntry,
    refundPracticeEntry,
    reconcilePracticeWallet,
    settlePracticeEntry,
};
