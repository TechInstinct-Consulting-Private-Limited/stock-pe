import { useEffect, useRef, useState } from "react";
import { getApiBaseUrl } from "./api";

const listeners = new Set();
const displayListeners = new Set();
const displayQuotes = new Map();

let socket;
let reconnectTimer;
let reconnectAttempt = 0;

function getStreamUrl() {
  return (
    getApiBaseUrl()
      .replace(/^http/i, "ws")
      .replace(/\/$/, "") + "/market/live"
  );
}

function hasSubscribers() {
  return listeners.size > 0 || displayListeners.size > 0;
}

function emit(quotes) {
  if (!Array.isArray(quotes) || !quotes.length) return;

  listeners.forEach((listener) => listener(quotes));
}


function emitDisplay(quotes) {
  if (!Array.isArray(quotes) || !quotes.length) return;

  const acceptedQuotes = [];

  for (const quote of quotes) {
    if (!quote?.rawSymbol) continue;

    if (quote.provider !== "yahoo-chart") {
      continue;
    }

    if (
      !Number.isFinite(quote.rawValue) ||
      quote.rawValue <= 0 ||
      !Number.isFinite(quote.percentChange)
    ) {
      continue;
    }

    const incomingTime = Date.parse(quote.quoteUpdatedAt);

    if (
      !Number.isFinite(incomingTime) ||
      incomingTime <= 0 ||
      incomingTime > Date.now() + 60000
    ) {
      continue;
    }

    const previous = displayQuotes.get(quote.rawSymbol);

    if (
      previous &&
      incomingTime < Date.parse(previous.quoteUpdatedAt)
    ) {
      continue;
    }

    displayQuotes.set(quote.rawSymbol, quote);

    acceptedQuotes.push(quote);
  }

  if (!acceptedQuotes.length) return;

  displayListeners.forEach((listener) =>
    listener(acceptedQuotes)
  );
}


function scheduleReconnect() {
  if (!hasSubscribers() || reconnectTimer) return;

  const delay = Math.min(
    30000,
    1000 * 2 ** reconnectAttempt
  );

  reconnectAttempt += 1;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    connect();
  }, delay);
}
function connect() {
  if (socket || reconnectTimer || !hasSubscribers()) return;

  try {
    const currentSocket = new WebSocket(getStreamUrl());

    socket = currentSocket;

    currentSocket.onopen = () => {
      if (socket !== currentSocket) return;

      reconnectAttempt = 0;
    };

    currentSocket.onmessage = (event) => {
      if (socket !== currentSocket) return;

      try {
        const payload = JSON.parse(event.data);

        if (
          payload?.type === "market_tick" ||
          payload?.type === "market_snapshot"
        ) {
          emit(payload.data);
        }

        if (
          payload?.type === "market_display_tick" ||
          payload?.type === "market_display_snapshot"
        ) {
          emitDisplay(payload.data);
        }
      } catch (_) {}
    };

    currentSocket.onerror = () => {
      currentSocket.close();
    };

    currentSocket.onclose = () => {
      if (socket !== currentSocket) return;

      socket = undefined;

      scheduleReconnect();
    };
  } catch (_) {
    socket = undefined;

    scheduleReconnect();
  }
}

function disconnectIfUnused() {
  if (hasSubscribers()) return;

  clearTimeout(reconnectTimer);

  reconnectTimer = undefined;

  const currentSocket = socket;

  socket = undefined;

  currentSocket?.close();

  reconnectAttempt = 0;

  displayQuotes.clear();
}

export function subscribeToLiveMarket(listener) {
  listeners.add(listener);

  connect();

  return () => {
    listeners.delete(listener);

    disconnectIfUnused();
  };
}

export function subscribeToDisplayMarket(listener) {
  displayListeners.add(listener);

  if (displayQuotes.size) {
    listener([...displayQuotes.values()]);
  }

  connect();

  return () => {
    displayListeners.delete(listener);

    disconnectIfUnused();
  };
}


export function usePriceMovement(value, symbol) {
  const previous = useRef(null);
  const [movementColor, setMovementColor] = useState(null);

  useEffect(() => {
    const price = Number(
      String(value ?? "").replace(/,/g, "").trim()
    );

    const old = previous.current;

    if (!Number.isFinite(price) || price <= 0) {
      previous.current = null;
      const resetTimer = setTimeout(() => setMovementColor(null), 0);
      return () => clearTimeout(resetTimer);
    }

    previous.current = { symbol, price };

    if (!old || old.symbol !== symbol || old.price === price) {
      const resetTimer = setTimeout(() => setMovementColor(null), 0);
      return () => clearTimeout(resetTimer);
    }

    const timer = setTimeout(() => {
      setMovementColor(price > old.price ? "#16A34A" : "#DC2626");
    }, 0);
    const clearTimer = setTimeout(() => setMovementColor(null), 800);

    return () => {
      clearTimeout(timer);
      clearTimeout(clearTimer);
    };
  }, [value, symbol]);

  return movementColor;
}
