
"use strict";

const {
    createChallenge,
    verifyChallenge,
} = require("../services/otp-challenge.service");

const {
    continueWithMobile,
} = require("../services/auth-account.service");

const {
    setupMpin,
    unlockWithMpin,
} = require("../services/mpin.service");

const {
    sendSuccess,
} = require("../utils/api-response");

// ========================================
// Mobile Continue
// ========================================

async function mobileContinue(req, res, next) {
    try {
        const {
            mobile,
            deviceId,
        } = req.body || {};

        const result = await continueWithMobile({
            mobile,
            deviceId,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

// ========================================
// Send OTP
// ========================================

async function sendOtp(req, res, next) {
    try {
        const {
            mobile,
            deviceId,
        } = req.body || {};

        const result = await createChallenge({
            mobile,
            deviceId,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

// ========================================
// Verify OTP
// ========================================

async function verifyOtp(req, res, next) {
    try {
        const {
            challengeId,
            deviceId,
            otp,
        } = req.body || {};

        const result = await verifyChallenge({
            challengeId,
            deviceId,
            otp,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

// ========================================
// MPIN Setup / Reset
// ========================================

async function mpinSetup(req, res, next) {
    try {
        const {
            challengeId,
            deviceId,
            mpin,
            confirmMpin,
        } = req.body || {};

        const result = await setupMpin({
            challengeId,
            deviceId,
            mpin,
            confirmMpin,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

// ========================================
// MPIN Unlock
// ========================================

async function mpinUnlock(req, res, next) {
    try {
        const {
            mobile,
            deviceId,
            mpin,
        } = req.body || {};

        const result = await unlockWithMpin({
            mobile,
            deviceId,
            mpin,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

module.exports = {
    mobileContinue,
    sendOtp,
    verifyOtp,
    mpinSetup,
    mpinUnlock,
};
