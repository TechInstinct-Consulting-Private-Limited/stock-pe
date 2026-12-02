"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const requireBff = require(
    "../src/web/middleware/bff-auth.middleware"
);

const TEST_SECRET = "a".repeat(64);
const WRONG_SECRET = "b".repeat(64);

function executeMiddleware(providedSecret, configuredSecret) {
    const previousSecret = process.env.WEB_BFF_SECRET;

    try {
        if (configuredSecret === undefined) {
            delete process.env.WEB_BFF_SECRET;
        } else {
            process.env.WEB_BFF_SECRET = configuredSecret;
        }

        const req = {
            get(name) {
                if (name === "X-Web-BFF-Secret") {
                    return providedSecret;
                }

                return undefined;
            },
        };

        let called = false;
        let receivedError;

        requireBff(req, {}, (error) => {
            called = true;
            receivedError = error;
        });

        assert.equal(called, true);

        return receivedError;
    } finally {
        if (previousSecret === undefined) {
            delete process.env.WEB_BFF_SECRET;
        } else {
            process.env.WEB_BFF_SECRET = previousSecret;
        }
    }
}

test("BFF accepts a valid server secret", () => {
    const error = executeMiddleware(
        TEST_SECRET,
        TEST_SECRET
    );

    assert.equal(error, undefined);
});

test("BFF rejects an incorrect secret", () => {
    const error = executeMiddleware(
        WRONG_SECRET,
        TEST_SECRET
    );

    assert.equal(error.statusCode, 401);
    assert.equal(error.code, "UNAUTHORIZED_CLIENT");
});

test("BFF rejects a missing secret", () => {
    const error = executeMiddleware(
        undefined,
        TEST_SECRET
    );

    assert.equal(error.statusCode, 401);
    assert.equal(error.code, "UNAUTHORIZED_CLIENT");
});

test("BFF rejects a malformed secret", () => {
    const error = executeMiddleware(
        "invalid-secret",
        TEST_SECRET
    );

    assert.equal(error.statusCode, 401);
});

test("BFF fails closed when configuration is missing", () => {
    const error = executeMiddleware(
        TEST_SECRET,
        undefined
    );

    assert.equal(error.statusCode, 503);
});

test("BFF fails closed when configuration is invalid", () => {
    const error = executeMiddleware(
        TEST_SECRET,
        "invalid-configuration"
    );

    assert.equal(error.statusCode, 503);
});