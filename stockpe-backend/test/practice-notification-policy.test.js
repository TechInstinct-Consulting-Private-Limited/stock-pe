
const test = require("node:test");
const assert = require("node:assert/strict");

const databasePath = require.resolve("../src/config/database");
const servicePath = require.resolve(
    "../src/services/profile-notification.service"
);

function setup(options = {}) {
    const calls = [];
    const recipients = [];
    const delivered = new Set();

    let connects = 0;
    let releases = 0;

    const client = {
        async query(sql, params = []) {
            calls.push({ sql, params });

            if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) {
                return { rowCount: 0, rows: [] };
            }

            if (sql.includes("FROM practice.contests")) {
                assert.match(sql, /status\s*=\s*'LIVE'/);
                assert.match(sql, /FOR SHARE/);

                if (options.missingContest) {
                    return { rowCount: 0, rows: [] };
                }

                return {
                    rowCount: 1,
                    rows: [{ id: "contest-1", title: "NIFTY50" }]
                };
            }

            if (sql.includes("FROM demo_dashboard_contests")) {
                return {
                    rowCount: 1,
                    rows: [{ title: "Legacy contest" }]
                };
            }

            if (sql.includes("FROM practice.contest_entries")) {
                assert.match(sql, /status\s*=\s*'ACTIVE'/);
                assert.match(sql, /SELECT DISTINCT user_id/);
                assert.deepEqual(params, ["contest-1"]);

                const rows = (options.participants || []).map(
                    user_id => ({ user_id })
                );

                return { rowCount: rows.length, rows };
            }

            if (sql.includes("INSERT INTO profile_notifications")) {
                if (sql.includes("FROM users u")) {
                    return {
                        rowCount: 1,
                        rows: [{ id: "broadcast-1" }]
                    };
                }

                assert.match(sql, /ON CONFLICT/);

                const key = `${params[0]}:${params[7]}`;

                if (delivered.has(key)) {
                    return { rowCount: 0, rows: [] };
                }

                delivered.add(key);
                recipients.push(params[0]);

                return {
                    rowCount: 1,
                    rows: [{ id: `notification-${recipients.length}` }]
                };
            }

            if (sql.includes("INSERT INTO notification_deliveries")) {
                if (options.failDelivery) {
                    throw new Error("Delivery insert failed");
                }

                return { rowCount: 1, rows: [] };
            }

            throw new Error(`Unexpected SQL: ${sql}`);
        },

        release() {
            releases++;
        }
    };

    require.cache[databasePath] = {
        id: databasePath,
        filename: databasePath,
        loaded: true,
        exports: {
            async connect() {
                connects++;
                return client;
            }
        }
    };

    delete require.cache[servicePath];

    const service = require(servicePath);

    return {
        service,
        client,
        calls,
        recipients,
        get connects() {
            return connects;
        },
        get releases() {
            return releases;
        }
    };
}

test("Practice creation does not broadcast notifications", async () => {
    const ctx = setup();

    const result = await ctx.service.notifyContestCreated(
        ctx.client,
        {
            practice: true,
            publicId: "practice-1",
            title: "NIFTY50",
            opensAt: new Date()
        }
    );

    assert.deepEqual(result, []);
    assert.equal(ctx.calls.length, 0);
    assert.equal(ctx.connects, 0);
});

for (const status of [
    "SOON",
    "OPEN",
    "CLOSED",
    "SETTLED",
    "CANCELLED"
]) {
    test(`Practice ${status} suppresses global broadcasts`, async () => {
        const ctx = setup();

        const result = await ctx.service.notifyContestLifecycle(
            "practice-1",
            status,
            { practice: true }
        );

        assert.deepEqual(result, []);
        assert.equal(ctx.connects, 0);
        assert.equal(ctx.calls.length, 0);
    });
}

test("Practice LIVE notifies only joined active participants", async () => {
    const ctx = setup({
        participants: ["user-1", "user-2"]
    });

    const result = await ctx.service.notifyContestLifecycle(
        "practice-1",
        "LIVE",
        { practice: true }
    );

    assert.equal(result.length, 2);
    assert.deepEqual(ctx.recipients, ["user-1", "user-2"]);

    assert.equal(
        ctx.calls.some(call => call.sql.includes("FROM users u")),
        false
    );

    const inserts = ctx.calls.filter(call =>
        call.sql.includes("INSERT INTO profile_notifications")
    );

    for (const insert of inserts) {
        assert.equal(insert.params[1], "CONTEST_LIVE");
        assert.equal(insert.params[6], "/events/practice-1");
        assert.equal(
            insert.params[7],
            "practice-contest:practice-1:live"
        );
    }

    assert.equal(ctx.calls.at(-1).sql, "COMMIT");
    assert.equal(ctx.releases, 1);
});

