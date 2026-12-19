const pool = require("../config/database");
const { syncDashboardMarketPrices } = require("./market-snapshot.service");
const { autoSettleScheduledContests } = require("./admin-contest.service");
const { notifyContestLifecycle } = require("./profile-notification.service");
const { sendDueCampaigns } = require("./admin-notification.service");

const {
    collectPendingYahooObservations,
} = require("./market-settlement.service");

const SCHEDULED_TRANSITIONS = [
    { previousStatus: "SOON", nextStatus: "OPEN", dueColumn: "opens_at" },
    { previousStatus: "OPEN", nextStatus: "LIVE", dueColumn: "live_at" },
    { previousStatus: "LIVE", nextStatus: "CLOSED", dueColumn: "closes_at" },
];

const runs = new Map();

function getScheduledTransitions() {
    return SCHEDULED_TRANSITIONS.map((transition) => ({ ...transition }));
}

async function runScheduledContestLifecycle({ practice = false } = {}) {
    if (runs.has(practice)) return runs.get(practice);
    const run = (async () => {
    const automaticSettlementEnabled = practice
        ? process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED === "true"
        : process.env.DEMO_AUTO_SETTLEMENT_ENABLED !== "false";

    if (automaticSettlementEnabled && !practice) {
        await syncDashboardMarketPrices();
    }
        const client = await pool.connect();
        let transitions = [];
        try {
            await client.query("BEGIN");

            // Ordered transitions let a delayed worker catch up safely.
            for (const transition of SCHEDULED_TRANSITIONS) {
                const result = await client.query(
                    `UPDATE ${practice ? "practice.contests" : "demo_dashboard_contests"}
                     SET status = $2, updated_at = NOW()
                     WHERE lifecycle_mode = 'SCHEDULED'
                       AND status = $1
                       AND ${transition.dueColumn} <= NOW()
                     RETURNING id, public_id`,
                    [transition.previousStatus, transition.nextStatus]
                );

                for (const contest of result.rows) {
                    await client.query(
                        `INSERT INTO ${practice ? "practice.contest_lifecycle_events" : "demo_contest_lifecycle_events"}
                         (contest_id, previous_status, next_status, trigger_source)
                         VALUES ($1, $2, $3, 'SCHEDULER')`,
                        [contest.id, transition.previousStatus, transition.nextStatus]
                    );
                    transitions.push({
                        publicId: contest.public_id,
                        previousStatus: transition.previousStatus,
                        status: transition.nextStatus,
                    });
                }
            }

            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }

        if (practice && automaticSettlementEnabled) {
    try {
        const result =
            await collectPendingYahooObservations();

        if (result.captured > 0) {
            console.info(
                `[YahooSettlement] Checked ${result.checked}, ` +
                `captured ${result.captured} observations`
            );
        }
    } catch (error) {
        console.error(
            "[YahooSettlement] Collection failed:",
            error.message
        );
    }
}

const { settlements } = automaticSettlementEnabled
    ? await autoSettleScheduledContests({ practice })
    : { settlements: [] };
        for (const transition of transitions) {
            try { await notifyContestLifecycle(transition.publicId, transition.status, { practice }); }
            catch (error) { console.error(`[Notifications] Lifecycle notification skipped for ${transition.publicId}:`, error.message); }
        }
        for (const settlement of settlements) {
            try { await notifyContestLifecycle(settlement.publicId, "SETTLED", { practice }); }
            catch (error) { console.error(`[Notifications] Settlement notification skipped for ${settlement.publicId}:`, error.message); }
        }
        try { await sendDueCampaigns(); }
        catch (error) { console.error("[Notifications] Delivery job skipped:", error.message); }
        return { transitions, settlements };
    })();

    runs.set(practice, run);
    try {
        return await run;
    } finally {
        runs.delete(practice);
    }
}

function startContestLifecycleScheduler({ intervalMs = 60_000, logger = console, practice = false } = {}) {
    const safeIntervalMs = Math.max(15_000, Number(intervalMs) || 60_000);
    const tick = () => runScheduledContestLifecycle({ practice })
        .then(({ transitions, settlements }) => {
            if (transitions.length) logger.info(`[ContestLifecycle] Advanced ${transitions.length} contest(s)`);
            if (settlements.length) logger.info(`[ContestLifecycle] Automatically settled ${settlements.length} demo contest(s)`);
        })
        .catch((error) => logger.error("[ContestLifecycle] Run skipped:", error.message));

    void tick();
    const timer = setInterval(tick, safeIntervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
}

module.exports = { getScheduledTransitions, runScheduledContestLifecycle, startContestLifecycleScheduler };
