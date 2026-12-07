const express = require("express");
const { rateLimit } = require("express-rate-limit");
const {
    mobileIpKey,
    mobileOrIpKey,
} = require("../middleware/authRateLimitKey");
const {
    continueWithMobile,
    createMsg91Session,
    prepareMsg91Otp,
    verifyMsg91Otp,
    retryMsg91Otp,
} = require("../controllers/auth.controller");
const { requireAuth } = require("../middleware/auth");
const { setupMpin, unlockWithMpin, refreshAuthSession, logoutCurrentDevice, revokeCurrentDevice } = require("../controllers/mpin.controller");
const { login: adminLogin, refresh: refreshAdminLogin, sessionStatus: adminSessionStatus, logout: adminLogout } = require("../controllers/admin-auth.controller");
const {
    requireAdminMutationOrigin,
} = require("../middleware/admin-browser-security");

const router = express.Router();

const LEGACY_AUTH_DISABLED_RESPONSE = Object.freeze({
    success: false,
    code: "LEGACY_AUTH_DISABLED",
    message: "This sign-in method is no longer supported. Please update your app and use mobile OTP sign-in.",
});

// The password-based OTP journey is retired because its review OTP controls
// are unsafe outside an isolated test environment. Register these routes before
// all limiters and controllers so every valid request is terminally contained
// and can never create OTPs, users, sessions, or reach legacy auth handlers.
function legacyAuthDisabled(_req, res) {
    return res.status(410).json(LEGACY_AUTH_DISABLED_RESPONSE);
}

router.post("/signup", legacyAuthDisabled);
router.post("/signin", legacyAuthDisabled);
router.post("/verify-otp", legacyAuthDisabled);
router.post("/resend-otp", legacyAuthDisabled);

const authIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 500,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many requests from this network. Please try again later.",
    },
});

const otpRequestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    keyGenerator: mobileOrIpKey,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many OTP requests for this mobile number. Please try again later.",
    },
});

const otpVerificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    keyGenerator: mobileOrIpKey,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many OTP verification attempts. Please request a new OTP later.",
    },
});

const otpRequestMobileIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: mobileIpKey,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many OTP requests for this mobile number from this network. Please try again later.",
    },
});

// Checking whether a device can use MPIN is not an OTP send. Keep this
// separately rate-limited so normal Continue taps never exhaust OTP quota.
const mobileContinueLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    keyGenerator: mobileOrIpKey,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many sign-in attempts. Please try again later.",
    },
});

const otpVerificationMobileIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: mobileIpKey,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many OTP verification attempts for this mobile number from this network. Please try again later.",
    },
});

const mpinLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many MPIN attempts. Please try again later." },
});

const adminLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: mobileOrIpKey,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many administrator sign-in attempts. Please try again later." },
});

const adminSessionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many administrator session requests. Please try again later." },
});

router.use(authIpLimiter);
// Admin Console sign-in is intentionally separate from the mobile app's
// password/OTP/MPIN journey. It never sends an OTP.
router.post("/admin/login", requireAdminMutationOrigin, adminLoginLimiter, adminLogin);
router.post("/admin/refresh", requireAdminMutationOrigin, adminSessionLimiter, refreshAdminLogin);
router.get("/admin/session", adminSessionLimiter, adminSessionStatus);
router.post("/admin/logout", requireAdminMutationOrigin, adminSessionLimiter, adminLogout);
router.post("/mobile/continue", mobileContinueLimiter, continueWithMobile);
router.post("/mpin/setup", requireAuth, setupMpin);
router.post("/mpin/unlock", mpinLimiter, unlockWithMpin);
router.post("/refresh", mpinLimiter, refreshAuthSession);
router.post("/device/logout", requireAuth, logoutCurrentDevice);
router.post("/device/revoke", requireAuth, revokeCurrentDevice);
router.post("/msg91/start", otpRequestLimiter, otpRequestMobileIpLimiter, prepareMsg91Otp);
router.post("/msg91/verify", otpVerificationLimiter, otpVerificationMobileIpLimiter, verifyMsg91Otp);
router.post("/msg91/retry", otpRequestLimiter, otpRequestMobileIpLimiter, retryMsg91Otp);
router.post(
    "/msg91-session",
    otpVerificationLimiter,
    otpVerificationMobileIpLimiter,
    createMsg91Session
);

module.exports = router;
