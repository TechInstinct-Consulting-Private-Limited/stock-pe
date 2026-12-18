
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

// Practice is intentionally fail-closed. A runtime operator must opt in to
// both the mode and the contest feature; enabling either one alone exposes no
// contest or wallet endpoint.
const practiceModeEnabled = process.env.PRACTICE_MODE_ENABLED === "true";
const practiceContestsEnabled =
    practiceModeEnabled &&
    process.env.PRACTICE_CONTESTS_ENABLED === "true";

const platformConfig = Object.freeze({
    name: "MarketPe",

    apiVersion: "v1",

    defaultMode: "practice",

    modes: Object.freeze({
        practice: Object.freeze({
            enabled: practiceModeEnabled,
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
        practiceContests: practiceContestsEnabled,
        realContests: false,
        deposits: false,
        withdrawals: false,
        walletRefill: false,
    }),
});

module.exports = platformConfig;
