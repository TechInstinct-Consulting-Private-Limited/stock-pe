
"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

// Isolate HTTP tests from PostgreSQL.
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
            throw new Error("Database access is not permitted in isolated Web HTTP tests");
        },
    },
};

after(() => {
    assert.equal(databaseQueries, 0);
});

const webRoutes = require("../src/web/routes");

let server;
let baseUrl;

const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const expectedConfig = {
    name: "MarketPe",
    apiVersion: "v1",
    defaultMode: "practice",

    modes: {
        practice: {
            enabled: false,
            currency: "DEMO_USDT",
            displayCurrency: "Demo USDT",
            virtual: true,
        },

        real: {
            enabled: false,
            currency: "USDT",
            displayCurrency: "USDT",
            virtual: false,
        },
    },

    features: {
        webAuthentication: false,
        practiceContests: false,
        realContests: false,
        deposits: false,
        withdrawals: false,
        walletRefill: false,
    },
};


// Test server setup

before(async () => {
    const app = express();

    app.use("/api/web/v1", webRoutes);

    await new Promise((resolve, reject) => {
        server = app.listen(
            0,
            "127.0.0.1",
            resolve
        );

        server.once("error", reject);
    });

    const address = server.address();

    baseUrl =
        `http://127.0.0.1:${address.port}/api/web/v1`;
});


// Test server cleanup

after(async () => {
    if (!server) {
        return;
    }

    await new Promise((resolve, reject) => {
        server.close((err) => {
            if (err) {
                return reject(err);
            }

            resolve();
        });
    });
});


// Shared response header verification

function assertResponseHeaders(response) {
    assert.match(
        response.headers.get("content-type") || "",
        /application\/json/
    );

    assert.match(
        response.headers.get("x-request-id") || "",
        uuidPattern
    );

    assert.equal(
        response.headers.get("cache-control"),
        "no-store, no-cache, must-revalidate, private"
    );

    assert.equal(
        response.headers.get("pragma"),
        "no-cache"
    );

    assert.equal(
        response.headers.get("expires"),
        "0"
    );
}


// 1. Health API response

test("Web Health API returns HTTP 200", async () => {
    const response = await fetch(
        `${baseUrl}/health`
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(body, {
        success: true,
        data: {
            service: "marketpe-web-api",
            version: "v1",
            status: "healthy",
        },
    });
});


// 2. Health API response headers

test("Web Health API returns required response headers", async () => {
    const response = await fetch(
        `${baseUrl}/health`
    );

    assert.equal(response.status, 200);

    assertResponseHeaders(response);

    await response.json();
});


// 3. Platform Configuration API

test("Platform Configuration API returns HTTP 200", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(body, {
        success: true,
        data: expectedConfig,
    });
});


// 4. Platform Configuration response headers

test("Platform Configuration API returns required headers", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(response.status, 200);

    assertResponseHeaders(response);

    await response.json();
});


// 5. Practice Mode configuration

test("Practice Mode remains disabled and virtual", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(
        body.data.modes.practice,
        {
            enabled: false,
            currency: "DEMO_USDT",
            displayCurrency: "Demo USDT",
            virtual: true,
        }
    );
});


// 6. Real Mode configuration

test("Real Mode remains disabled", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(
        body.data.modes.real,
        {
            enabled: false,
            currency: "USDT",
            displayCurrency: "USDT",
            virtual: false,
        }
    );
});


// 7. Feature flags

test("All platform features remain disabled", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(
        body.data.features,
        expectedConfig.features
    );

    for (
        const enabled of Object.values(body.data.features)
    ) {
        assert.equal(enabled, false);
    }
});


// 8. Public configuration allowlist

test("Platform API exposes only approved public fields", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    // Exact comparison also rejects unexpected fields.
    assert.deepEqual(body.data, expectedConfig);
});


// 9. Public endpoints do not require authentication

test("Public Web APIs work without authentication", async () => {
    for (
        const endpoint of [
            "/health",
            "/platform/config",
        ]
    ) {
        const response = await fetch(
            `${baseUrl}${endpoint}`
        );

        assert.equal(response.status, 200);

        const body = await response.json();

        assert.equal(body.success, true);
    }
});


// 10. Unique request IDs across endpoints

test("Public APIs generate unique request IDs", async () => {
    const healthResponse = await fetch(
        `${baseUrl}/health`
    );

    const configResponse = await fetch(
        `${baseUrl}/platform/config`
    );

    assert.equal(healthResponse.status, 200);
    assert.equal(configResponse.status, 200);

    const healthId = healthResponse.headers.get(
        "x-request-id"
    );

    const configId = configResponse.headers.get(
        "x-request-id"
    );

    assert.match(healthId || "", uuidPattern);
    assert.match(configId || "", uuidPattern);

    assert.notEqual(healthId, configId);

    await healthResponse.json();
    await configResponse.json();
});


// 11. Unknown platform endpoint

test("Unknown platform endpoint returns HTTP 404", async () => {
    const response = await fetch(
        `${baseUrl}/platform/unknown`
    );

    assert.equal(response.status, 404);

    const body = await response.json();

    assert.deepEqual(body, {
        success: false,
        error: {
            code: "ROUTE_NOT_FOUND",
            message:
                "The requested Web API endpoint was not found.",
        },
    });
});


// 12. Unsupported HTTP method

test("Unsupported POST request to Health API is rejected", async () => {
    const response = await fetch(
        `${baseUrl}/health`,
        {
            method: "POST",
        }
    );

    assert.equal(response.status, 404);

    const body = await response.json();

    assert.equal(body.success, false);

    assert.equal(
        body.error.code,
        "ROUTE_NOT_FOUND"
    );
});


// 13. Malformed JSON request

test("Malformed JSON to Platform API returns HTTP 400", async () => {
    const response = await fetch(
        `${baseUrl}/platform/config`,
        {
            method: "POST",

            headers: {
                "Content-Type": "application/json",
            },

            body: '{"invalid":',
        }
    );

    assert.equal(response.status, 400);

    const body = await response.json();

    assert.deepEqual(body, {
        success: false,
        error: {
            code: "VALIDATION_ERROR",
            message: "Invalid JSON request body.",
        },
    });

    assertResponseHeaders(response);
});
