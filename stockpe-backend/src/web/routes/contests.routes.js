"use strict";

const express = require("express");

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

const router = express.Router();

// Website contest discovery is available only to an authenticated
// browser session received through the trusted same-origin BFF.
router.use(requireFeature("webAuthentication"));
router.use(requireBff);
router.use(requireWebSession);

router.get("/", listContests);
router.get("/:publicId", getContest);

module.exports = router;
