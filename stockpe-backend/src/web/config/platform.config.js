
"use strict";

// Web authentication is off by default. Development can opt in with one
// explicit flag; non-development environments require a second explicit
// production acknowledgement so an environment copy cannot enable public
// authentication accidentally.
const webAuthenticationEnabled =
    process.env.WEB_AUTH_ENABLED === "true" &&
    (
        process.env.NODE_ENV === "development" ||
        process.env.WEB_AUTH_PRODUCTION_ENABLED === "true"
    );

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
        webAuthentication: webAuthenticationEnabled,
        practiceContests: false,
        realContests: false,
        deposits: false,
        withdrawals: false,
        walletRefill: false,
    }),
});

module.exports = platformConfig;
