
"use strict";

const platformConfig = require("../config/platform.config");
const WebError = require("../utils/web-error");

/**
 * Require a configured and enabled platform mode.
 */
function requireMode(mode) {
    if (!Object.hasOwn(platformConfig.modes, mode)) {
        throw new TypeError(
            "Unknown platform mode."
        );
    }

    return function modeGuard(req, res, next) {
        const modeConfig = platformConfig.modes[mode];

        if (modeConfig.enabled !== true) {
            return next(
                new WebError(
                    503,
                    "MODE_DISABLED",
                    "This mode is currently unavailable."
                )
            );
        }

        return next();
    };
}

/**
 * Require a configured and enabled platform feature.
 */
function requireFeature(feature) {
    if (!Object.hasOwn(platformConfig.features, feature)) {
        throw new TypeError(
            "Unknown platform feature."
        );
    }

    return function featureGuard(req, res, next) {
        const enabled = platformConfig.features[feature];

        if (enabled !== true) {
            return next(
                new WebError(
                    503,
                    "FEATURE_DISABLED",
                    "This feature is currently unavailable."
                )
            );
        }

        return next();
    };
}

module.exports = {
    requireMode,
    requireFeature,
};
