
"use strict";

const {
    refreshWebSession,
    logoutWebSession,
} = require("../services/session.service");

const {
    sendSuccess,
} = require("../utils/api-response");

// ========================================
// Refresh Authentication Session
// ========================================

async function refreshSession(req, res, next) {
    try {
        const { refreshToken } = req.body || {};

        const deviceId = req.get("X-Web-Device-ID");

        const result = await refreshWebSession({
            refreshToken,
            deviceId,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

// ========================================
// Current Authenticated User
// ========================================

async function getCurrentSession(req, res, next) {
    try {
        const auth = req.webAuth;

        return sendSuccess(res, {
            authenticated: true,
            user: {
                id: auth.userId,
                mobile: auth.mobile,
            },
        });

    } catch (error) {
        return next(error);
    }
}

// ========================================
// Logout Current Browser
// ========================================

async function logoutSession(req, res, next) {
    try {
        const result = await logoutWebSession({
            userId: req.webAuth.userId,
            deviceId: req.webAuth.deviceId,
        });

        return sendSuccess(res, result);

    } catch (error) {
        return next(error);
    }
}

module.exports = {
    refreshSession,
    getCurrentSession,
    logoutSession,
};
