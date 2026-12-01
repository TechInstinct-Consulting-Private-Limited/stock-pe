import React, { useEffect, useState } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { getLiveIndices } from "../services/api";
import {
  subscribeToLiveMarket,
  subscribeToDisplayMarket,
  usePriceMovement,
} from "../services/liveMarketStream";


const FALLBACK_INDICES = [
  {
    symbol: "NIFTY 50",
    rawSymbol: "^NSEI",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "SENSEX",
    rawSymbol: "^BSESN",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "BANK NIFTY",
    rawSymbol: "^NSEBANK",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "MIDCAP",
    rawSymbol: "NIFTY_MIDCAP_100.NS",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "NIFTY IT",
    rawSymbol: "^CNXIT",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "NIFTY AUTO",
    rawSymbol: "^CNXAUTO",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "NIFTY FMCG",
    rawSymbol: "^CNXFMCG",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
  {
    symbol: "NIFTY PHARMA",
    rawSymbol: "^CNXPHARMA",
    value: "Loading…",
    change: null,
    isPositive: true,
  },
];

function sanitizeMarketQuote(quote) {
  const price = Number(quote.rawValue);

  if (
    quote.provider === "fallback" ||
    !Number.isFinite(price) ||
    price <= 0
  ) {
    return {
      ...quote,
      value: "Live price unavailable",
      change: null,
      rawValue: null,
      percentChange: null,
      isPositive: null,
      provider: null,
    };
  }

  return quote;
}

export default function MarketTicker() {
  const [scrollAnim] = useState(() => new Animated.Value(0));
  const [indices, setIndices] = useState(FALLBACK_INDICES);
  const [displayPrices, setDisplayPrices] = useState({});

  useEffect(() => {
    let isMounted = true;


async function fetchMarketData() {
  try {
    const res = await getLiveIndices();

    if (
      isMounted &&
      Array.isArray(res?.data) &&
      res.data.length > 0
    ) {
      setIndices(res.data.map(sanitizeMarketQuote));
    }
  } catch (_error) {
    // Preserve the last received quotes.
    // Never generate artificial market prices.
  }
}


    fetchMarketData();

    // Auto-refresh every 30 seconds
    const interval = setInterval(fetchMarketData, 30000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    return subscribeToLiveMarket((updates) => {
      setIndices((current) => {
        const updateBySymbol = new Map(
          updates.map((item) => [
            item.rawSymbol || item.symbol,
            sanitizeMarketQuote(item),
          ])
        );

        return current.map(
          (item) =>
            updateBySymbol.get(item.rawSymbol || item.symbol) ||
            item
        );
      });
    });
  }, []);

  useEffect(() => {
  return subscribeToDisplayMarket((updates) => {
    setDisplayPrices((current) => {
      const next = { ...current };

      for (const quote of updates) {
        if (!quote?.rawSymbol) continue;

        next[quote.rawSymbol] = quote;
      }

      return next;
    });
  });
}, []);

  // Repeat items to create an uninterrupted continuous ribbon
  const liveIndices = indices.map((item) => {
  const latestQuote = displayPrices[item.rawSymbol];

  return latestQuote
    ? {
        ...item,
        ...latestQuote,
      }
    : item;
});
  const repeatCount = Math.max(6, Math.ceil(30 / (indices.length || 1)));
  const tickerItems = Array(repeatCount)
    .fill(liveIndices)
    .flat();

  useEffect(() => {
    // Universal loop on Web, iOS, and Android
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(scrollAnim, {
          toValue: -1400,
          duration: 20000,
          easing: Easing.linear,
          useNativeDriver: false,
        }),
        Animated.timing(scrollAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: false,
        }),
      ])
    );

    animation.start();

    return () => animation.stop();
  }, [scrollAnim, indices.length]);

  return (
    <View style={styles.tickerWrapper}>
      <Animated.View
        style={[
          styles.animatedRow,
          {
            transform: [{ translateX: scrollAnim }],
          },
        ]}
      >
        {tickerItems.map((item, index) => (
          <View key={`${item.symbol || item.rawSymbol}-${index}`} style={styles.tickerItem}>
            <Text style={styles.symbolText}>{item.symbol || item.name}</Text>
       <TickerPrice item={item} />

      <View
        style={[
          styles.changeTag,
          !Number.isFinite(Number.parseFloat(item.change))
            ? styles.neutralTag
            : item.isPositive
              ? styles.greenTag
              : styles.redTag,
        ]}
      >
        <Text
          style={[
            styles.changeText,
            !Number.isFinite(Number.parseFloat(item.change))
              ? styles.neutralText
              : item.isPositive
                ? styles.greenText
                : styles.redText,
          ]}
        >
          {!Number.isFinite(Number.parseFloat(item.change))
            ? "Syncing"
            : `${item.isPositive ? "\u2197" : "\u2198"} ${item.change}`}
        </Text>
      </View>

            {String(item.provider || "").startsWith("dhan") && (
              <View style={styles.livePill}>
                <View style={styles.liveDot} />
                <Text style={styles.livePillText}>LIVE</Text>
              </View>
            )}
            <View style={styles.divider} />
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

function TickerPrice({ item }) {
  const priceColor = usePriceMovement(
    item.value,
    item.rawSymbol || item.symbol
  );

  return (
    <Text
      style={[
        styles.valueText,
        priceColor ? { color: priceColor } : null,
        priceColor
          ? {
              backgroundColor:
                priceColor === "#16A34A" ? "#DCFCE7" : "#FEE2E2",
              borderRadius: 4,
            }
          : null,
      ]}
    >
      {item.value}
    </Text>
  );
}

const styles = StyleSheet.create({
  tickerWrapper: {
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    paddingVertical: 7,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.02,
    shadowRadius: 2,
    elevation: 1,
    width: "100%",
  },

  neutralTag: {
  backgroundColor: "#F1F5F9",
},
neutralText: {
  color: "#64748B",
},
  animatedRow: {
    flexDirection: "row",
    alignItems: "center",
    width: 8000, // Wide track ensuring continuous strip
  },
  tickerItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 4,
    flexShrink: 0,
  },
  symbolText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#64748B",
    letterSpacing: 0.4,
    marginRight: 6,
  },
  valueText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: "#0F172A",
    marginRight: 6,
    letterSpacing: -0.2,
  },
  changeTag: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  greenTag: {
    backgroundColor: "#E6FBF3",
  },
  redTag: {
    backgroundColor: "#FEE2E2",
  },
  changeText: {
    fontSize: 10,
    fontWeight: "800",
  },
  greenText: {
    color: "#00C987",
  },
  redText: {
    color: "#EF4444",
  },
  divider: {
    width: 1,
    height: 14,
    backgroundColor: "#E2E8F0",
    marginHorizontal: 12,
  },
  livePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    marginLeft: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: "#E6FBF3",
  },
  liveDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#00C987",
  },
  livePillText: {
    fontSize: 8,
    fontWeight: "900",
    color: "#059669",
    letterSpacing: 0.25,
  },
});
