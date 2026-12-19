const { fetchDhanQuotes, isDhanConfigured } = require("./market-providers/dhan.provider");

// Map of index symbols to clean display names
const INDICES_CONFIG = [
  { symbol: "^NSEI", name: "NIFTY 50", shortName: "NIFTY 50", dhan: { exchangeSegment: "IDX_I", securityId: 13 }, fallback: { value: "24,187.65", rawValue: 24187.65, change: "+0.84%", isPositive: true } },
  { symbol: "^BSESN", name: "SENSEX", shortName: "SENSEX", dhan: { exchangeSegment: "IDX_I", securityId: 51 }, fallback: { value: "79,432.18", rawValue: 79432.18, change: "-0.31%", isPositive: false } },
  { symbol: "^NSEBANK", name: "BANK NIFTY", shortName: "BANK NIFTY", dhan: { exchangeSegment: "IDX_I", securityId: 25 }, fallback: { value: "51,843.25", rawValue: 51843.25, change: "+1.12%", isPositive: true } },
  { symbol: "^CNXIT", name: "NIFTY IT", shortName: "NIFTY IT", fallback: { value: "38,750.00", rawValue: 38750.00, change: "+1.65%", isPositive: true } },
  { symbol: "NIFTY_MIDCAP_100.NS", name: "NIFTY MIDCAP", shortName: "MIDCAP 100", fallback: { value: "13,240.50", rawValue: 13240.50, change: "+0.45%", isPositive: true } },
  { symbol: "^CNXAUTO", name: "NIFTY AUTO", shortName: "NIFTY AUTO", fallback: { value: "22,450.10", rawValue: 22450.10, change: "+0.62%", isPositive: true } },
  { symbol: "^CNXFMCG", name: "NIFTY FMCG", shortName: "NIFTY FMCG", fallback: { value: "58,120.30", rawValue: 58120.30, change: "-0.18%", isPositive: false } },
  { symbol: "^CNXPHARMA", name: "NIFTY PHARMA", shortName: "NIFTY PHARMA", fallback: { value: "21,680.00", rawValue: 21680.00, change: "+0.95%", isPositive: true } },
];

// These codes intentionally match the existing `market_instruments` records
// used by demo_dashboard_contests. Keep this registry small and explicit: a
// search result must not introduce a second contest/instrument data model.
const CONTEST_INSTRUMENT_CODES = {
  "NIFTY 50": "NIFTY50",
  SENSEX: "SENSEX",
  "BANK NIFTY": "BANKNIFTY",
  "NIFTY MIDCAP": "NIFTYMIDCAP100",
};

const CONTEST_INSTRUMENTS = INDICES_CONFIG
  .filter((config) => CONTEST_INSTRUMENT_CODES[config.name])
  .map((config) => ({
    instrumentCode: CONTEST_INSTRUMENT_CODES[config.name],
    rawSymbol: config.symbol,
    name: config.name,
    aliases: [config.name, config.shortName, config.symbol],
  }));

let cache = {
  data: null,
  lastUpdated: 0,
};

let marketRefreshPromise = null;

const CACHE_TTL_MS = 20 * 1000; // 20-second cache

const YAHOO_CHART_BASE_URL =
  "https://query1.finance.yahoo.com/v8/finance/chart";

const YAHOO_CHART_TIMEOUT_MS = 10_000;

function formatLiveDhanQuote({
  lastPrice,
  previousClose,
  exchangeSegment,
  securityId,
  exchangeUpdatedAt,
}) {
  const config = INDICES_CONFIG.find((item) =>
    item.dhan
    && item.dhan.exchangeSegment === exchangeSegment
    && Number(item.dhan.securityId) === Number(securityId)
  );
if (
  !config ||
  !Number.isFinite(Number(lastPrice)) ||
  Number(lastPrice) <= 0
) {
  return null;
}

  const previous = Number(previousClose);
  const changeValue = Number.isFinite(previous) ? Number(lastPrice) - previous : 0;
  const percentChange = Number.isFinite(previous) && previous !== 0
    ? (changeValue / previous) * 100
    : 0;
  const isPositive = changeValue >= 0;

  return {
    symbol: config.shortName,
    rawSymbol: config.symbol,
    name: config.name,
    value: Number(lastPrice).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    rawValue: Number(lastPrice),
    changeValue: `${isPositive ? "+" : ""}${changeValue.toFixed(2)}`,
    change: `${isPositive ? "+" : ""}${percentChange.toFixed(2)}%`,
    percentChange,
    isPositive,
    marketState: "REGULAR",
    currency: "INR",
    provider: "dhan-live",
    tickUpdatedAt: new Date().toISOString(),
    exchangeUpdatedAt: exchangeUpdatedAt ?? null,
  };
}

