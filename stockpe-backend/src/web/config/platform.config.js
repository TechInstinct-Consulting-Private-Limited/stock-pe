
"use strict";

const platformConfig = Object.freeze({
    name: "MarketPe",

    apiVersion: "v1",

    defaultMode: "practice",

    modes: Object.freeze({
        practice: Object.freeze({
            enabled: false,
            currency: "DEMO_USDT",
            displayCurrency: "Demo USDT",
            virtual: true,
        }),

        real: Object.freeze({
            enabled: false,
            currency: "USDT",
            displayCurrency: "USDT",
            virtual: false,
        }),
    }),

    features: Object.freeze({
       webAuthentication:
    process.env.NODE_ENV === "development" &&
    process.env.WEB_AUTH_ENABLED === "true",
        practiceContests: false,
        realContests: false,
        deposits: false,
        withdrawals: false,
        walletRefill: false,
    }),
});

module.exports = platformConfig;
