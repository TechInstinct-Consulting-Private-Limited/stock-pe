"use strict";

const WebError = require("../utils/web-error");
const { joinDemoContest } = require("../../services/demo-contest.service");
const { getDemoUsdtWallet } = require("../../services/demo-usdt.service");

const { ensurePracticeWallet, formatAtomicUsdt } = require("../../services/practice/wallet.service");

async function dedicatedWallet(userId) {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const row = await ensurePracticeWallet(client, userId);
    const wallet = { available: formatAtomicUsdt(row.available_atomic), reserved: formatAtomicUsdt(row.reserved_atomic) };
    await client.query("COMMIT");
    return wallet;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

const PUBLIC_ID = /^[a-z0-9][a-z0-9-]{2,79}$/i;

function pool() { return require("../../config/database"); }
function fail(status, code, message) { throw new WebError(status, code, message); }

async function practiceWallet(userId, { practice = false } = {}) {
    const wallet = await (practice ? dedicatedWallet(userId) : getDemoUsdtWallet(userId));

    return {
        mode: "practice",
        wallet: {
            currency: "DEMO_USDT",
            available: wallet.available,
            reserved: wallet.reserved,
        },
    };
}

async function contestRecord(publicId, userId, practice = false) {
  if (typeof publicId !== "string" || !PUBLIC_ID.test(publicId)) fail(400, "VALIDATION_ERROR", "Invalid contest identifier.");
  const result = await pool().query(practice ?
    `SELECT contest.id, contest.public_id, contest.status, contest.player_capacity,
            contest.live_at, contest.closes_at, contest.player_count AS players,
            contest.entry_atomic::text, (contest.opens_at > clock_timestamp()) AS not_started,
            (COALESCE(contest.live_at, contest.closes_at) <= clock_timestamp()) AS deadline_passed,
            (SELECT COUNT(*) FROM practice.contest_entries e WHERE e.contest_id=contest.id) AS actual_players,
            entry.id AS entry_id, entry.status AS entry_status,
            entry.prediction_value::text AS prediction_value, entry.joined_at
       FROM practice.contests contest
       LEFT JOIN practice.contest_entries entry ON entry.contest_id=contest.id AND entry.user_id=$2
       WHERE contest.public_id=$1 AND contest.status <> 'DRAFT' LIMIT 1` :
    `SELECT contest.id, contest.public_id, contest.status, contest.entry_credits,
            contest.player_capacity, contest.live_at, contest.closes_at,
            (SELECT COUNT(*)::INTEGER FROM demo_contest_entries entry WHERE entry.contest_id=contest.id) AS players,
            demo.entry_atomic::text AS entry_atomic,
            entry.id AS entry_id, entry.status AS entry_status,
            entry.prediction_value::text AS prediction_value, entry.joined_at
       FROM demo_dashboard_contests contest
       INNER JOIN demo_usdt_contests demo ON demo.contest_id=contest.id
       LEFT JOIN demo_contest_entries entry ON entry.contest_id=contest.id AND entry.user_id=$2
      WHERE contest.public_id=$1 AND contest.status <> 'DRAFT'
      LIMIT 1`, [publicId, userId]
  );
  if (result.rowCount !== 1) fail(404, "CONTEST_NOT_FOUND", "Contest was not found.");
  return result.rows[0];
}

async function participation(userId, publicId, { practice = false } = {}) {
  const contest = await contestRecord(publicId, userId, practice);
  const currency = "DEMO_USDT";
  const wallet = await (practice ? dedicatedWallet(userId) : getDemoUsdtWallet(userId));
  const available = wallet.available;
  const reserved = wallet.reserved;
  const entryFee = practice ? formatAtomicUsdt(contest.entry_atomic) : Number(contest.entry_atomic) / 1000000;
  const players = Number(contest.players);
  const deadline = contest.live_at || contest.closes_at;
  const deadlinePassed = practice ? contest.deadline_passed : deadline ? new Date(deadline).getTime() <= Date.now() : true;
  let reason = null;
  if (contest.entry_id) reason = "ALREADY_JOINED";
  else if (contest.status !== "OPEN" || (practice && contest.not_started)) reason = "CONTEST_NOT_OPEN";
  else if (deadlinePassed) reason = "ENTRY_DEADLINE_PASSED";
  else if (practice && Number(contest.actual_players) !== players) reason = "CONTEST_UNAVAILABLE";
  else if (players >= Number(contest.player_capacity)) reason = "CONTEST_FULL";
  else if (
    BigInt(available.replace(".", "")) <
    BigInt(contest.entry_atomic)
  ) reason = "INSUFFICIENT_BALANCE";
  return {
    publicId: contest.public_id, mode: "practice", currency, lifecycleStatus: contest.status,
    entryFee: { amount: entryFee, currency }, wallet: { available, reserved, currency },
    participation: contest.entry_id ? { status: contest.entry_status, predictionValue: contest.prediction_value === null ? null : (practice ? contest.prediction_value : Number(contest.prediction_value)), joinedAt: contest.joined_at } : null,
    eligibility: { canJoin: reason === null, reason },
    capacity: { players, capacity: Number(contest.player_capacity), remaining: Math.max(0, Number(contest.player_capacity) - players) },
    deadline: deadline || null,
  };
}


async function joinPracticeContest(userId, publicId, predictionValue, { practice = false } = {}) {
  if (typeof publicId !== "string" || !PUBLIC_ID.test(publicId)) {
    fail(400, "VALIDATION_ERROR", "Invalid contest identifier.");
  }

  if (
    typeof predictionValue !== "number" ||
    !Number.isFinite(predictionValue) ||
    predictionValue <= 0
  ) {
    fail(400, "INVALID_PREDICTION", "Invalid prediction value.");
  }

  try {
    await joinDemoContest({
      userId,
      publicId,
      predictionValue,
      requireDemoUsdt: true,
      ...(practice ? { practice: true } : {}),
    });
  } catch (error) {
    const message = error && error.message
      ? error.message
      : "Unable to join this contest.";

    if (error instanceof WebError) throw error;

    if (error?.isOperational && error.statusCode === 404) {
      fail(404, "CONTEST_NOT_FOUND", "Contest was not found.");
    }

    if (/already joined/i.test(message)) {
      fail(409, "ALREADY_JOINED", "You have already joined this contest.");
    }

    if (/not open/i.test(message)) {
      fail(409, "CONTEST_NOT_OPEN", "This contest is not open for entry.");
    }

    if (/deadline/i.test(message)) {
      fail(409, "ENTRY_DEADLINE_PASSED", "The entry deadline has passed.");
    }

    if (/full/i.test(message)) {
      fail(409, "CONTEST_FULL", "This contest is full.");
    }

    if (/insufficient/i.test(message)) {
      fail(409, "INSUFFICIENT_BALANCE", "Insufficient Practice balance.");
    }

    if (/prediction/i.test(message)) {
      fail(400, "INVALID_PREDICTION", "Invalid prediction value.");
    }

    throw error;
  }

  try {
    return {
      participation: await participation(userId, publicId, { practice }),
    };
  } catch {
    fail(
      503,
      "SERVICE_UNAVAILABLE",
      "Unable to confirm participation. Please check your contest entry."
    );
  }
}


module.exports = { practiceWallet, participation, joinPracticeContest };