/**
 * Apply a Dhan WebSocket tick to the same normalized quote cache used by the
 * existing REST endpoint. REST remains the fallback and source of any missing
 * previous-close data.
 */
function applyDhanLiveTick(tick) {
  const existing = cache.data?.find((quote) => {
    const config = INDICES_CONFIG.find((item) => item.symbol === quote.rawSymbol);
    return config?.dhan
      && config.dhan.exchangeSegment === tick.exchangeSegment
      && Number(config.dhan.securityId) === Number(tick.securityId);
  });
  const previousClose = Number.isFinite(Number(tick.previousClose))
    ? Number(tick.previousClose)
    : Number(existing?.rawValue) - Number(existing?.changeValue || 0);
  const quote = formatLiveDhanQuote({ ...tick, previousClose });
  if (!quote) return null;

  const current = cache.data || getFallbackList();
  cache.data = current.map((item) =>
    item.rawSymbol === quote.rawSymbol ? quote : item
  );
  return quote;
}

function getDhanLiveSubscriptions() {
  return INDICES_CONFIG
    .filter((config) => config.dhan)
    .map((config) => ({
      exchangeSegment: config.dhan.exchangeSegment,
      securityId: config.dhan.securityId,
      rawSymbol: config.symbol,
    }));
}

async function fetchYahooChartQuote(symbol) {
  const url =
    `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(symbol)}` +
    "?interval=1m&range=1d";

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(YAHOO_CHART_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = new Error(
      `Yahoo Chart request failed (${response.status})`
    );

    error.status = response.status;
    throw error;
  }

  const payload = await response.json();
  const meta = payload?.chart?.result?.[0]?.meta;

  if (!meta) {
    throw new Error(
      `Yahoo Chart data unavailable for ${symbol}`
    );
  }

  const price = meta.regularMarketPrice;
  const quoteTime = meta.regularMarketTime;

  const change =
    meta.regularMarketChange ?? meta.fulldayChange;

  const percentChange =
    meta.regularMarketChangePercent ??
    meta.fulldayChangePercent;

  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(quoteTime) ||
    quoteTime <= 0 ||
    !Number.isFinite(change) ||
    !Number.isFinite(percentChange)
  ) {
    throw new Error(
      `Invalid Yahoo Chart quote for ${symbol}`
    );
  }

  return {
    symbol: meta.symbol || symbol,
    regularMarketPrice: price,
    regularMarketChange: change,
    regularMarketChangePercent: percentChange,
    regularMarketTime: new Date(quoteTime * 1000),
    currency: meta.currency || "INR",
    marketState: meta.marketState || "UNKNOWN",
    provider: "yahoo-chart",
  };
}

async function fetchYahooHistoricalCandles(
  symbol,
  { interval = "1m", range = "5d" } = {}
) {
  const supportedSymbol = CONTEST_INSTRUMENTS.some(
    (instrument) => instrument.rawSymbol === symbol
  );

  if (!supportedSymbol) {
    throw new Error("Unsupported settlement instrument");
  }

  if (!["1m", "1d"].includes(interval)) {
    throw new Error("Unsupported settlement interval");
  }

  if (range !== "5d") {
    throw new Error("Unsupported settlement range");
  }

  const url =
    `${YAHOO_CHART_BASE_URL}/${encodeURIComponent(symbol)}` +
    `?interval=${interval}&range=${range}`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(YAHOO_CHART_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = new Error(
      `Yahoo historical request failed (${response.status})`
    );

    error.status = response.status;
    throw error;
  }

  const payload = await response.json();
  const result = payload?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quotes = result?.indicators?.quote?.[0];

  if (
    payload?.chart?.error ||
    !result ||
    result.meta?.symbol !== symbol ||
    !Array.isArray(timestamps) ||
    !quotes
  ) {
    throw new Error(
      `Invalid Yahoo historical data for ${symbol}`
    );
  }

  return timestamps
    .map((timestamp, index) => {
      const open = quotes.open?.[index];
      const high = quotes.high?.[index];
      const low = quotes.low?.[index];
      const close = quotes.close?.[index];

      const valid =
        Number.isInteger(timestamp) &&
        timestamp > 0 &&
        timestamp * 1000 <= Date.now() &&
        [open, high, low, close].every(
          (value) => Number.isFinite(value) && value > 0
        ) &&
        high >= Math.max(open, close) &&
        low <= Math.min(open, close);

      if (!valid) return null;

      return {
        symbol,
        provider: "yahoo-chart",
        interval,
        timestamp: new Date(timestamp * 1000).toISOString(),
        open: open.toFixed(2),
        high: high.toFixed(2),
        low: low.toFixed(2),
        close: close.toFixed(2),
      };
    })
    .filter(Boolean);
}

