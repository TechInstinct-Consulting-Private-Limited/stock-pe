
"use strict";

const express = require("express");

const {
    getPlatformConfig,
} = require("../controllers/platform.controller");

const router = express.Router();

router.get("/config", getPlatformConfig);

module.exports = router;
