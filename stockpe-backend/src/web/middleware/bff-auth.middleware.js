"use strict";

const crypto = require("node:crypto");
const WebError = require("../utils/web-error");

const SECRET_PATTERN = /^[a-f0-9]{64}$/;

function requireBff(req, res, next) {
    const expectedSecret = process.env.WEB_BFF_SECRET;

    if (
        typeof expectedSecret !== "string" ||
        !SECRET_PATTERN.test(expectedSecret)
    ) {
        return next(
            new WebError(
                503,
                "SERVICE_UNAVAILABLE",
                "Web authentication is unavailable."
            )
        );
    }

    const providedSecret = req.get("X-Web-BFF-Secret");

    if (
        typeof providedSecret !== "string" ||
        !SECRET_PATTERN.test(providedSecret)
    ) {
        return next(
            new WebError(
                401,
                "UNAUTHORIZED_CLIENT",
                "Unauthorized client."
            )
        );
    }

    const expected = Buffer.from(expectedSecret, "hex");
    const provided = Buffer.from(providedSecret, "hex");

    if (!crypto.timingSafeEqual(expected, provided)) {
        return next(
            new WebError(
                401,
                "UNAUTHORIZED_CLIENT",
                "Unauthorized client."
            )
        );
    }

    return next();
}

module.exports = requireBff;