function formatQuote(quote, config) {
  const currentPrice = quote?.regularMarketPrice ?? quote?.regularMarketPreviousClose ?? config.fallback.rawValue;
  const change = quote?.regularMarketChange ?? 0;
  const percentChange = quote?.regularMarketChangePercent ?? 0;
  const isPositive = change >= 0;

  const quoteTime = quote?.regularMarketTime;

const quoteUpdatedAt =
  quoteTime instanceof Date &&
  Number.isFinite(quoteTime.getTime())
    ? quoteTime.toISOString()
    : null;

  return {
    symbol: config.shortName || quote.symbol,
    rawSymbol: config.symbol,
    name: config.name || config.symbol,
    value: Number(currentPrice).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
    rawValue: currentPrice,
    changeValue: (isPositive ? "+" : "") + Number(change).toFixed(2),
    change: (isPositive ? "+" : "") + Number(percentChange).toFixed(2) + "%",
    percentChange: percentChange,
    isPositive: isPositive,
    marketState: quote?.marketState || "REGULAR",
    currency: quote?.currency || "INR",
    // Chart is the one Yahoo adapter used by the application. Keeping this
    // provider name intact lets dashboard snapshots and WebSocket updates use
    // the same validation rule.
    provider: quote?.provider || "yahoo-chart",
    quoteUpdatedAt,
  };
}

function formatDhanQuote(quote, config) {
  const isPositive = quote.changeValue >= 0;
  return {
    symbol: config.shortName,
    rawSymbol: config.symbol,
    name: config.name,
    value: quote.rawValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    rawValue: quote.rawValue,
    changeValue: `${isPositive ? "+" : ""}${quote.changeValue.toFixed(2)}`,
    change: `${isPositive ? "+" : ""}${quote.percentChange.toFixed(2)}%`,
    percentChange: quote.percentChange,
    isPositive,
    marketState: "REGULAR",
    currency: "INR",
    provider: "dhan",
  };
}

function getFallbackList() {
  return INDICES_CONFIG.map((config) => ({
    symbol: config.shortName,
    rawSymbol: config.symbol,
    name: config.name,
    value: config.fallback.value,
    rawValue: config.fallback.rawValue,
    changeValue: "+0.00",
    change: config.fallback.change,
    percentChange: 0,
    isPositive: config.fallback.isPositive,
    marketState: "CLOSED",
    currency: "INR",
    provider: "fallback",
  }));
}

function normalizeSearchQuery(value) {
  return String(value || "").trim().toLowerCase();
}

function getContestInstrumentMatches(query) {
  const normalized = normalizeSearchQuery(query);
  if (normalized === "all") return CONTEST_INSTRUMENTS;
  if (!normalized) return [];

  return CONTEST_INSTRUMENTS.filter((instrument) =>
    instrument.aliases.some((alias) => alias.toLowerCase().includes(normalized))
  );
}

function findExistingQuote(instrument) {
  const config = INDICES_CONFIG.find((item) => item.symbol === instrument.rawSymbol);
  if (!config) return null;

  const cached = cache.data?.find((item) => item.rawSymbol === instrument.rawSymbol);
  return cached || {
    symbol: config.shortName,
    rawSymbol: config.symbol,
    name: config.name,
    value: config.fallback.value,
    rawValue: config.fallback.rawValue,
    changeValue: "+0.00",
    change: config.fallback.change,
    percentChange: 0,
    isPositive: config.fallback.isPositive,
    marketState: "CLOSED",
    currency: "INR",
    provider: "fallback",
  };
}

/**
 * Search only the instruments that the current demo contest schema supports.
 * The returned instrumentCode can be passed directly to the existing admin
 * contest-create endpoint. The configured primary market provider is used for
 * the current value; Yahoo and the existing safe fallback remain available.
 */
async function searchContestInstruments(query) {
  const matches = getContestInstrumentMatches(query);
  if (!matches.length) return [];

  const market = await getLiveIndices();

  return matches.map((instrument) => {
    const formatted = market.indices.find((quote) => quote.rawSymbol === instrument.rawSymbol)
      || findExistingQuote(instrument);

    return {
      instrumentCode: instrument.instrumentCode,
      name: instrument.name,
      rawSymbol: instrument.rawSymbol,
      exchange: instrument.name === "SENSEX" ? "BSE" : "NSE",
      category: "INDEX",
      supportsDemoContest: true,
      quote: formatted,
    };
  });
}

