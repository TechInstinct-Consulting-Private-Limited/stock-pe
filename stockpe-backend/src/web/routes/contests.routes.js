"use strict";

const express = require("express");
const rateLimit = require("express-rate-limit");
const WebError = require("../utils/web-error");

const requireBff = require(
    "../middleware/bff-auth.middleware"
);

const requireWebSession = require(
    "../middleware/session-auth.middleware"
);

const {
    requireFeature,
    requireMode,
} = require("../middleware/feature-guard.middleware");

const {
    listContests,
    getContest,
} = require("../controllers/contest.controller");
const {
    status: participation,
    join,
    mine,
} = require("../controllers/practice-participation.controller");

const { webList: globalLeaderboard } = require("../../controllers/practice-global-leaderboard.controller");

const router = express.Router();

const joinLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => next(new WebError(429, "JOIN_RATE_LIMITED", "Too many join attempts. Please try again shortly.")),
});

// Website contest discovery is available only to an authenticated
// browser session received through the trusted same-origin BFF.
router.use(requireFeature("webAuthentication"));
router.use(requireBff);
router.use(requireWebSession);

// The Website contest surface is Practice-only. Legacy Mobile discovery remains
// available through its separate /api/dashboard contract.
router.get("/", requireMode("practice"), requireFeature("practiceContests"), listContests);
router.get("/mine", requireMode("practice"), requireFeature("practiceContests"), mine);
// Read-only aggregate rankings, authenticated by the same Website session.
router.get("/leaderboard/global", requireMode("practice"), requireFeature("practiceContests"), globalLeaderboard);
router.get("/:publicId/participation", requireMode("practice"), requireFeature("practiceContests"), participation);
router.post("/:publicId/join", requireMode("practice"), requireFeature("practiceContests"), joinLimiter, join);
router.get("/:publicId", requireMode("practice"), requireFeature("practiceContests"), getContest);

module.exports = router;
