const observability = require("../services/api-observability.service");

function respond(handler) {
    return async (req, res, next) => {
        try { return res.json({ success: true, ...(await handler(req)) }); }
        catch (error) { return next(error); }
    };
}

module.exports = {
    list: respond(async (req) => ({ logs: await observability.listLogs(req.query) })),
    summary: respond(async () => ({ summary: await observability.getSummary() })),
};
