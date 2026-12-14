"use strict";

const WebError = require("../utils/web-error");
const { getDemoCreditBalance, joinDemoContest } = require("../../services/demo-contest.service");
const { getDemoUsdtWallet } = require("../../services/demo-usdt.service");

const PUBLIC_ID = /^[a-z0-9][a-z0-9-]{2,79}$/i;

function pool() { return require("../../config/database"); }
function fail(status, code, message) { throw new WebError(status, code, message); }

async function practiceWallet(userId) {
  const [credits, usdt] = await Promise.all([
    getDemoCreditBalance({ userId }),
    getDemoUsdtWallet(userId),
  ]);
  return {
    mode: "practice",
    wallets: {
      demoCredits: { currency: "DEMO_CREDITS", available: credits.availableCredits, reserved: credits.reservedCredits },
      demoUsdt: { currency: "DEMO_USDT", available: usdt.available, reserved: usdt.reserved },
    },
  };
}

async function contestRecord(publicId, userId) {
  if (!PUBLIC_ID.test(publicId)) fail(400, "VALIDATION_ERROR", "Invalid contest identifier.");
  const result = await pool().query(
    `SELECT contest.id, contest.public_id, contest.status, contest.entry_credits,
            contest.player_capacity, contest.live_at, contest.closes_at,
            (SELECT COUNT(*)::INTEGER FROM demo_contest_entries entry WHERE entry.contest_id=contest.id) AS players,
            demo.entry_atomic::text AS entry_atomic,
            entry.id AS entry_id, entry.status AS entry_status,
            entry.prediction_value::text AS prediction_value, entry.joined_at
       FROM demo_dashboard_contests contest
       LEFT JOIN demo_usdt_contests demo ON demo.contest_id=contest.id
       LEFT JOIN demo_contest_entries entry ON entry.contest_id=contest.id AND entry.user_id=$2
      WHERE contest.public_id=$1 AND contest.status <> 'DRAFT'
      LIMIT 1`, [publicId, userId]
  );
  if (result.rowCount !== 1) fail(404, "CONTEST_NOT_FOUND", "Contest was not found.");
  return result.rows[0];
}

async function participation(userId, publicId) {
  const contest = await contestRecord(publicId, userId);
  const currency = contest.entry_atomic === null ? "DEMO_CREDITS" : "DEMO_USDT";
  const wallet = currency === "DEMO_USDT"
    ? await getDemoUsdtWallet(userId)
    : await getDemoCreditBalance({ userId });
  const available = currency === "DEMO_USDT" ? wallet.available : wallet.availableCredits;
  const reserved = currency === "DEMO_USDT" ? wallet.reserved : wallet.reservedCredits;
  const entryFee = currency === "DEMO_USDT" ? Number(contest.entry_atomic) / 1000000 : Number(contest.entry_credits);
  const players = Number(contest.players);
  const deadline = contest.live_at || contest.closes_at;
  const deadlinePassed = deadline ? new Date(deadline).getTime() <= Date.now() : true;
  let reason = null;
  if (contest.entry_id) reason = "ALREADY_JOINED";
  else if (contest.status !== "OPEN") reason = "CONTEST_NOT_OPEN";
  else if (deadlinePassed) reason = "ENTRY_DEADLINE_PASSED";
  else if (players >= Number(contest.player_capacity)) reason = "CONTEST_FULL";
  else if (Number(available) < entryFee) reason = "INSUFFICIENT_BALANCE";
  return {
    publicId: contest.public_id, mode: "practice", currency, lifecycleStatus: contest.status,
    entryFee: { amount: entryFee, currency }, wallet: { available, reserved, currency },
    participation: contest.entry_id ? { status: contest.entry_status, predictionValue: contest.prediction_value === null ? null : Number(contest.prediction_value), joinedAt: contest.joined_at } : null,
    eligibility: { canJoin: reason === null, reason },
    capacity: { players, capacity: Number(contest.player_capacity), remaining: Math.max(0, Number(contest.player_capacity) - players) },
    deadline: deadline || null,
  };
}

async function joinPracticeContest(userId, publicId, predictionValue) {
  if (predictionValue === undefined || predictionValue === null || predictionValue === "") {
    fail(400, "INVALID_PREDICTION", "A prediction value is required.");
  }
  try {
    await joinDemoContest({ userId, publicId, predictionValue });
    return { participation: await participation(userId, publicId) };
  } catch (error) {
    const message = error && error.message ? error.message : "Unable to join this contest.";
    if (error instanceof WebError) throw error;
    if (/already joined/i.test(message)) fail(409, "ALREADY_JOINED", "You have already joined this contest.");
    if (/not open/i.test(message)) fail(409, "CONTEST_NOT_OPEN", "This contest is not open for entry.");
    if (/deadline/i.test(message)) fail(409, "ENTRY_DEADLINE_PASSED", "The entry deadline has passed.");
    if (/full/i.test(message)) fail(409, "CONTEST_FULL", "This contest is full.");
    if (/insufficient/i.test(message)) fail(409, "INSUFFICIENT_BALANCE", "Insufficient Practice balance.");
    if (/prediction/i.test(message)) fail(400, "INVALID_PREDICTION", "Invalid prediction value.");
    throw error;
  }
}

module.exports = { practiceWallet, participation, joinPracticeContest };
