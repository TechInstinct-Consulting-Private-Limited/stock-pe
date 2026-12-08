
"use strict";

const {
    getOnboardingStatus,
} = require("../../services/onboarding.service");

const {
    sendSuccess,
} = require("../utils/api-response");

const WebError = require("../utils/web-error");

async function getStatus(req, res, next) {
    try {
        const result = await getOnboardingStatus({
            userId: req.webAuth.userId,
            client: req.dbClient,
        });

        return sendSuccess(res, {
            mobileOtp: {
                completed: result.mobileOtp.completed,
            },

            aadhaarKyc: {
                completed: result.aadhaarKyc.completed,
                method: result.aadhaarKyc.method,
                verifiedAt: result.aadhaarKyc.verifiedAt,
                canSkip: true,
            },

            wallet: {
                linked: result.wallet.linked,
                network: result.wallet.network,
                linkedAt: result.wallet.linkedAt,
                canSkip: true,
            },

            onboardingCompleted: result.onboardingCompleted,
            nextStep: result.nextStep,
        });
    } catch (error) {
        if (
            error.isOperational === true &&
            error.statusCode === 404
        ) {
            return next(
                new WebError(
                    404,
                    "USER_NOT_FOUND",
                    "User account was not found."
                )
            );
        }

        return next(error);
    }
}

module.exports = {
    getStatus,
};
