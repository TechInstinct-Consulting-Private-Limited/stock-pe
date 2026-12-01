
"use strict";

const platformConfig = require("../config/platform.config");

const {
    sendSuccess,
} = require("../utils/api-response");

/**
 * Web API liveness endpoint.
 *
 * Does not perform database or external
 * provider health checks.
 */
function getWebHealth(req, res) {
    return sendSuccess(res, {
        service: "marketpe-web-api",
        version: platformConfig.apiVersion,
        status: "healthy",
    });
}

module.exports = {
    getWebHealth,
};
