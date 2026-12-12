"use strict";

const {
    listWebContests,
    getWebContestByPublicId,
} = require("../services/contest-discovery.service");

const {
    sendSuccess,
} = require("../utils/api-response");

async function listContests(req, res, next) {
    try {
        const result = await listWebContests(req.query);

        return sendSuccess(res, result);
    } catch (error) {
        return next(error);
    }
}

async function getContest(req, res, next) {
    try {
        const contest = await getWebContestByPublicId(
            req.params.publicId
        );

        return sendSuccess(res, { contest });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    listContests,
    getContest,
};
