"use strict";

const profileService = require("../../services/profile.service");

const {
    sendSuccess,
} = require("../utils/api-response");

const WebError = require("../utils/web-error");

const DEFAULT_DISPLAY_NAME = "MarketPe User";

function getAvatarInitials(displayName) {
    const words = displayName.trim().split(/\s+/).filter(Boolean);

    if (!words.length) {
        return "MP";
    }

    return words
        .slice(0, 2)
        .map((word) => Array.from(word)[0])
        .join("")
        .toUpperCase();
}

async function getMe(req, res, next) {
    try {
        const userId = req.webAuth.userId;

        const profile = await profileService.getMe(userId);

        const user = profile.user;
        const stats = profile.stats;

        const verifiedName =
            user.kycVerified === true &&
            typeof user.displayName === "string"
                ? user.displayName.trim()
                : "";

        const displayName =
            verifiedName || DEFAULT_DISPLAY_NAME;

        return sendSuccess(res, {
            user: {
                id: userId,
                displayName,
                avatarInitials: getAvatarInitials(displayName),
                mobile: user.mobile,
                joinedAt: user.joinedAt,
                mobileVerified: user.mobileVerified === true,
                kycVerified: user.kycVerified === true,
                walletLinked: user.walletLinked === true,
            },

            stats: {
                totalContests: stats.totalContests,
                activeContests: stats.activeContests,
                wonContests: stats.wonContests,
                lostContests: stats.lostContests,
                winRate: stats.winRate,
                totalRewardCredits: stats.totalRewardCredits,
            },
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
    getMe,
};