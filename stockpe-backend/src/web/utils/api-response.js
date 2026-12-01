
"use strict";

/**
 * Send a standardized successful Web API response.
 */
function sendSuccess(res, data = {}, statusCode = 200) {
    return res.status(statusCode).json({
        success: true,
        data,
    });
}

/**
 * Send a standardized Web API error response.
 *
 * Only explicitly approved, client-safe messages
 * and validation details should be passed here.
 */
function sendError(
    res,
    statusCode = 500,
    code = "INTERNAL_ERROR",
    message = "An unexpected error occurred.",
    details = null
) {
    const error = {
        code,
        message,
    };

    if (Array.isArray(details) && details.length > 0) {
        error.details = details;
    }

    return res.status(statusCode).json({
        success: false,
        error,
    });
}

module.exports = {
    sendSuccess,
    sendError,
};
