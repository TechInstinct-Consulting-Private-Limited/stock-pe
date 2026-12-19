const pool = require("../config/database");

const {
    INSTRUMENT_CODE_BY_SYMBOL,
} = require("./market-snapshot.service");

const {
  fetchYahooHistoricalCandles,
} = require("./market.service");

async function captureSettlementObservation(quote) {
    if (!quote || quote.provider !== "dhan-live") {
        return false;
    }

    const instrumentCode =
        INSTRUMENT_CODE_BY_SYMBOL[quote.rawSymbol];

    const marketValue = Number(quote.rawValue);

    const exchangeTime = Date.parse(
        quote.exchangeUpdatedAt
    );

    if (
        !instrumentCode ||
        !Number.isFinite(marketValue) ||
        marketValue <= 0 ||
        !Number.isFinite(exchangeTime) ||
        exchangeTime <= 0 ||
        exchangeTime > Date.now() + 5000
    ) {
        return false;
    }

    const result = await pool.query(
        `INSERT INTO market_settlement_observations (
            instrument_id,
            provider_key,
            observation_type,
            market_value,
            exchange_at
        )
        SELECT
            instrument.id,
            'dhan-live',
            'EXCHANGE_TICK',
            $2,
            $3::timestamptz
        FROM market_instruments instrument
        WHERE instrument.code = $1
          AND instrument.is_active = TRUE
          AND EXISTS (
              SELECT 1
              FROM practice.contests contest
              WHERE contest.instrument_id = instrument.id
                AND contest.lifecycle_mode = 'SCHEDULED'
                AND contest.status IN ('SOON', 'OPEN', 'LIVE', 'CLOSED')
                AND contest.closes_at = $3::timestamptz
          )
        ON CONFLICT DO NOTHING`,
        [
            instrumentCode,
            marketValue.toFixed(4),
            new Date(exchangeTime).toISOString(),
        ]
    );

    return result.rowCount > 0;
}

const YAHOO_SETTLEMENT_DELAY_MS = 120_000;

function resolveYahooSettlementValue({
  symbol,
  contestType,
  targetAt,
  candles,
  now = Date.now(),
}) {
  const targetTime = new Date(targetAt).getTime();

  if (
    !Number.isFinite(targetTime) ||
    !Number.isFinite(now) ||
    targetTime % 60_000 !== 0 ||
    now < targetTime + YAHOO_SETTLEMENT_DELAY_MS ||
    !Array.isArray(candles)
  ) {
    return null;
  }

  const targetIST = new Date(
    targetTime + 330 * 60_000
  ).toISOString();

  const targetDate = targetIST.slice(0, 10);
  const targetClock = targetIST.slice(11, 16);

  const day = new Date(
    `${targetDate}T00:00:00Z`
  ).getUTCDay();

  // Regular trading sessions only.
  if (day === 0 || day === 6) {
    return null;
  }

  let interval;
  let observationType;
  let priceField;
  let expectedTimestamp;

  switch (contestType) {
    case "DAY_OPEN":
      if (targetClock !== "09:15") return null;

      interval = "1d";
      observationType = "DAILY_OPEN";
      priceField = "open";
      expectedTimestamp = targetTime;
      break;

    case "CLOSING":
    case "NEXT_DAY_CLOSE":
      if (targetClock !== "15:30") return null;

      interval = "1d";
      observationType = "DAILY_CLOSE";
      priceField = "close";

      expectedTimestamp = Date.parse(
        `${targetDate}T09:15:00+05:30`
      );
      break;

    case "ONE_HOUR":
    case "MIDDAY":
    case "CUSTOM":
      if (
        targetClock < "09:15" ||
        targetClock >= "15:30"
      ) {
        return null;
      }

      if (
        contestType === "ONE_HOUR" &&
        targetClock !== "10:00"
      ) {
        return null;
      }

      if (
        contestType === "MIDDAY" &&
        targetClock !== "12:00"
      ) {
        return null;
      }

      interval = "1m";
      observationType = "MINUTE_OPEN";
      priceField = "open";
      expectedTimestamp = targetTime;
      break;

    default:
      return null;
  }

  const matches = candles.filter(
    (candle) =>
      candle.symbol === symbol &&
      candle.provider === "yahoo-chart" &&
      candle.interval === interval &&
      Date.parse(candle.timestamp) === expectedTimestamp
  );

  // Missing or ambiguous data must not settle.
  if (matches.length !== 1) {
    return null;
  }

  const candle = matches[0];
  const value = candle[priceField];

  if (
    typeof value !== "string" ||
    !/^\d+\.\d{2}$/.test(value) ||
    !Number.isFinite(Number(value)) ||
    Number(value) <= 0
  ) {
    return null;
  }

  return {
    provider: "yahoo-chart",
    symbol,
    observationType,
    marketValue: Number(value).toFixed(4),
    targetAt: new Date(targetTime).toISOString(),
    sourceTimestamp: candle.timestamp,
    interval,
    priceField,
  };
}

async function fetchYahooSettlementValue({
  symbol,
  contestType,
  targetAt,
}) {
  const interval = [
    "DAY_OPEN",
    "CLOSING",
    "NEXT_DAY_CLOSE",
  ].includes(contestType)
    ? "1d"
    : "1m";

  const candles = await fetchYahooHistoricalCandles(
    symbol,
    { interval, range: "5d" }
  );

  return resolveYahooSettlementValue({
    symbol,
    contestType,
    targetAt,
    candles,
  });
}


const yahooConfirmations = new Map();

const YAHOO_CONFIRMATION_INTERVAL_MS = 60_000;
const YAHOO_CONFIRMATION_EXPIRY_MS = 600_000;

