"use strict";

const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");

// Install a database double before application composition. A contained legacy
// endpoint must return before any database-backed OTP/user/session handler can
// execute. This keeps the regression test isolated from local databases.
process.env.NODE_ENV = "test";

const databasePath = require.resolve("../src/config/database");
let databaseQueries = 0;
require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
        on() {},
        async query() {
            databaseQueries += 1;
            throw new Error("Contained legacy authentication endpoints must not access the database");
        },
    },
};

const app = require("../src/app");

const DISABLED_RESPONSE = {
    success: false,
    code: "LEGACY_AUTH_DISABLED",
    message: "This sign-in method is no longer supported. Please update your app and use mobile OTP sign-in.",
};

const legacyRequests = [
    ["signup", { mobile: "9876543210", password: "safe-test-password" }],
    ["signin", { mobile: "9876543210", password: "safe-test-password" }],
    ["verify-otp", { mobile: "9876543210", purpose: "signup", otp: "123456" }],
    ["resend-otp", { mobile: "9876543210", purpose: "signup" }],
];

let server;
let baseUrl;

before(async () => {
    await new Promise((resolve, reject) => {
        server = app.listen(0, "127.0.0.1", resolve);
        server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (!server) return;
    await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    });
});

for (const [endpoint, body] of legacyRequests) {
    test(`POST /api/auth/${endpoint} is permanently contained`, async () => {
        const response = await fetch(`${baseUrl}/api/auth/${endpoint}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });

        assert.equal(response.status, 410);
        assert.deepEqual(await response.json(), DISABLED_RESPONSE);
        assert.equal(databaseQueries, 0);
    });
}

test("legacy containment has no OTP, user, or session database side effects", () => {
    assert.equal(databaseQueries, 0);
});
