const router = require("express").Router();
const { requireAuth } = require("../middleware/auth");
const controller = require("../controllers/leaderboard.controller");
const practice = require("../controllers/practice-global-leaderboard.controller");
const { requireFeature, requireMode } = require("../web/middleware/feature-guard.middleware");
const rateLimit = require("express-rate-limit");

const practiceGuards = [requireMode("practice"), requireFeature("practiceContests")];
const publicLimit = rateLimit({
    windowMs: 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false,
});
// Guests see only masked aggregate results; never accept a viewer ID from query.
router.get("/practice/public", publicLimit, ...practiceGuards, practice.publicList);
router.use(requireAuth);
router.get("/practice", ...practiceGuards, practice.list);
router.get("/", controller.list);
router.get("/:userId", controller.profile);
module.exports = router;
