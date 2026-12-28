"use strict";

const WebError = require("../web/utils/web-error");
const { sendSuccess } = require("../web/utils/api-response");
const { listPracticeGlobalLeaderboard, LeaderboardInputError } = require("../services/practice/global-leaderboard.service");

async function respond(req, res, next, currentUserId, authenticated) {
    res.set("Cache-Control", "no-store");
    try {
        if (authenticated && !currentUserId) throw new WebError(401, "AUTH_REQUIRED", "Authentication required.");
        return sendSuccess(res, await listPracticeGlobalLeaderboard({
            filters: req.query ?? {},
            currentUserId,
        }));
    } catch (error) {
        return next(error instanceof LeaderboardInputError
            ? new WebError(400, "VALIDATION_ERROR", error.message)
            : error);
    }
}
// Keep the Mobile bearer session and the Website BFF session as separate
// trusted identity sources. Never fall back to the other session or to input.
function list(req, res, next) { return respond(req, res, next, req.auth?.sub, true); }
function webList(req, res, next) { return respond(req, res, next, req.webAuth?.userId, true); }
function publicList(req, res, next) { return respond(req, res, next, null, false); }

module.exports = { list, webList, publicList };