/**
 * Fetch real live stock indices
 */
async function fetchLiveIndices(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cache.data && (now - cache.lastUpdated) < CACHE_TTL_MS) {
    return {
      indices: cache.data,
      cached: true,
      sourceUpdated: false,
      freshRawSymbols: [],
      lastUpdated: new Date(cache.lastUpdated).toISOString(),
    };
  }

  try {

    const marketProvider = String(
      process.env.MARKET_DATA_PROVIDER || "yahoo"
    ).trim().toLowerCase();

    const dhanConfigs =
      marketProvider === "dhan" && isDhanConfigured()
        ? INDICES_CONFIG.filter((config) => config.dhan)
        : [];

    let dhanQuotes = new Map();
    if (dhanConfigs.length) {
      try {
        dhanQuotes = await fetchDhanQuotes(dhanConfigs);
      } catch (error) {
        // A Dhan token/network problem must never take the existing dashboard
        // or contest creation flow offline. Yahoo remains the safe fallback.
        console.warn("[MarketService] Dhan quote fallback:", error.message);
      }
    }
    const yahooConfigs = INDICES_CONFIG.filter((config) => !dhanQuotes.has(config.symbol));
    const yahooResults = await Promise.allSettled(
      yahooConfigs.map((config) => fetchYahooChartQuote(config.symbol))
    );
    const yahooBySymbol = new Map(yahooResults.map((result, index) => [yahooConfigs[index].symbol, result]));

    const formattedList = [];
    const freshRawSymbols = [];

    INDICES_CONFIG.forEach((config) => {
      const dhanQuote = dhanQuotes.get(config.symbol);
      const yahooResult = yahooBySymbol.get(config.symbol);
      if (dhanQuote) {
        formattedList.push(formatDhanQuote(dhanQuote, config));
        freshRawSymbols.push(config.symbol);
     } else if (
  yahooResult?.status === "fulfilled" &&
  yahooResult.value &&
  Number.isFinite(yahooResult.value.regularMarketPrice) &&
  yahooResult.value.regularMarketPrice > 0 &&
  Number.isFinite(yahooResult.value.regularMarketChange) &&
  Number.isFinite(yahooResult.value.regularMarketChangePercent)
) {
        formattedList.push(formatQuote(yahooResult.value, config));
        freshRawSymbols.push(config.symbol);
      } else {
        const prev = cache.data?.find(d => d.rawSymbol === config.symbol);
        if (prev) {
          formattedList.push(prev);
        } else {
          // Use config fallback for this particular index
          formattedList.push({
            symbol: config.shortName,
            rawSymbol: config.symbol,
            name: config.name,
            value: config.fallback.value,
            rawValue: config.fallback.rawValue,
            changeValue: "+0.00",
            change: config.fallback.change,
            percentChange: 0,
            isPositive: config.fallback.isPositive,
            marketState: "CLOSED",
            currency: "INR",
            provider: "fallback",
          });
        }
      }
    });

    if (formattedList.length > 0) {
      cache.data = formattedList;
      cache.lastUpdated = now;
    }

    return {
      indices: cache.data || formattedList,
      cached: false,
      sourceUpdated: freshRawSymbols.length > 0,
      freshRawSymbols,
      lastUpdated: new Date(cache.lastUpdated || now).toISOString(),
    };
  } catch (error) {
    console.error("[MarketService] Live quote fetch fallback:", error.message);
    const fallbackData = cache.data || getFallbackList();
    return {
      indices: fallbackData,
      cached: true,
      stale: true,
      sourceUpdated: false,
      freshRawSymbols: [],
      lastUpdated: new Date(cache.lastUpdated || now).toISOString(),
    };
  }
}

async function getLiveIndices(forceRefresh = false) {
  if (marketRefreshPromise) {
    return marketRefreshPromise;
  }

  marketRefreshPromise = fetchLiveIndices(forceRefresh);

  try {
    return await marketRefreshPromise;
  } finally {
    marketRefreshPromise = null;
  }
}

async function getYahooDisplayQuotes() {
  const results = await Promise.allSettled(
    INDICES_CONFIG.map(async (config) => {
      const quote = await fetchYahooChartQuote(config.symbol);
      return formatQuote(quote, config);
    })
  );

  return results
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
}

module.exports = {
  getLiveIndices,
  INDICES_CONFIG,
  getContestInstrumentMatches,
  searchContestInstruments,
  getDhanLiveSubscriptions,
  applyDhanLiveTick,
  getYahooDisplayQuotes,
  fetchYahooHistoricalCandles,
};