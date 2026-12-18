"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const controllerPath = path.resolve(
    __dirname,
    "../src/web/controllers/practice-participation.controller.js"
);

function loadController(calls) {
    const originalLoad = Module._load;

    Module._load = function load(request, parent, isMain) {
        if (
            parent?.filename === controllerPath &&
            request === "../services/practice-participation.service"
        ) {
            return {
                practiceWallet: async (...args) => {
                    calls.push(["wallet", args]);
                    return { mode: "practice" };
                },
                practiceTransactions: async (...args) => {
                    calls.push(["transactions", args]);
                    return { transactions: [] };
                },
                myPracticeContests: async (...args) => {
                    calls.push(["mine", args]);
                    return { entries: [] };
                },
                participation: async (...args) => {
                    calls.push(["participation", args]);
                    return { mode: "practice" };
                },
                joinPracticeContest: async (...args) => {
                    calls.push(["join", args]);
                    return { participation: { mode: "practice" } };
                },
            };
        }

        return originalLoad.apply(this, arguments);
    };

    try {
        delete require.cache[controllerPath];
        return require(controllerPath);
    } finally {
        Module._load = originalLoad;
        delete require.cache[controllerPath];
    }
}

function response() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

test("Practice controllers select the immutable server-side Practice domain", async () => {
    const calls = [];
    const controller = loadController(calls);
    const next = (error) => { throw error; };

    await controller.wallet({ webAuth: { userId: "user-1" } }, response(), next);
    await controller.status(
        { webAuth: { userId: "user-1" }, params: { publicId: "nifty-50" } },
        response(),
        next
    );
    await controller.join(
        {
            webAuth: { userId: "user-1" },
            params: { publicId: "nifty-50" },
            body: { predictionValue: "25000.125" },
        },
        response(),
        next
    );
    await controller.transactions({ webAuth: { userId: "user-1" }, query: { page: "1" } }, response(), next);
    await controller.mine({ webAuth: { userId: "user-1" }, query: { status: "ALL" } }, response(), next);

    for (const [, args] of calls.filter(([name]) => ["wallet", "participation", "join"].includes(name))) {
        assert.deepEqual(args.at(-1), { practice: true });
    }
    assert.deepEqual(calls.find(([name]) => name === "transactions")?.[1], ["user-1", { page: "1" }]);
    assert.deepEqual(calls.find(([name]) => name === "mine")?.[1], ["user-1", "ALL"]);
});

test("Practice join rejects client-selected Real or currency fields before service selection", async () => {
    const calls = [];
    const controller = loadController(calls);
    let forwardedError;

    await controller.join(
        {
            webAuth: { userId: "user-1" },
            params: { publicId: "nifty-50" },
            body: { predictionValue: "25000", mode: "real" },
        },
        response(),
        (error) => { forwardedError = error; }
    );

    assert.equal(forwardedError.code, "VALIDATION_ERROR");
    assert.equal(calls.length, 0);
});

test("Practice join preserves an exact decimal prediction string for NUMERIC persistence", async () => {
    const calls = [];
    const controller = loadController(calls);

    await controller.join(
        {
            webAuth: { userId: "user-1" },
            params: { publicId: "nifty-50" },
            body: { predictionValue: "9007199254740999.1234" },
        },
        response(),
        (error) => { throw error; }
    );

    assert.equal(calls.find(([name]) => name === "join")[1][2], "9007199254740999.1234");
});
