
"use strict";

const platformConfig = require("../config/platform.config");

const {
    sendSuccess,
} = require("../utils/api-response");

/**
 * Return explicitly approved public platform configuration.
 *
 * Never expose environment variables, credentials,
 * provider configuration or internal security settings.
 */
function getPlatformConfig(req, res) {
    const config = {
        name: platformConfig.name,

        apiVersion: platformConfig.apiVersion,

        defaultMode: platformConfig.defaultMode,

        modes: {
            practice: {
                enabled: platformConfig.modes.practice.enabled,
                currency: platformConfig.modes.practice.currency,
                displayCurrency:
                    platformConfig.modes.practice.displayCurrency,
                virtual: platformConfig.modes.practice.virtual,
            },

            real: {
                enabled: platformConfig.modes.real.enabled,
                currency: platformConfig.modes.real.currency,
                displayCurrency:
                    platformConfig.modes.real.displayCurrency,
                virtual: platformConfig.modes.real.virtual,
            },
        },

        features: {
            webAuthentication:
                platformConfig.features.webAuthentication,

            practiceContests:
                platformConfig.features.practiceContests,

            realContests:
                platformConfig.features.realContests,

            deposits:
                platformConfig.features.deposits,

            withdrawals:
                platformConfig.features.withdrawals,

            walletRefill:
                platformConfig.features.walletRefill,
        },
    };

    return sendSuccess(res, config);
}

module.exports = {
    getPlatformConfig,
};
