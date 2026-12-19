"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const routePath = require.resolve("../src/routes/admin-contest.routes");
const authPath = require.resolve("../src/middleware/adminAuth");
const browserSecurityPath = require.resolve("../src/middleware/admin-browser-security");
const controllerPath = require.resolve("../src/controllers/admin-contest.controller");
const observabilityPath = require.resolve("../src/controllers/admin-observability.controller");
const accessPath = require.resolve("../src/controllers/admin-access.controller");
const platformPath = require.resolve("../src/web/config/platform.config");
const guardPath = require.resolve("../src/web/middleware/feature-guard.middleware");
const savedModules = new Map();

for (const path of [routePath, authPath, browserSecurityPath, controllerPath, observabilityPath, accessPath, platformPath, guardPath]) {
    savedModules.set(path, require.cache[path]);
}

const platformConfig = {
    modes: { practice: { enabled: false }, real: { enabled: false } },
    features: { practiceContests: false },
};
const calls = [];

function handler(name) {
    return (req, res) => {
        calls.push(name);
        return res.status(200).json({ success: true, handler: name });
    };
}

const controllerHandlers = Object.fromEntries([
    "list", "details", "entries", "create", "createBulkSchedule", "update",
    "changeStatus", "settle", "listPayouts", "createPayout", "approvePayout",
    "completePayout", "rejectPayout", "listUsers", "listWallets", "userOverview",
    "userWallet", "userContests", "userKyc", "userNotifications", "userActivity",
    "listNotifications", "notificationMetrics", "notificationTemplates",
    "createNotificationCampaign", "dashboardOverview", "listTutorials", "updateTutorial",
    "requestTutorialVideoUpload", "completeTutorialVideoUpload",
].map((name) => [name, handler(name)]));

require.cache[platformPath] = { id: platformPath, filename: platformPath, loaded: true, exports: platformConfig };
delete require.cache[guardPath];
require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: {
        requireAdmin: () => (req, res, next) => {
            calls.push("admin-auth");
            req.admin = { userId: "admin-id", role: "OPERATIONS_ADMIN" };
            next();
        },
    },
};
require.cache[browserSecurityPath] = {
    id: browserSecurityPath,
    filename: browserSecurityPath,
    loaded: true,
    exports: {
        requireAdminCookieAuth: (req, res, next) => next(),
        requireAdminCsrf: (req, res, next) => next(),
        requireAdminMutationOrigin: (req, res, next) => next(),
    },
};
require.cache[controllerPath] = {
    id: controllerPath,
    filename: controllerPath,
    loaded: true,
    exports: {
        ...controllerHandlers,
        list: handler("legacy-list"),
        listPractice: handler("practice-list"),
        detailsPractice: handler("practice-details"),
        createPractice: handler("practice-create"),
        createPracticeBulkSchedule: handler("practice-bulk-schedule"),
        previewPracticeBulkSchedule: handler("practice-bulk-preview"),
        updatePractice: handler("practice-update"),
        changePracticeStatus: handler("practice-status"),
        settlePractice: handler("practice-settle"),
    },
};
require.cache[observabilityPath] = { id: observabilityPath, filename: observabilityPath, loaded: true, exports: { list: handler("observability-list"), summary: handler("observability-summary") } };
require.cache[accessPath] = { id: accessPath, filename: accessPath, loaded: true, exports: { list: handler("access-list"), grant: handler("access-grant"), changeRole: handler("access-change-role"), revoke: handler("access-revoke") } };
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
    app.use((error, req, res, next) => {
        res.status(error.statusCode || 500).json({ success: false, code: error.code });
    });
    const server = await new Promise((resolve) => {
        const value = app.listen(0, "127.0.0.1", () => resolve(value));
    });
    return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test.beforeEach(() => {
    calls.length = 0;
    platformConfig.modes.practice.enabled = false;
    platformConfig.features.practiceContests = false;
});

test("Practice Admin routes require Admin authentication before disabled-mode handling", async () => {
    const { server, baseUrl } = await startApp();
    try {
        const response = await fetch(`${baseUrl}/practice/contests`);
        assert.equal(response.status, 503);
        assert.equal((await response.json()).code, "MODE_DISABLED");
        assert.deepEqual(calls, ["admin-auth"]);

        calls.length = 0;
        const bulkResponse = await fetch(`${baseUrl}/practice/contests/bulk-schedule`, { method: "POST" });
        assert.equal(bulkResponse.status, 503);
        assert.equal((await bulkResponse.json()).code, "MODE_DISABLED");
        assert.deepEqual(calls, ["admin-auth"]);


        calls.length = 0;

        const previewResponse = await fetch(
            `${baseUrl}/practice/contests/bulk-schedule/preview`,
            { method: "POST" }
        );

        assert.equal(previewResponse.status, 503);
        assert.equal(
            (await previewResponse.json()).code,
            "MODE_DISABLED"
        );
        assert.deepEqual(calls, ["admin-auth"]);

    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test("enabled Practice route reaches only the Practice controller and legacy remains separate", async () => {
    platformConfig.modes.practice.enabled = true;
    platformConfig.features.practiceContests = true;
    const { server, baseUrl } = await startApp();
    try {
        const practiceResponse = await fetch(`${baseUrl}/practice/contests`);
        assert.equal(practiceResponse.status, 200);
        assert.deepEqual(calls, ["admin-auth", "practice-list"]);

        calls.length = 0;
        const settlementResponse = await fetch(`${baseUrl}/practice/contests/practice-contest/settle`, { method: "POST" });
        assert.equal(settlementResponse.status, 200);
        assert.deepEqual(calls, ["admin-auth", "practice-settle"]);

        calls.length = 0;
        const bulkResponse = await fetch(`${baseUrl}/practice/contests/bulk-schedule`, { method: "POST" });
        assert.equal(bulkResponse.status, 200);
        assert.deepEqual(calls, ["admin-auth", "practice-bulk-schedule"]);

        calls.length = 0;

        const previewResponse = await fetch(
            `${baseUrl}/practice/contests/bulk-schedule/preview`,
            { method: "POST" }
        );

        assert.equal(previewResponse.status, 200);
        assert.deepEqual(
            calls,
            ["admin-auth", "practice-bulk-preview"]
        );

        calls.length = 0;
        const legacyResponse = await fetch(`${baseUrl}/contests`);
        assert.equal(legacyResponse.status, 200);
        assert.deepEqual(calls, ["admin-auth", "legacy-list"]);

        const realResponse = await fetch(`${baseUrl}/real/contests`);
        assert.equal(realResponse.status, 404);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
