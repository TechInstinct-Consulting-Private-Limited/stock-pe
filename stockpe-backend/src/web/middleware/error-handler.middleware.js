
"use strict";

const WebError = require("../utils/web-error");
const { sendError } = require("../utils/api-response");

function webErrorHandler(err, req, res, next) {
    if (res.headersSent) {
        return next(err);
    }

    // Controlled application errors
    if (err instanceof WebError) {
        if (err.statusCode < 500) {
            return sendError(
                res,
                err.statusCode,
                err.code,
                err.message,
                err.details
            );
        }

        if (
            err.statusCode === 503 &&
                [
                    "MODE_DISABLED",
                    "FEATURE_DISABLED",
                    "SERVICE_UNAVAILABLE",
                    "MARKET_DATA_UNAVAILABLE",
                    "OTP_SERVICE_UNAVAILABLE",
                    "OTP_SEND_FAILED",
                    "OTP_RESEND_FAILED",
                ].includes(err.code)
        ) {
            return sendError(
                res,
                503,
                err.code,
                "This service is currently unavailable."
            );
        }
    }

    // Invalid JSON request
    if (err?.type === "entity.parse.failed") {
        return sendError(
            res,
            400,
            "VALIDATION_ERROR",
            "Invalid JSON request body."
        );
    }

    // Request body size exceeded
    if (err?.type === "entity.too.large") {
        return sendError(
            res,
            413,
            "VALIDATION_ERROR",
            "Request body is too large."
        );
    }

    // Log minimal, non-sensitive diagnostic information
    console.error("[WebAPI] Unexpected error", {
        requestId: req.webRequestId || null,
        method: req.method,
    });

    // Never expose unexpected internal errors
    return sendError(
        res,
        500,
        "INTERNAL_ERROR",
        "An unexpected error occurred."
    );
}

module.exports = webErrorHandler;
