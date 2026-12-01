"use strict";

const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");

// This file deliberately imports the real application composition instead of
// the Web router alone. Install a database double before loading src/app.js so
// the complete HTTP pipeline can be verified without a database connection.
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
            throw new Error("Database access is not permitted in app HTTP integration tests");
        },
    },
};

const app = require("../src/app");
const { isObservabilityEnabled } = require("../src/services/api-observability.service");

let server;
let baseUrl;

const requestIdPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertWebHeaders(response) {
    assert.match(response.headers.get("content-type") || "", /application\/json/);
    assert.match(response.headers.get("x-request-id") || "", requestIdPattern);
    assert.match(response.headers.get("x-correlation-id") || "", requestIdPattern);
    assert.equal(response.headers.get("cache-control"), "no-store, no-cache, must-revalidate, private");
}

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

test("complete app serves the Web health endpoint with Web and observability headers", async () => {
    const response = await fetch(`${baseUrl}/api/web/v1/health`, {
        headers: { Origin: "https://untrusted.example" },
    });

    assert.equal(response.status, 200);
    assertWebHeaders(response);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(await response.json(), {
        success: true,
        data: { service: "marketpe-web-api", version: "v1", status: "healthy" },
    });
});

test("complete app serves the approved public platform configuration", async () => {
    const response = await fetch(`${baseUrl}/api/web/v1/platform/config`);

    assert.equal(response.status, 200);
    assertWebHeaders(response);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.name, "MarketPe");
    assert.equal(body.data.features.realContests, false);
    assert.equal(Object.hasOwn(body.data, "database"), false);
});

test("complete app preserves Web API 404 and malformed JSON handling", async () => {
    const unknown = await fetch(`${baseUrl}/api/web/v1/not-a-route`);
    assert.equal(unknown.status, 404);
    assertWebHeaders(unknown);
    assert.deepEqual(await unknown.json(), {
        success: false,
        error: { code: "ROUTE_NOT_FOUND", message: "The requested Web API endpoint was not found." },
    });

    const malformed = await fetch(`${baseUrl}/api/web/v1/platform/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"invalid":',
    });
    assert.equal(malformed.status, 400);
    assertWebHeaders(malformed);
    assert.deepEqual(await malformed.json(), {
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Invalid JSON request body." },
    });
});

test("complete app keeps existing Mobile and Admin routes outside the Web router", async () => {
    const mobileHealth = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: "https://legacy-client.example" },
    });
    assert.equal(mobileHealth.status, 200);
    assert.deepEqual(await mobileHealth.json(), {
        success: true,
        message: "StockPE API is running",
    });
    assert.match(mobileHealth.headers.get("x-correlation-id") || "", requestIdPattern);
    assert.equal(mobileHealth.headers.get("x-request-id"), null);
    assert.equal(mobileHealth.headers.get("access-control-allow-origin"), "*");

    const adminContests = await fetch(`${baseUrl}/api/admin/contests`);
    assert.equal(adminContests.status, 401);
    const body = await adminContests.json();
    assert.equal(body.success, false);
    assert.match(adminContests.headers.get("x-correlation-id") || "", requestIdPattern);
});

test("observability stays enabled in production and is isolated during tests", () => {
    assert.equal(isObservabilityEnabled({ NODE_ENV: "production" }), true);
    assert.equal(isObservabilityEnabled({ NODE_ENV: "production", OBSERVABILITY_LOGGING_ENABLED: "false" }), false);
    assert.equal(isObservabilityEnabled({ NODE_ENV: "test" }), false);
    assert.equal(isObservabilityEnabled({ NODE_TEST_CONTEXT: "child-v8" }), false);
});

test("complete app HTTP tests do not access the database", () => {
    assert.equal(databaseQueries, 0);
});
