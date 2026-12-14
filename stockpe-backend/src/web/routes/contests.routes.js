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
} = require("../middleware/feature-guard.middleware");

const {
    listContests,
    getContest,
} = require("../controllers/contest.controller");
const {
    status: participation,
    join,
} = require("../controllers/practice-participation.controller");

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

router.get("/", listContests);
router.get("/:publicId/participation", participation);
router.post("/:publicId/join", joinLimiter, join);
router.get("/:publicId", getContest);

module.exports = router;
