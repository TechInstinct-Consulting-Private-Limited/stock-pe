
"use strict";

const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "isolated-kyc-integration-test-secret";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

let databaseQueries = 0;

// Prevent real database access.
const databasePath = require.resolve("../src/config/database");

require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
        on() {},
        async query() {
            databaseQueries += 1;
            throw new Error("Unexpected database access");
        },
    },
};

// Preserve actual JWT middleware.
// Replace only active-session verification.
const authSessionService = require(
    "../src/services/auth-session.service"
);

authSessionService.requireActiveSession = async (jti) => {
    return jti === SESSION_ID;
};

const app = require("../src/app");

const accessToken = jwt.sign(
    {
        sub: USER_ID,
        jti: SESSION_ID,
    },
    process.env.JWT_SECRET,
    {
        expiresIn: "5m",
    }
);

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
        server.close((error) => {
            if (error) reject(error);
            else resolve();
        });
    });
});

// Removed legacy Aadhaar OTP endpoints.
for (const endpoint of [
    "aadhaar/request-otp",
    "aadhaar/verify-otp",
]) {
    test(`authenticated POST /api/kyc/${endpoint} is unavailable`, async () => {
        const response = await fetch(
            `${baseUrl}/api/kyc/${endpoint}`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({}),
            }
        );

        assert.equal(response.status, 404);
        assert.equal(databaseQueries, 0);
    });
}

// Existing protected DigiLocker APIs.
const protectedRoutes = [
    ["GET", "aadhaar/status"],
    ["POST", "digilocker/initiate"],
    ["GET", `digilocker/${SESSION_ID}/status`],
    ["GET", `digilocker/session/${SESSION_ID}/status`],
];

for (const [method, endpoint] of protectedRoutes) {
    test(`${method} /api/kyc/${endpoint} requires authentication`, async () => {
        const response = await fetch(
            `${baseUrl}/api/kyc/${endpoint}`,
            { method }
        );

        assert.equal(response.status, 401);
    });
}

// Invalid JWT must not reach KYC handlers.
test("DigiLocker rejects an invalid access token", async () => {
    const response = await fetch(
        `${baseUrl}/api/kyc/digilocker/initiate`,
        {
            method: "POST",
            headers: {
                Authorization: "Bearer invalid-token",
            },
        }
    );

    assert.equal(response.status, 401);
});

// Existing APK callback compatibility.
test("DigiLocker callback preserves the existing APK deep link", async () => {
    const response = await fetch(
        `${baseUrl}/api/kyc/digilocker/return?session_id=${SESSION_ID}`,
        {
            redirect: "manual",
        }
    );

    assert.equal(response.status, 302);

    assert.equal(
        response.headers.get("location"),
        `stockpeapp:///digilocker-kyc?callback=1&sessionId=${SESSION_ID}`
    );
});

test("invalid DigiLocker callback returns safe MarketPe HTML", async () => {
    const response = await fetch(
        `${baseUrl}/api/kyc/digilocker/return?session_id=invalid-session`,
        {
            redirect: "manual",
        }
    );

    assert.equal(response.status, 200);

    assert.match(
        response.headers.get("content-type"),
        /text\/html/
    );

    assert.equal(response.headers.get("location"), null);

    const html = await response.text();

    assert.match(html, /Return to MarketPe/);
    assert.doesNotMatch(html, /invalid-session/);
});

test("KYC containment tests have no database side effects", () => {
    assert.equal(databaseQueries, 0);
});
