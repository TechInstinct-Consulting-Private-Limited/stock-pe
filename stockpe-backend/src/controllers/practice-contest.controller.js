"use strict";

const rateLimit = require("express-rate-limit");
const WebError = require("../web/utils/web-error");
const { sendSuccess } = require("../web/utils/api-response");
const { listWebContests, getWebContestByPublicId } = require("../web/services/contest-discovery.service");
const { myPracticeContests, practiceTransactions, practiceWallet, participation, joinPracticeContest } = require("../web/services/practice-participation.service");

// This route family is deliberately selected by its path, never by a client
// supplied mode or currency. It is the token-authenticated Mobile counterpart
// to the Website BFF Practice API and reuses the same domain services.
const { listPracticeContestBoard, PUBLIC_ID } = require("../services/practice/contest-board.service");

const PRACTICE_DOMAIN = Object.freeze({ practice: true });

const joinLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => next(new WebError(429, "JOIN_RATE_LIMITED", "Too many join attempts. Please try again shortly.")),
});

function requirePredictionBody(body) {
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "predictionValue")) {
        throw new WebError(400, "VALIDATION_ERROR", "Invalid join request.");
    }
    if (typeof body.predictionValue !== "string" || !/^\d{1,16}(?:\.\d{1,4})?$/.test(body.predictionValue) || !/[1-9]/.test(body.predictionValue.replace(".", ""))) {
        throw new WebError(400, "INVALID_PREDICTION", "Invalid prediction value.");
    }
    return body.predictionValue;
}

async function list(req, res, next) { try { return sendSuccess(res, await listWebContests(req.query)); } catch (error) { return next(error); } }
async function details(req, res, next) { try { return sendSuccess(res, { contest: await getWebContestByPublicId(req.params.publicId) }); } catch (error) { return next(error); } }
async function wallet(req, res, next) { try { return sendSuccess(res, await practiceWallet(req.auth.sub, PRACTICE_DOMAIN)); } catch (error) { return next(error); } }
async function transactions(req, res, next) { try { return sendSuccess(res, await practiceTransactions(req.auth.sub, req.query)); } catch (error) { return next(error); } }
async function mine(req, res, next) { try { return sendSuccess(res, await myPracticeContests(req.auth.sub, req.query.status)); } catch (error) { return next(error); } }
async function status(req, res, next) { try { return sendSuccess(res, await participation(req.auth.sub, req.params.publicId, PRACTICE_DOMAIN)); } catch (error) { return next(error); } }
async function join(req, res, next) {
    try {
        return sendSuccess(res, await joinPracticeContest(req.auth.sub, req.params.publicId, requirePredictionBody(req.body), PRACTICE_DOMAIN), 201);
    } catch (error) { return next(error); }
}

async function board(req, res, next) {
    res.set("Cache-Control", "no-store");
    try {
        if (!PUBLIC_ID.test(req.params.publicId)) throw new WebError(400, "VALIDATION_ERROR", "Invalid contest identifier.");
        const result = await listPracticeContestBoard(req.params.publicId, req.auth.sub);
        if (!result) throw new WebError(404, "CONTEST_NOT_FOUND", "Practice contest was not found.");
        return sendSuccess(res, result);
    } catch (error) { return next(error); }
}

module.exports = { list, details, wallet, transactions, mine, status, join, joinLimiter, board };
