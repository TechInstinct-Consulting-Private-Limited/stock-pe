"use strict";

const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const assert = require("node:assert/strict");

const configPath = path.resolve(
    __dirname,
    "../src/web/config/platform.config.js"
);

function webAuthenticationEnabled(environment) {
    const output = execFileSync(
        process.execPath,
        [
            "-e",
            `process.stdout.write(String(require(${JSON.stringify(configPath)}).features.webAuthentication));`,
        ],
        {
            env: {
                ...process.env,
                ...environment,
            },
            encoding: "utf8",
        }
    );

    return output === "true";
}

test("Web authentication stays disabled by default", () => {
    assert.equal(
        webAuthenticationEnabled({
            NODE_ENV: "production",
            WEB_AUTH_ENABLED: "",
            WEB_AUTH_PRODUCTION_ENABLED: "",
        }),
        false
    );
});

test("Development can explicitly enable Web authentication", () => {
    assert.equal(
        webAuthenticationEnabled({
            NODE_ENV: "development",
            WEB_AUTH_ENABLED: "true",
            WEB_AUTH_PRODUCTION_ENABLED: "",
        }),
        true
    );
});

test("Non-development requires explicit production acknowledgement", () => {
    assert.equal(
        webAuthenticationEnabled({
            NODE_ENV: "staging",
            WEB_AUTH_ENABLED: "true",
            WEB_AUTH_PRODUCTION_ENABLED: "",
        }),
        false
    );

    assert.equal(
        webAuthenticationEnabled({
            NODE_ENV: "staging",
            WEB_AUTH_ENABLED: "true",
            WEB_AUTH_PRODUCTION_ENABLED: "true",
        }),
        true
    );
});
