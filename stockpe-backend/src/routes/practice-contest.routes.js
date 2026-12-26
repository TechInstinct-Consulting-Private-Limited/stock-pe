"use strict";

const router = require("express").Router();
const { requireAuth } = require("../middleware/auth");
const { requireFeature, requireMode } = require("../web/middleware/feature-guard.middleware");
const controller = require("../controllers/practice-contest.controller");

// Mobile access is token-authenticated. The server selects Practice from this
// fixed route family; callers cannot select Real mode or a legacy currency.
router.use(requireAuth);
router.use(requireMode("practice"));
router.use(requireFeature("practiceContests"));

router.get("/", controller.list);
router.get("/wallet", controller.wallet);
router.get("/wallet/transactions", controller.transactions);
router.get("/mine", controller.mine);
router.get("/:publicId/participation", controller.status);
router.get("/:publicId/board", controller.board);
router.post("/:publicId/join", controller.joinLimiter, controller.join);
router.get("/:publicId", controller.details);

module.exports = router;