test("Practice LIVE without participants creates no notifications", async () => {
    const ctx = setup();

    const result = await ctx.service.notifyContestLifecycle(
        "practice-1",
        "LIVE",
        { practice: true }
    );

    assert.deepEqual(result, []);
    assert.deepEqual(ctx.recipients, []);

    assert.equal(
        ctx.calls.some(call =>
            call.sql.includes("INSERT INTO profile_notifications")
        ),
        false
    );

    assert.equal(ctx.calls.at(-1).sql, "COMMIT");
    assert.equal(ctx.releases, 1);
});

test("Repeated Practice LIVE does not duplicate notifications", async () => {
    const ctx = setup({
        participants: ["user-1", "user-2"]
    });

    const first = await ctx.service.notifyContestLifecycle(
        "practice-1",
        "LIVE",
        { practice: true }
    );

    const second = await ctx.service.notifyContestLifecycle(
        "practice-1",
        "LIVE",
        { practice: true }
    );

    assert.equal(first.length, 2);
    assert.deepEqual(second, []);
    assert.deepEqual(ctx.recipients, ["user-1", "user-2"]);

    assert.equal(
        ctx.calls.filter(call =>
            call.sql.includes("INSERT INTO notification_deliveries")
        ).length,
        4
    );

    assert.equal(ctx.releases, 2);
});

test("Stale or missing Practice LIVE contest is skipped", async () => {
    const ctx = setup({
        missingContest: true,
        participants: ["user-1"]
    });

    const result = await ctx.service.notifyContestLifecycle(
        "practice-1",
        "LIVE",
        { practice: true }
    );

    assert.deepEqual(result, []);
    assert.deepEqual(ctx.recipients, []);

    assert.equal(
        ctx.calls.some(call =>
            call.sql.includes("FROM practice.contest_entries")
        ),
        false
    );

    assert.equal(ctx.calls.at(-1).sql, "COMMIT");
    assert.equal(ctx.releases, 1);
});

test("Practice LIVE notification failure rolls back transaction", async () => {
    const ctx = setup({
        participants: ["user-1"],
        failDelivery: true
    });

    await assert.rejects(
        ctx.service.notifyContestLifecycle(
            "practice-1",
            "LIVE",
            { practice: true }
        ),
        /Delivery insert failed/
    );

    assert.equal(ctx.calls.at(-1).sql, "ROLLBACK");
    assert.equal(ctx.releases, 1);

    assert.equal(
        ctx.calls.some(call => call.sql === "COMMIT"),
        false
    );
});

test("Legacy creation retains verified-user broadcast", async () => {
    const ctx = setup();

    const result = await ctx.service.notifyContestCreated(
        ctx.client,
        {
            publicId: "legacy-1",
            title: "Legacy contest",
            opensAt: new Date(),
            practice: false
        }
    );

    assert.equal(result.length, 1);

    const broadcast = ctx.calls.find(call =>
        call.sql.includes("FROM users u")
    );

    assert.ok(broadcast);
    assert.equal(broadcast.params[0], "CONTEST_CREATED");
    assert.equal(broadcast.params[6], "contest:legacy-1:created");
});

for (const status of ["OPEN", "LIVE", "CLOSED", "SETTLED"]) {
    test(`Legacy ${status} retains existing broadcast`, async () => {
        const ctx = setup();

        const result = await ctx.service.notifyContestLifecycle(
            "legacy-1",
            status,
            { practice: false }
        );

        assert.equal(result.length, 1);

        const broadcast = ctx.calls.find(call =>
            call.sql.includes("FROM users u")
        );

        assert.ok(broadcast);
        assert.equal(broadcast.params[0], `CONTEST_${status}`);

        assert.equal(
            broadcast.params[6],
            `contest:legacy-1:${status.toLowerCase()}`
        );

        assert.equal(ctx.calls.at(-1).sql, "COMMIT");
        assert.equal(ctx.releases, 1);
    });
}
