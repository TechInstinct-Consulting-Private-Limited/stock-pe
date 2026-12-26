"use strict";

const { sendSuccess } = require("../utils/api-response");
const WebError = require("../utils/web-error");
const { listPracticeContestBoard, PUBLIC_ID } = require("../../services/practice/contest-board.service");
const { myPracticeContests, practiceTransactions, practiceWallet, participation, joinPracticeContest } = require("../services/practice-participation.service");

// Domain selection is server-controlled. Do not accept a mode/currency selector
// from browser input: these endpoints are exclusively for Practice Demo USDT.
const PRACTICE_DOMAIN = Object.freeze({ practice: true });

async function wallet(req, res, next) { try { return sendSuccess(res, await practiceWallet(req.webAuth.userId, PRACTICE_DOMAIN)); } catch (error) { return next(error); } }
async function transactions(req, res, next) { try { return sendSuccess(res, await practiceTransactions(req.webAuth.userId, req.query)); } catch (error) { return next(error); } }
async function mine(req, res, next) { try { return sendSuccess(res, await myPracticeContests(req.webAuth.userId, req.query.status)); } catch (error) { return next(error); } }
async function status(req, res, next) {
    try {
        // The Website BFF requests the read-only board through this existing
        // authenticated Practice route. Ordinary participation remains unchanged.
        if (req.query?.view === "board") {
            res.set("Cache-Control", "no-store");
            if (!PUBLIC_ID.test(req.params.publicId)) throw new WebError(400, "VALIDATION_ERROR", "Invalid contest identifier.");
            const result = await listPracticeContestBoard(req.params.publicId, req.webAuth.userId);
            if (!result) throw new WebError(404, "CONTEST_NOT_FOUND", "Practice contest was not found.");
            return sendSuccess(res, result);
        }
        return sendSuccess(res, await participation(req.webAuth.userId, req.params.publicId, PRACTICE_DOMAIN));
    } catch (error) { return next(error); }
}

async function join(req, res, next) {
    try {
        const body = req.body;

        if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body) ||
            Object.keys(body).some(
                (key) => key !== "predictionValue"
            )
        ) {
            throw new WebError(
                400,
                "VALIDATION_ERROR",
                "Invalid join request."
            );
        }

        if (
            typeof body.predictionValue !== "string" ||
            !/^\d{1,16}(?:\.\d{1,4})?$/.test(body.predictionValue)
        ) {
            throw new WebError(
                400,
                "INVALID_PREDICTION",
                "Invalid prediction value."
            );
        }

        // Preserve the canonical decimal string. Passing it through Number
        // would make a valid NUMERIC(20,4) prediction lose precision.
        if (!/[1-9]/.test(body.predictionValue.replace(".", ""))) {
            throw new WebError(
                400,
                "INVALID_PREDICTION",
                "Invalid prediction value."
            );
        }

        return sendSuccess(
            res,
            await joinPracticeContest(
                req.webAuth.userId,
                req.params.publicId,
                body.predictionValue,
                PRACTICE_DOMAIN
            ),
            201
        );
    } catch (error) {
        return next(error);
    }
}


module.exports = { mine, transactions, wallet, status, join };