async function captureYahooSettlementObservation({
    publicId,
    candleCache = new Map(),
}) {
    const contestResult = await pool.query(
        `SELECT
            contest.id,
            contest.instrument_id,
            contest.contest_type,
            contest.closes_at,
            instrument.code AS instrument_code
         FROM practice.contests contest
         JOIN market_instruments instrument
           ON instrument.id = contest.instrument_id
         WHERE contest.public_id = $1
           AND contest.status = 'CLOSED'
           AND contest.lifecycle_mode = 'SCHEDULED'
           AND contest.settlement_policy = 'YAHOO_TARGET_MINUTE_V1'
           AND contest.closes_at <= NOW() - INTERVAL '2 minutes'
           AND instrument.is_active = TRUE`,
        [publicId]
    );

    const contest = contestResult.rows[0];

    if (!contest) return false;

    const symbol = Object.keys(
        INSTRUMENT_CODE_BY_SYMBOL
    ).find(
        key =>
            INSTRUMENT_CODE_BY_SYMBOL[key] ===
            contest.instrument_code
    );

    if (!symbol) return false;

    const interval = [
        "DAY_OPEN",
        "CLOSING",
        "NEXT_DAY_CLOSE",
    ].includes(contest.contest_type)
        ? "1d"
        : "1m";

    const cacheKey = `${symbol}:${interval}`;

    if (!candleCache.has(cacheKey)) {
        candleCache.set(
            cacheKey,
            fetchYahooHistoricalCandles(symbol, {
                interval,
                range: "5d",
            })
        );
    }

    const candles = await candleCache.get(cacheKey);

    const observation = resolveYahooSettlementValue({
        symbol,
        contestType: contest.contest_type,
        targetAt: contest.closes_at,
        candles,
    });

    const confirmationKey =
        `${contest.instrument_id}:${contest.contest_type}:` +
        new Date(contest.closes_at).toISOString();

    if (!observation) {
        yahooConfirmations.delete(confirmationKey);
        return false;
    }

    const now = Date.now();

    const signature = JSON.stringify(observation);

    const previous =
        yahooConfirmations.get(confirmationKey);

    if (
        !previous ||
        previous.signature !== signature ||
        now - previous.checkedAt >
            YAHOO_CONFIRMATION_EXPIRY_MS
    ) {
        yahooConfirmations.set(confirmationKey, {
            signature,
            checkedAt: now,
        });

        return false;
    }

    if (
        now - previous.checkedAt <
        YAHOO_CONFIRMATION_INTERVAL_MS
    ) {
        return false;
    }

    const result = await pool.query(
        `INSERT INTO market_settlement_observations (
            instrument_id,
            provider_key,
            observation_type,
            market_value,
            exchange_at,
            source_timestamp,
            source_interval,
            source_price_field
         )
         SELECT
            contest.instrument_id,
            $2,
            $3,
            $4::numeric,
            $5::timestamptz,
            $6::timestamptz,
            $7,
            $8
         FROM practice.contests contest
         WHERE contest.public_id = $1
           AND contest.status = 'CLOSED'
           AND contest.lifecycle_mode = 'SCHEDULED'
           AND contest.settlement_policy =
               'YAHOO_TARGET_MINUTE_V1'
           AND contest.closes_at = $5::timestamptz
           AND contest.contest_type = $9
           AND contest.instrument_id = $10
           AND contest.id = $11
         ON CONFLICT DO NOTHING`,
        [
            publicId,
            observation.provider,
            observation.observationType,
            observation.marketValue,
            observation.targetAt,
            observation.sourceTimestamp,
            observation.interval,
            observation.priceField,
            contest.contest_type,
            contest.instrument_id,
            contest.id,
        ]
    );

    return result.rowCount > 0;
}

let lastYahooCollectionAt = 0;
let yahooCandidateCursor = "";

async function collectPendingYahooObservations() {
    const now = Date.now();

    if (now - lastYahooCollectionAt < 60_000) {
        return { checked: 0, captured: 0 };
    }

    lastYahooCollectionAt = now;

    for (const [key, confirmation] of yahooConfirmations) {
        if (
            now - confirmation.checkedAt >
            YAHOO_CONFIRMATION_EXPIRY_MS
        ) {
            yahooConfirmations.delete(key);
        }
    }

    const candidates = await pool.query(
        `SELECT contest.public_id
         FROM practice.contests contest
         WHERE contest.status = 'CLOSED'
           AND contest.lifecycle_mode = 'SCHEDULED'
           AND contest.settlement_policy =
               'YAHOO_TARGET_MINUTE_V1'
           AND contest.closes_at <=
               NOW() - INTERVAL '2 minutes'
           AND contest.closes_at >=
               NOW() - INTERVAL '5 days'
           AND contest.public_id > $1
         ORDER BY contest.public_id
         LIMIT 50`,
        [yahooCandidateCursor]
    );

    if (!candidates.rowCount) {
        yahooCandidateCursor = "";
        return { checked: 0, captured: 0 };
    }

    const candleCache = new Map();

    let captured = 0;

    for (const contest of candidates.rows) {
        try {
            const saved =
                await captureYahooSettlementObservation({
                    publicId: contest.public_id,
                    candleCache,
                });

            if (saved) captured++;
        } catch (error) {
            console.error(
                `[YahooSettlement] ${contest.public_id}:`,
                error.message
            );
        }

        yahooCandidateCursor = contest.public_id;
    }

    if (candidates.rowCount < 50) {
        yahooCandidateCursor = "";
    }

    return {
        checked: candidates.rowCount,
        captured,
    };
}

module.exports = {
    captureSettlementObservation,
    resolveYahooSettlementValue,
    fetchYahooSettlementValue,
    captureYahooSettlementObservation,
    collectPendingYahooObservations,
};