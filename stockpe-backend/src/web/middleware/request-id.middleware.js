
"use strict";

const { randomUUID } = require("node:crypto");

function webRequestId(req, res, next) {
    const requestId = randomUUID();

    req.webRequestId = requestId;

    res.setHeader("X-Request-ID", requestId);

    next();
}

module.exports = webRequestId;
