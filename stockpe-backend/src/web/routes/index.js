"use strict";

const express = require("express");

// Web API middleware
const webRequestId = require("../middleware/request-id.middleware");
const webCacheControl = require("../middleware/cache-control.middleware");
const webNotFoundHandler = require("../middleware/not-found.middleware");
const webErrorHandler = require("../middleware/error-handler.middleware");

// Web API routes
const healthRoutes = require("./health.routes");
const platformRoutes = require("./platform.routes");
const authRoutes = require("./auth.routes");
const onboardingRoutes = require("./onboarding.routes");
const kycRoutes = require("./kyc.routes");
const profileRoutes = require("./profile.routes");
const contestsRoutes = require("./contests.routes");
const walletRoutes = require("./wallet.routes");
const publicContestRoutes = require("./public-contests.routes");

const router = express.Router();

// Common Web API middleware
router.use(webRequestId);
router.use(webCacheControl);

// Web API request body parsing
router.use(express.json({ limit: "100kb" }));

router.use(
    express.urlencoded({
        extended: true,
        limit: "100kb",
    })
);

// Public Web API endpoints
router.use("/health", healthRoutes);
router.use("/platform", platformRoutes);
router.use("/public", publicContestRoutes);

// Authentication endpoints
router.use("/auth", authRoutes);

// Protected Web API endpoints
router.use("/onboarding", onboardingRoutes);
router.use("/kyc", kycRoutes);
router.use("/profile", profileRoutes);
router.use("/contests", contestsRoutes);
router.use("/wallet", walletRoutes);

// Future Web API endpoints
// Markets
// Notifications
// Practice Mode
// Real Mode

// Handle unknown Web API endpoints
router.use(webNotFoundHandler);

// Centralized Web API error handling
router.use(webErrorHandler);

module.exports = router;
