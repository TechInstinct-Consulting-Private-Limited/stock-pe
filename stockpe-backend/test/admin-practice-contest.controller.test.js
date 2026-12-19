"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// The controller imports unrelated legacy handlers that load database config.
// These placeholders satisfy configuration validation only; this test stubs the
// contest service and never opens a connection.
process.env.DB_HOST ||= "127.0.0.1";
process.env.DB_NAME ||= "stockpe_test";
process.env.DB_USER ||= "stockpe_test";

const servicePath = require.resolve("../src/services/admin-contest.service");
const controllerPath = require.resolve("../src/controllers/admin-contest.controller");
const calls = [];

require.cache[servicePath] = {
    id: servicePath,
    filename: servicePath,
    loaded: true,
    exports: {
        async listContests(options) {
            calls.push(["list", options]);
            return [];
        },
        async getContestDetails(publicId, options) {
            calls.push(["details", publicId, options]);
            return { contest: { publicId }, timeline: [], entries: [] };
        },
        async createContest(options) {
            calls.push(["create", options]);
            return { publicId: "practice-contest" };
        },
        async updateContest(options) {
            calls.push(["update", options]);
            return { publicId: options.publicId, status: "DRAFT" };
        },
        async changeContestStatus(options) {
            calls.push(["status", options]);
            return { publicId: options.publicId, status: options.status };
        },
        async settleContest(options) {
            calls.push(["settle", options]);
            return { publicId: options.publicId, status: "SETTLED" };
        },
    },
};

delete require.cache[controllerPath];
const controller = require(controllerPath);

function response() {
    return {
        statusCode: null,
        body: null,
        status(statusCode) {
            this.statusCode = statusCode;
            return this;
        },
        json(body) {
            this.body = body;
            return body;
        },
    };
}

test.beforeEach(() => {
    calls.length = 0;
});

test("Practice Admin controllers select the Practice domain without reading client mode", async () => {
    const next = (error) => {
        throw error;
    };

    const listResponse = response();
    await controller.listPractice({ query: { status: "SOON" } }, listResponse, next);
    assert.deepEqual(calls.shift(), ["list", { status: "SOON", practice: true }]);
    assert.equal(listResponse.statusCode, 200);

    const detailResponse = response();
    await controller.detailsPractice({ params: { publicId: "practice-contest" } }, detailResponse, next);
    assert.deepEqual(calls.shift(), ["details", "practice-contest", { practice: true }]);

    const clientInput = { currency: "DEMO_USDT", mode: "real", title: "Ignored by routing" };
    const createResponse = response();
    await controller.createPractice({ admin: { userId: "admin-id" }, body: clientInput }, createResponse, next);
    assert.deepEqual(calls.shift(), ["create", {
        adminUserId: "admin-id",
        input: clientInput,
        practice: true,
    }]);

    const updateResponse = response();
    await controller.updatePractice({
        admin: { userId: "admin-id" },
        params: { publicId: "practice-contest" },
        body: clientInput,
    }, updateResponse, next);
    assert.deepEqual(calls.shift(), ["update", {
        adminUserId: "admin-id",
        publicId: "practice-contest",
        input: clientInput,
        practice: true,
    }]);

    const statusResponse = response();
    await controller.changePracticeStatus({
        admin: { userId: "admin-id" },
        params: { publicId: "practice-contest" },
        body: { status: "OPEN", mode: "real" },
    }, statusResponse, next);
    assert.deepEqual(calls.shift(), ["status", {
        adminUserId: "admin-id",
        publicId: "practice-contest",
        status: "OPEN",
        reason: undefined,
        practice: true,
    }]);
    assert.equal(calls.length, 0);
});

test("Practice settlement accepts only the bounded settlement payload", async () => {
    const next = (error) => { throw error; };
    const result = response();

    await controller.settlePractice({
        admin: { userId: "admin-id" },
        params: { publicId: "practice-contest" },
        body: {
            closingValue: "25000.0000",
            settlementNotes: "Verified local reference",
            settlementSource: "NSE",
            sourceReference: "Verified local market reference",
            marketValueVerified: true,
        },
    }, result, next);

    assert.deepEqual(calls.shift(), ["settle", {
        adminUserId: "admin-id",
        publicId: "practice-contest",
        closingValue: "25000.0000",
        settlementNotes: "Verified local reference",
        settlementSource: "NSE",
        sourceReference: "Verified local market reference",
        marketValueVerified: true,
        practice: true,
    }]);

    await assert.rejects(
        controller.settlePractice({
            admin: { userId: "admin-id" },
            params: { publicId: "practice-contest" },
            body: {
                closingValue: "1",
                mode: "real",
            },
        }, response(), next),
        { statusCode: 400 }
    );
});