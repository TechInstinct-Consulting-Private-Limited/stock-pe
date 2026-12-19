const router = require("express").Router();
const { requireAdmin } = require("../middleware/adminAuth");
const { requireAdminCookieAuth, requireAdminCsrf, requireAdminMutationOrigin } = require("../middleware/admin-browser-security");
const { requireFeature, requireMode } = require("../web/middleware/feature-guard.middleware");
const controller = require("../controllers/admin-contest.controller");
const observability = require("../controllers/admin-observability.controller");
const adminAccess = require("../controllers/admin-access.controller");

router.use(requireAdminMutationOrigin, requireAdminCookieAuth, requireAdmin());
router.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    return requireAdminCsrf(req, res, next);
});
// Access administration is limited to Super Admins. Contest operators cannot
// grant themselves or anyone else elevated console access.
router.get("/access/administrators", requireAdmin(["SUPER_ADMIN"]), adminAccess.list);
router.post("/access/administrators", requireAdmin(["SUPER_ADMIN"]), adminAccess.grant);
router.put("/access/administrators/:userId", requireAdmin(["SUPER_ADMIN"]), adminAccess.changeRole);
router.delete("/access/administrators/:userId", requireAdmin(["SUPER_ADMIN"]), adminAccess.revoke);
router.get("/dashboard/overview", controller.dashboardOverview);
router.get("/observability/logs", requireAdmin(["SUPER_ADMIN"]), observability.list);
router.get("/observability/summary", requireAdmin(["SUPER_ADMIN"]), observability.summary);
router.get("/users", controller.listUsers);
router.get("/wallets", controller.listWallets);
router.get("/users/:userId/overview", controller.userOverview);
router.get("/users/:userId/wallet", controller.userWallet);
router.get("/users/:userId/contests", controller.userContests);
router.get("/users/:userId/kyc", controller.userKyc);
router.get("/users/:userId/notifications", controller.userNotifications);
router.get("/users/:userId/activity", controller.userActivity);
router.get("/notifications", controller.listNotifications);
router.get("/notifications/metrics", controller.notificationMetrics);
router.get("/notifications/templates", controller.notificationTemplates);
router.post("/notifications/campaigns", controller.createNotificationCampaign);
router.get("/tutorials", controller.listTutorials);
router.put("/tutorials/:key", requireAdmin(["SUPER_ADMIN"]), controller.updateTutorial);
router.post("/tutorials/:key/video-upload", requireAdmin(["SUPER_ADMIN"]), controller.requestTutorialVideoUpload);
router.post("/tutorials/:key/video-upload/complete", requireAdmin(["SUPER_ADMIN"]), controller.completeTutorialVideoUpload);
// Separate, server-selected Practice endpoints preserve all legacy Admin
// contracts and cannot be redirected by a client-supplied currency or mode.
router.get("/practice/contests", requireMode("practice"), requireFeature("practiceContests"), controller.listPractice);
router.get("/practice/contests/:publicId/details", requireMode("practice"), requireFeature("practiceContests"), controller.detailsPractice);
router.post("/practice/contests", requireMode("practice"), requireFeature("practiceContests"), controller.createPractice);
router.post("/practice/contests/bulk-schedule", requireMode("practice"), requireFeature("practiceContests"), controller.createPracticeBulkSchedule);
router.put("/practice/contests/:publicId", requireMode("practice"), requireFeature("practiceContests"), controller.updatePractice);
router.put("/practice/contests/:publicId/status", requireMode("practice"), requireFeature("practiceContests"), controller.changePracticeStatus);
router.post("/practice/contests/:publicId/settle", requireMode("practice"), requireFeature("practiceContests"), controller.settlePractice);
router.get("/contests", controller.list);
router.get("/contests/:publicId/details", controller.details);
router.post("/contests", controller.create);
router.post("/contests/bulk-schedule", controller.createBulkSchedule);


router.post(
    "/practice/contests/bulk-schedule/preview",
    requireMode("practice"),
    requireFeature("practiceContests"),
    controller.previewPracticeBulkSchedule
);

router.put("/contests/:publicId", controller.update);
router.put("/contests/:publicId/status", controller.changeStatus);
router.post("/contests/:publicId/settle", controller.settle);
router.get("/contests/:publicId/entries", controller.entries);
router.get("/demo-payouts", controller.listPayouts);
router.post("/contests/:publicId/demo-payouts", controller.createPayout);
router.post("/demo-payouts/:payoutId/approve", controller.approvePayout);
router.post("/demo-payouts/:payoutId/complete", controller.completePayout);
router.post("/demo-payouts/:payoutId/reject", controller.rejectPayout);

module.exports = router;
