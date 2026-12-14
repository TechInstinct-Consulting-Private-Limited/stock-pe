"use strict";

const { sendSuccess } = require("../utils/api-response");
const WebError = require("../utils/web-error");
const { practiceWallet, participation, joinPracticeContest } = require("../services/practice-participation.service");

async function wallet(req, res, next) { try { return sendSuccess(res, await practiceWallet(req.webAuth.userId)); } catch (error) { return next(error); } }
async function status(req, res, next) { try { return sendSuccess(res, await participation(req.webAuth.userId, req.params.publicId)); } catch (error) { return next(error); } }
async function join(req, res, next) {
    try {
        const body = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "predictionValue")) {
            throw new WebError(400, "VALIDATION_ERROR", "Invalid join request.");
        }
        return sendSuccess(res, await joinPracticeContest(req.webAuth.userId, req.params.publicId, body.predictionValue), 201);
    } catch (error) { return next(error); }
}

module.exports = { wallet, status, join };
