
"use strict";

const express = require("express");
const rateLimit = require("express-rate-limit");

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
    getStatus,
    initiateDigiLocker,
    refreshDigiLocker,
    refreshDigiLockerBySession,
} = require("../controllers/kyc.controller");

const {
    sendError,
} = require("../utils/api-response");

const router = express.Router();

// Feature and authentication guards.
router.use(requireFeature("webAuthentication"));
router.use(requireBff);
router.use(requireWebSession);

// Limit verification initiation per authenticated user.
const initiationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.webAuth.userId,
    handler: (req, res) => {
        return sendError(
            res,
            429,
            "KYC_RATE_LIMITED",
            "Too many verification attempts. Please try again later."
        );
    },
});

// Limit provider status requests per authenticated user.
const statusLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.webAuth.userId,
    handler: (req, res) => {
        return sendError(
            res,
            429,
            "KYC_RATE_LIMITED",
            "Too many status requests. Please try again later."
        );
    },
});

// Existing Aadhaar KYC status.
router.get(
    "/aadhaar/status",
    getStatus
);

// Initiate Web DigiLocker verification.
router.post(
    "/digilocker/initiate",
    initiationLimiter,
    initiateDigiLocker
);

// Verify using provider session ID.
router.get(
    "/digilocker/session/:sessionId/status",
    statusLimiter,
    refreshDigiLockerBySession
);

// Verify using internal verification ID.
router.get(
    "/digilocker/:verificationId/status",
    statusLimiter,
    refreshDigiLocker
);

module.exports = router;
