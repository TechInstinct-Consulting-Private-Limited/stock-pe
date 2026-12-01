
"use strict";

const express = require("express");

const {
    getWebHealth,
} = require("../controllers/health.controller");

const router = express.Router();

router.get("/", getWebHealth);

module.exports = router;
