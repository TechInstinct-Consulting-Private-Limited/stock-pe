
"use strict";

class WebError extends Error {
    constructor(
        statusCode,
        code,
        message,
        details = null
    ) {
        super(message);

        if (
            !Number.isInteger(statusCode) ||
            statusCode < 400 ||
            statusCode > 599
        ) {
            throw new TypeError("Invalid WebError status code.");
        }

        this.name = "WebError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;

        Error.captureStackTrace(this, WebError);
    }
}

module.exports = WebError;
