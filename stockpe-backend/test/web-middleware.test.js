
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

const webRequestId = require(
    "../src/web/middleware/request-id.middleware"
);

const webCacheControl = require(
    "../src/web/middleware/cache-control.middleware"
);

const webErrorHandler = require(
    "../src/web/middleware/error-handler.middleware"
);

const {
    requireMode,
    requireFeature,
} = require("../src/web/middleware/feature-guard.middleware");

const {
    sendSuccess,
} = require("../src/web/utils/api-response");

const WebError = require("../src/web/utils/web-error");

const platformConfig = require(
    "../src/web/config/platform.config"
);

let server;
let baseUrl;

const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Isolated HTTP test application.
// Does not import server.js or connect to PostgreSQL.

before(async () => {
    const app = express();

    // Actual Web API router
    app.use("/api/web/v1", webRoutes);

    // Test-only routes for individual middleware
    const testRouter = express.Router();

    testRouter.use(webRequestId);
    testRouter.use(webCacheControl);

    testRouter.get("/success", (req, res) => {
        return sendSuccess(res, {
            requestId: req.webRequestId,
        });
    });

    testRouter.get("/controlled-error", () => {
        throw new WebError(
            401,
            "AUTH_REQUIRED",
            "Authentication is required."
        );
    });

    testRouter.get("/unexpected-error", () => {
        throw new Error(
            "Sensitive internal database error"
        );
    });

    // Mode guard test routes
    for (const mode of Object.keys(platformConfig.modes)) {
        testRouter.get(
            `/mode/${mode}`,
            requireMode(mode),
            (req, res) => sendSuccess(res)
        );
    }

    // Feature guard test routes
    for (
        const feature of Object.keys(platformConfig.features)
    ) {
        testRouter.get(
            `/feature/${feature}`,
            requireFeature(feature),
            (req, res) => sendSuccess(res)
        );
    }

    testRouter.use(webErrorHandler);

    app.use("/__test", testRouter);

    await new Promise((resolve, reject) => {
        server = app.listen(
            0,
            "127.0.0.1",
            resolve
        );

        server.once("error", reject);
    });

    const address = server.address();

    baseUrl = `http://127.0.0.1:${address.port}`;
});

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


// 1. Unknown route

test("Unknown Web API route returns HTTP 404", async () => {
    const response = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`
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


// 2. JSON response content type

test("Web API returns JSON content type", async () => {
    const response = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`
    );

    assert.match(
        response.headers.get("content-type") || "",
        /application\/json/
    );

    await response.json();
});


// 3. Request ID format

test("Web API generates a valid request UUID", async () => {
    const response = await fetch(
        `${baseUrl}/__test/success`
    );

    assert.equal(response.status, 200);

    const requestId = response.headers.get(
        "x-request-id"
    );

    assert.match(requestId || "", uuidPattern);

    const body = await response.json();

    assert.equal(body.success, true);
    assert.equal(body.data.requestId, requestId);
});


// 4. Unique request IDs

test("Every request receives a unique request ID", async () => {
    const first = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`
    );

    const second = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`
    );

    const firstId = first.headers.get("x-request-id");
    const secondId = second.headers.get("x-request-id");

    assert.match(firstId || "", uuidPattern);
    assert.match(secondId || "", uuidPattern);

    assert.notEqual(firstId, secondId);

    await first.json();
    await second.json();
});


// 5. Untrusted client request ID

test("Client-supplied request ID is not trusted", async () => {
    const response = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`,
        {
            headers: {
                "X-Request-ID": "untrusted-client-id",
            },
        }
    );

    const requestId = response.headers.get(
        "x-request-id"
    );

    assert.notEqual(
        requestId,
        "untrusted-client-id"
    );

    assert.match(requestId || "", uuidPattern);

    await response.json();
});


// 6. Cache control

test("Web API returns no-store cache headers", async () => {
    const response = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`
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

    await response.json();
});


// 7. Malformed JSON

test("Malformed JSON returns HTTP 400", async () => {
    const response = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`,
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

    assert.equal(body.success, false);

    assert.equal(
        body.error.code,
        "VALIDATION_ERROR"
    );

    assert.equal(
        body.error.message,
        "Invalid JSON request body."
    );

    assert.match(
        response.headers.get("x-request-id") || "",
        uuidPattern
    );

    assert.match(
        response.headers.get("cache-control") || "",
        /no-store/
    );
});


// 8. Oversized request body

test("Oversized request returns HTTP 413", async () => {
    const response = await fetch(
        `${baseUrl}/api/web/v1/unknown-route`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                value: "x".repeat(110 * 1024),
            }),
        }
    );

    assert.equal(response.status, 413);

    const body = await response.json();

    assert.equal(body.success, false);

    assert.equal(
        body.error.code,
        "VALIDATION_ERROR"
    );

    assert.equal(
        body.error.message,
        "Request body is too large."
    );
});


// 9. Controlled application error

test("Controlled authentication error returns HTTP 401", async () => {
    const response = await fetch(
        `${baseUrl}/__test/controlled-error`
    );

    assert.equal(response.status, 401);

    const body = await response.json();

    assert.deepEqual(body, {
        success: false,
        error: {
            code: "AUTH_REQUIRED",
            message: "Authentication is required.",
        },
    });
});


// 10. Unexpected error sanitization

test("Unexpected errors do not expose sensitive details", async () => {
    const response = await fetch(
        `${baseUrl}/__test/unexpected-error`
    );

    assert.equal(response.status, 500);

    const body = await response.json();

    assert.deepEqual(body, {
        success: false,
        error: {
            code: "INTERNAL_ERROR",
            message: "An unexpected error occurred.",
        },
    });

    assert.equal(
        JSON.stringify(body).includes(
            "Sensitive internal database error"
        ),
        false
    );
});


// 11. Mode guards

for (const mode of ["practice", "real"]) {
    test(`Disabled ${mode} mode returns HTTP 503`, async () => {
        const response = await fetch(
            `${baseUrl}/__test/mode/${mode}`
        );

        assert.equal(response.status, 503);

        const body = await response.json();

        assert.equal(body.success, false);

        assert.equal(
            body.error.code,
            "MODE_DISABLED"
        );
    });
}


// 12. Feature guards

for (
    const feature of Object.keys(platformConfig.features)
) {
    test(`Disabled ${feature} returns HTTP 503`, async () => {
        const response = await fetch(
            `${baseUrl}/__test/feature/${feature}`
        );

        assert.equal(response.status, 503);

        const body = await response.json();

        assert.equal(body.success, false);

        assert.equal(
            body.error.code,
            "FEATURE_DISABLED"
        );
    });
}


// 13. Invalid configuration keys

test("Unknown platform mode is rejected", () => {
    assert.throws(
        () => requireMode("invalid"),
        {
            name: "TypeError",
            message: "Unknown platform mode.",
        }
    );
});

test("Unknown platform feature is rejected", () => {
    assert.throws(
        () => requireFeature("invalid"),
        {
            name: "TypeError",
            message: "Unknown platform feature.",
        }
    );
});

test("Inherited configuration keys are rejected", () => {
    assert.throws(
        () => requireMode("constructor"),
        TypeError
    );

    assert.throws(
        () => requireFeature("toString"),
        TypeError
    );
});
