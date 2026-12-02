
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
    mobileContinue,
    sendOtp,
    verifyOtp,
    mpinSetup,
    mpinUnlock,
} = require("../controllers/auth.controller");

const {
    refreshSession,
    getCurrentSession,
    logoutSession,
} = require("../controllers/session.controller");

const router = express.Router();

// Authentication feature guard
router.use(requireFeature("webAuthentication"));

// Only trusted BFF requests
router.use(requireBff);

// ========================================
// Mobile Identification
// ========================================

router.post("/mobile/continue", mobileContinue);

// ========================================
// OTP Authentication
// ========================================

router.post("/otp/send", sendOtp);
router.post("/otp/verify", verifyOtp);

// ========================================
// MPIN Authentication
// ========================================

router.post("/mpin/setup", mpinSetup);
router.post("/mpin/unlock", mpinUnlock);

// ========================================
// Session Management
// ========================================

router.post(
    "/session/refresh",
    refreshSession
);

router.get(
    "/session/me",
    requireWebSession,
    getCurrentSession
);

router.post(
    "/session/logout",
    requireWebSession,
    logoutSession
);

module.exports = router;
