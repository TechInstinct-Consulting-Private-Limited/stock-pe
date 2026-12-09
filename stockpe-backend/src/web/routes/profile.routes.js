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
    getMe,
} = require("../controllers/profile.controller");

const router = express.Router();

router.use(requireFeature("webAuthentication"));

router.use(requireBff);

router.use(requireWebSession);

router.get("/me", getMe);

module.exports = router;