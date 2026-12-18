"use strict";

const router = require("express").Router();

const { requireFeature, requireMode } = require("../middleware/feature-guard.middleware");
const { listContests } = require("../controllers/contest.controller");

// Discovery is intentionally read-only and contains no wallet, entry, or
// user-specific fields. Joining and participation remain BFF/session-only.
router.get("/contests", requireMode("practice"), requireFeature("practiceContests"), listContests);

module.exports = router;
