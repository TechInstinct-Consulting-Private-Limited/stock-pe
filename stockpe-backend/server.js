require("dotenv").config();

const http = require("http");
const app = require("./src/app");
const { startContestLifecycleScheduler } = require("./src/services/contest-lifecycle.service");
const { startNotificationDeliveryWorker } = require("./src/services/notification-delivery-worker.service");
const marketService = require("./src/services/market.service");
const { startDhanLiveFeed } = require("./src/services/dhan-live-feed.service");
const { attachMarketLiveBroadcast } = require("./src/services/market-live-broadcast.service");

const {
    captureSettlementObservation,
} = require("./src/services/market-settlement.service");

const PORT = process.env.PORT || 5000;
const lifecycleIntervalMs = Number(process.env.CONTEST_LIFECYCLE_INTERVAL_MS || 15_000);
// The legacy scheduler remains unchanged. Practice requires its own explicit
// operator acknowledgement in addition to both fail-closed Practice flags.
const practiceLifecycleEnabled =
    process.env.PRACTICE_MODE_ENABLED === "true" &&
    process.env.PRACTICE_CONTESTS_ENABLED === "true" &&
    process.env.PRACTICE_CONTEST_LIFECYCLE_ENABLED === "true";

const server = http.createServer(app);
const marketLiveBroadcast = attachMarketLiveBroadcast(server, {
    getInitialIndices: async () => (await marketService.getLiveIndices()).indices,
    intervalMs: Number(process.env.MARKET_LIVE_BROADCAST_INTERVAL_MS || 500),
});
const dhanLiveFeed = startDhanLiveFeed({
    subscriptions: marketService.getDhanLiveSubscriptions(),

    onTick: (tick) => {
        const quote = marketService.applyDhanLiveTick(tick);

        if (!quote) return;

        marketLiveBroadcast.publish(quote);

        if (
            process.env.MARKET_SETTLEMENT_CAPTURE_ENABLED
            === "true"
        ) {
            captureSettlementObservation(quote)
                .catch((error) => {
                    console.error(
                        "[MarketSettlement] Capture failed:",
                        error.message
                    );
                });
        }
    },
});

// Yahoo Chart is the normalized fallback source for display prices. Dhan live
// ticks remain preferred when the Dhan connection is configured.
const yahooDisplayEnabled =
    process.env.MARKET_YAHOO_DISPLAY_ENABLED !== "false";

const yahooDisplayIntervalMs = Math.max(
    2000,
    Number(process.env.MARKET_YAHOO_DISPLAY_INTERVAL_MS) || 15000
);

const lastYahooDisplayQuotes = new Map();

let yahooDisplayTimer;
let yahooDisplayStopped = false;
let wasYahooMarketOpen = false;
let lastClosedFetchAt = 0;

function isIndianMarketHours() {
    const now = new Date(Date.now() + 330 * 60 * 1000);

    const day = now.getUTCDay();
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();

    return (
        day >= 1 &&
        day <= 5 &&
        minutes >= 555 &&
        minutes < 930
    );
}



async function refreshYahooDisplayPrices() {
    if (yahooDisplayStopped) return;

    let nextDelay = yahooDisplayIntervalMs;
    const startedAt = Date.now();

    try {
        const marketOpen = isIndianMarketHours();

        const shouldFetch =
            marketOpen ||
            wasYahooMarketOpen ||
            Date.now() - lastClosedFetchAt >= 15 * 60 * 1000;

        wasYahooMarketOpen = marketOpen;

        if (shouldFetch) {
            if (!marketOpen) {
                lastClosedFetchAt = Date.now();
                nextDelay = 60000;
            }

            const quotes =
                await marketService.getYahooDisplayQuotes();

            const changedQuotes = [];

            if (quotes.length < marketService.INDICES_CONFIG.length) {
                nextDelay = 60000;
            }

            for (const quote of quotes) {
                if (yahooDisplayStopped) break;

                if (
                    !quote?.rawSymbol ||
                    quote.provider !== "yahoo-chart" ||
                    !Number.isFinite(quote.rawValue) ||
                    quote.rawValue <= 0 ||
                    !Number.isFinite(quote.percentChange)
                ) {
                    continue;
                }

                const quoteTime = Date.parse(quote.quoteUpdatedAt);

                if (
                    !Number.isFinite(quoteTime) ||
                    quoteTime <= 0 ||
                    quoteTime > Date.now() + 60000
                ) {
                    continue;
                }

                const previous =
                    lastYahooDisplayQuotes.get(quote.rawSymbol);

                if (
                    previous &&
                    quoteTime < Date.parse(previous.quoteUpdatedAt)
                ) {
                    continue;
                }

                lastYahooDisplayQuotes.set(
                    quote.rawSymbol,
                    quote
                );

                if (
                    !previous ||
                    previous.rawValue !== quote.rawValue ||
                    previous.percentChange !== quote.percentChange ||
                    previous.quoteUpdatedAt !== quote.quoteUpdatedAt
                ) {
                    changedQuotes.push(quote);
                }
            }

            if (
                !yahooDisplayStopped &&
                changedQuotes.length
            ) {
                marketLiveBroadcast.publishDisplay(changedQuotes);
            }
        } else {
            nextDelay = 60000;
        }
    } catch (error) {
        nextDelay = 60000;

        console.warn(
            "[YahooDisplay] Refresh failed:",
            error.message
        );
    } finally {
        if (!yahooDisplayStopped) {
            const elapsed = Date.now() - startedAt;

            const delay =
                nextDelay === yahooDisplayIntervalMs
                    ? Math.max(250, nextDelay - elapsed)
                    : nextDelay;

            yahooDisplayTimer = setTimeout(
                refreshYahooDisplayPrices,
                delay
            );
        }
    }
}


if (yahooDisplayEnabled) {
    refreshYahooDisplayPrices();
}

server.listen(PORT, () => {
    console.log(`StockPE Backend running on port ${PORT}`);
});

const stopContestLifecycleScheduler = startContestLifecycleScheduler({ intervalMs: lifecycleIntervalMs });
const stopPracticeContestLifecycleScheduler = practiceLifecycleEnabled
    ? startContestLifecycleScheduler({ intervalMs: lifecycleIntervalMs, practice: true })
    : () => {};
const stopEmbeddedNotificationWorker = process.env.NOTIFICATION_DELIVERY_MODE === "separate"
    ? () => {}
    : startNotificationDeliveryWorker({ intervalMs: Number(process.env.NOTIFICATION_DELIVERY_INTERVAL_MS || 15_000) });

function shutdown() {
    yahooDisplayStopped = true;
    clearTimeout(yahooDisplayTimer);

    stopContestLifecycleScheduler();
    stopPracticeContestLifecycleScheduler();
    stopEmbeddedNotificationWorker();
    dhanLiveFeed.stop();
    marketLiveBroadcast.close();

    server.close(() => process.exit(0));
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
