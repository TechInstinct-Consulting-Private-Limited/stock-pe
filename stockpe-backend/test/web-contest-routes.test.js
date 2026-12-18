"use strict";

const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "development";
process.env.WEB_AUTH_ENABLED = "true";
process.env.WEB_BFF_SECRET = "a".repeat(64);
process.env.JWT_SECRET = "web-contest-test-secret-with-32-characters";

const userId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";
const tokenJti = "33333333-3333-4333-8333-333333333333";
const deviceId = `web:${"b".repeat(64)}`;

const databasePath = require.resolve("../src/config/database");
const originalDatabaseModule = require.cache[databasePath];

require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
        on() {},
        async query(sql) {
            if (sql.includes("FROM sessions AS session")) {
                return {
                    rows: [{
                        session_id: sessionId,
                        user_id: userId,
                        token_jti: tokenJti,
                        device_id: deviceId,
                        mobile: "9000000000",
                    }],
                    rowCount: 1,
                };
            }

            if (sql.includes("COUNT(*)::INTEGER AS total")) {
                return {
                    rows: [{ total: "0" }],
                    rowCount: 1,
                };
            }

            return { rows: [], rowCount: 0 };
        },
    },
};

const webRoutes = require("../src/web/routes");

let server;
let baseUrl;

function authorizationHeader() {
    const token = jwt.sign(
        {
            sub: userId,
            jti: tokenJti,
        },
        process.env.JWT_SECRET,
        { algorithm: "HS256", expiresIn: "5m" }
    );

    return `Bearer ${token}`;
}

function trustedHeaders() {
    return {
        "X-Web-BFF-Secret": process.env.WEB_BFF_SECRET,
        "X-Web-Device-ID": deviceId,
        Authorization: authorizationHeader(),
    };
}

before(async () => {
    const app = express();
    app.use("/api/web/v1", webRoutes);

    await new Promise((resolve, reject) => {
        server = app.listen(0, "127.0.0.1", resolve);
        server.once("error", reject);
    });

    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}/api/web/v1`;
});

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    }

    if (originalDatabaseModule) {
        require.cache[databasePath] = originalDatabaseModule;
    } else {
        delete require.cache[databasePath];
    }
});

test("web contest discovery rejects requests without the trusted BFF secret", async () => {
    const response = await fetch(`${baseUrl}/contests`);

    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, "UNAUTHORIZED_CLIENT");
});

test("web contest discovery rejects a trusted BFF without a verified session", async () => {
    const response = await fetch(`${baseUrl}/contests`, {
        headers: {
            "X-Web-BFF-Secret": process.env.WEB_BFF_SECRET,
        },
    });

    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
});

test("authenticated Website contest discovery remains blocked while Practice is disabled", async () => {
    const response = await fetch(`${baseUrl}/contests?pageSize=20`, {
        headers: trustedHeaders(),
    });

    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "MODE_DISABLED");
});

test("practice wallet and participation endpoints require the trusted BFF and Web session", async () => {
    const wallet = await fetch(`${baseUrl}/wallet/practice`);
    assert.equal(wallet.status, 401);
    assert.equal((await wallet.json()).error.code, "UNAUTHORIZED_CLIENT");

    const participation = await fetch(`${baseUrl}/contests/valid-contest/participation`, {
        headers: { "X-Web-BFF-Secret": process.env.WEB_BFF_SECRET },
    });
    assert.equal(participation.status, 401);
    assert.equal((await participation.json()).error.code, "AUTH_REQUIRED");
});

test("disabled Practice join is blocked before request validation or domain delegation", async () => {
    const response = await fetch(`${baseUrl}/contests/valid-contest/join`, {
        method: "POST",
        headers: { ...trustedHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ predictionValue: "100", currency: "DEMO_USDT" }),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "MODE_DISABLED");
});

test("authenticated Practice wallet and participation requests remain blocked while Practice is disabled", async () => {
    const wallet = await fetch(`${baseUrl}/wallet/practice`, {
        headers: trustedHeaders(),
    });
    assert.equal(wallet.status, 503);
    assert.equal((await wallet.json()).error.code, "MODE_DISABLED");

    const participation = await fetch(`${baseUrl}/contests/valid-contest/participation`, {
        headers: trustedHeaders(),
    });
    assert.equal(participation.status, 503);
    assert.equal((await participation.json()).error.code, "MODE_DISABLED");
});
