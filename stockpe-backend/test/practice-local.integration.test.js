"use strict";

// This suite only runs against a disposable database that the caller creates
// for the test run. It never targets the normal local database or production.
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ quiet: true });

const enabled = process.env.RUN_PRACTICE_INTEGRATION === "true";
const databaseName = process.env.DB_NAME || "";
const safeDatabase = /^marketpe_practice_it_[a-z0-9_]+$/i.test(databaseName);

test("Practice lifecycle and wallet integration", { skip: !enabled || !safeDatabase }, async () => {
    if (!safeDatabase || process.env.NODE_ENV === "production") {
        throw new Error("Practice integration tests require a disposable non-production database");
    }

    const pool = require("../src/config/database");
    const { joinDemoContest } = require("../src/services/demo-contest.service");
    const { changeContestStatus, settleContest, autoSettleScheduledContests } = require("../src/services/admin-contest.service");
    const { runScheduledContestLifecycle } = require("../src/services/contest-lifecycle.service");

    const now = Date.now();
    const suffix = `${process.pid}${now}`;
    const mobile = (offset) => `8${String((now + offset) % 1_000_000_000).padStart(9, "0")}`;
    const users = [];
    try {
        for (let index = 0; index < 3; index += 1) {
            const row = await pool.query(
                "INSERT INTO users (mobile,password_hash,mobile_verified) VALUES ($1,'integration-only',TRUE) RETURNING id",
                [mobile(index)]
            );
            users.push(row.rows[0].id);
        }
        await pool.query("INSERT INTO admin_accounts (user_id,role) VALUES ($1,'SUPER_ADMIN')", [users[0]]);
        const instrument = await pool.query("SELECT id FROM market_instruments WHERE code='NIFTY50'");
        assert.equal(instrument.rowCount, 1);

        const createContest = async ({ publicId, status = "OPEN", capacity = 2, entry = "10000000", poolAmount = "100000000", lifecycle = "MANUAL", opensAt, liveAt, closesAt }) => {
            const result = await pool.query(
                `INSERT INTO practice.contests (
                    public_id,instrument_id,title,question,status,entry_atomic,prize_pool_atomic,
                    player_capacity,opens_at,live_at,closes_at,lifecycle_mode,contest_type,
                    settlement_source,prize_distribution
                 ) VALUES ($1,$2,'Integration Practice','Test only',$3,$4,$5,$6,$7,$8,$9,$10,'CUSTOM','integration test',$11)
                 RETURNING id`,
                [
                    publicId, instrument.rows[0].id, status, entry, poolAmount, capacity,
                    opensAt || new Date(now - 60_000), liveAt || new Date(now + 60_000),
                    closesAt || new Date(now + 120_000), lifecycle,
                    JSON.stringify([{ label: "1st", startRank: 1, endRank: 1, percent: 100 }]),
                ]
            );
            return result.rows[0].id;
        };

        const joinId = `practice-it-join-${suffix}`;
        await createContest({ publicId: joinId, capacity: 1 });
        await joinDemoContest({ userId: users[1], publicId: joinId, predictionValue: "25000.1234", practice: true });
        await assert.rejects(
            joinDemoContest({ userId: users[1], publicId: joinId, predictionValue: "25000.1234", practice: true }),
            /already joined/i
        );
        await assert.rejects(
            joinDemoContest({ userId: users[2], publicId: joinId, predictionValue: "25000.1234", practice: true }),
            /full/i
        );
        const joinedWallet = await pool.query("SELECT available_atomic::text,reserved_atomic::text FROM practice.wallets WHERE user_id=$1", [users[1]]);
        assert.deepEqual(joinedWallet.rows[0], { available_atomic: "90000000", reserved_atomic: "10000000" });

        const cancelId = `practice-it-cancel-${suffix}`;
        await createContest({ publicId: cancelId });
        await joinDemoContest({ userId: users[2], publicId: cancelId, predictionValue: "25000.0000", practice: true });
        await changeContestStatus({ adminUserId: users[0], publicId: cancelId, status: "CANCELLED", reason: "integration cancellation", practice: true });
        const cancelled = await pool.query(
            `SELECT entry.status,wallet.available_atomic::text,wallet.reserved_atomic::text
             FROM practice.contest_entries entry JOIN practice.wallets wallet ON wallet.user_id=entry.user_id
             JOIN practice.contests contest ON contest.id=entry.contest_id WHERE contest.public_id=$1`,
            [cancelId]
        );
        assert.deepEqual(cancelled.rows[0], { status: "CANCELLED", available_atomic: "100000000", reserved_atomic: "0" });

        const winId = `practice-it-win-${suffix}`;
        await createContest({ publicId: winId });
        await joinDemoContest({ userId: users[1], publicId: winId, predictionValue: "25000.0000", practice: true });
        await changeContestStatus({ adminUserId: users[0], publicId: winId, status: "LIVE", practice: true });
        await changeContestStatus({ adminUserId: users[0], publicId: winId, status: "CLOSED", practice: true });
        await settleContest({ adminUserId: users[0], publicId: winId, closingValue: "25000.0000", practice: true });
        const won = await pool.query(
            `SELECT entry.status,entry.reward_atomic::text,entry.settlement_rank,wallet.available_atomic::text,wallet.reserved_atomic::text
             FROM practice.contest_entries entry JOIN practice.wallets wallet ON wallet.user_id=entry.user_id
             JOIN practice.contests contest ON contest.id=entry.contest_id WHERE contest.public_id=$1`,
            [winId]
        );
        assert.deepEqual(won.rows[0], { status: "WON", reward_atomic: "100000000", settlement_rank: 1, available_atomic: "180000000", reserved_atomic: "10000000" });

        const scheduledId = `practice-it-scheduled-${suffix}`;
        const closesAt = new Date(now - 2_000);
        const scheduledContestId = await createContest({
            publicId: scheduledId,
            status: "SOON",
            lifecycle: "SCHEDULED",
            opensAt: new Date(now - 60_000),
            liveAt: new Date(now - 30_000),
            closesAt,
        });
        await pool.query(
            "INSERT INTO market_price_snapshots (instrument_id,value,change_percent,observed_at,provider_key) VALUES ($1,'25123.4567','0',$2,'integration-provider')",
            [instrument.rows[0].id, closesAt]
        );
        const previousAuto = process.env.DEMO_AUTO_SETTLEMENT_ENABLED;
        process.env.DEMO_AUTO_SETTLEMENT_ENABLED = "false";
        try {
            const lifecycle = await runScheduledContestLifecycle({ practice: true });
            assert.deepEqual(lifecycle.transitions.map((item) => item.status), ["OPEN", "LIVE", "CLOSED"]);
        } finally {
            if (previousAuto === undefined) delete process.env.DEMO_AUTO_SETTLEMENT_ENABLED;
            else process.env.DEMO_AUTO_SETTLEMENT_ENABLED = previousAuto;
        }
        const automatic = await autoSettleScheduledContests({ practice: true });
        assert.equal(automatic.settlements.length, 1);
        const settled = await pool.query(
            "SELECT status,settlement_value::text,settlement_source FROM practice.contests WHERE id=$1",
            [scheduledContestId]
        );
        assert.equal(settled.rows[0].status, "SETTLED");
        assert.equal(settled.rows[0].settlement_value, "25123.4567");
        assert.match(settled.rows[0].settlement_source, /^Verified integration-provider snapshot at /);
    } finally {
        await pool.end();
    }
});
