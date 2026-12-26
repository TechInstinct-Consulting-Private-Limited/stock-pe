"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const routePath = require.resolve("../src/routes/practice-contest.routes");
const authPath = require.resolve("../src/middleware/auth");
const controllerPath = require.resolve("../src/controllers/practice-contest.controller");
const platformPath = require.resolve("../src/web/config/platform.config");
const guardPath = require.resolve("../src/web/middleware/feature-guard.middleware");
const savedModules = new Map();

for (const path of [routePath, authPath, controllerPath, platformPath, guardPath]) savedModules.set(path, require.cache[path]);

const calls = [];
const platformConfig = { modes: { practice: { enabled: false } }, features: { practiceContests: false } };
function handler(name) { return (req, res) => { calls.push(name); return res.status(200).json({ success: true, handler: name }); }; }

require.cache[platformPath] = { id: platformPath, filename: platformPath, loaded: true, exports: platformConfig };
delete require.cache[guardPath];
require.cache[authPath] = {
    id: authPath, filename: authPath, loaded: true,
    exports: { requireAuth: (req, res, next) => { calls.push("mobile-auth"); req.auth = { sub: "mobile-user" }; next(); } },
};
require.cache[controllerPath] = {
    id: controllerPath, filename: controllerPath, loaded: true,
    exports: {
        list: handler("practice-list"), details: handler("practice-details"), wallet: handler("practice-wallet"),
        transactions: handler("practice-transactions"), mine: handler("practice-mine"), status: handler("practice-status"), board: handler("practice-board"),
        join: handler("practice-join"), joinLimiter: (req, res, next) => { calls.push("join-limit"); next(); },
    },
};
delete require.cache[routePath];
const router = require(routePath);

test.after(() => {
    for (const [path, cached] of savedModules) {
        if (cached) require.cache[path] = cached;
        else delete require.cache[path];
    }
});

async function startApp() {
    const app = express();
    app.use(router);
    app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ success: false, code: error.code }));
    const server = await new Promise((resolve) => { const value = app.listen(0, "127.0.0.1", () => resolve(value)); });
    return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test.beforeEach(() => {
    calls.length = 0;
    platformConfig.modes.practice.enabled = false;
    platformConfig.features.practiceContests = false;
});

test("Mobile Practice routes authenticate before fail-closed mode guards", async () => {
    const { server, baseUrl } = await startApp();
    try {
        const response = await fetch(`${baseUrl}/`);
        assert.equal(response.status, 503);
        assert.equal((await response.json()).code, "MODE_DISABLED");
        assert.deepEqual(calls, ["mobile-auth"]);
    } finally { await new Promise((resolve) => server.close(resolve)); }
});

test("Mobile Practice endpoints are isolated from legacy Demo routes", async () => {
    platformConfig.modes.practice.enabled = true;
    platformConfig.features.practiceContests = true;
    const { server, baseUrl } = await startApp();
    try {
        const list = await fetch(`${baseUrl}/`);
        assert.equal(list.status, 200);
        assert.deepEqual(calls, ["mobile-auth", "practice-list"]);

        calls.length = 0;
        const join = await fetch(`${baseUrl}/practice-contest/join`, { method: "POST" });
        assert.equal(join.status, 200);
        assert.deepEqual(calls, ["mobile-auth", "join-limit", "practice-join"]);

        calls.length = 0;
        const board = await fetch(`${baseUrl}/practice-contest/board`);
        assert.equal(board.status, 200);
        assert.equal((await board.json()).handler, "practice-board");
        assert.deepEqual(calls, ["mobile-auth", "practice-board"]);

        const real = await fetch(`${baseUrl}/real/contests`);
        assert.equal(real.status, 404);
    } finally { await new Promise((resolve) => server.close(resolve)); }
});
