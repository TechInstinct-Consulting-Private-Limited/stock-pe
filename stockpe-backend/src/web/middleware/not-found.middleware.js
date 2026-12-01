
"use strict";

const { sendError } = require("../utils/api-response");

function webNotFoundHandler(req, res) {
    return sendError(
        res,
        404,
        "ROUTE_NOT_FOUND",
        "The requested Web API endpoint was not found."
    );
}

module.exports = webNotFoundHandler;
