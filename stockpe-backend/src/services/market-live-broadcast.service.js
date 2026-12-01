
const { WebSocketServer, WebSocket } = require("ws");

function attachMarketLiveBroadcast(
  server,
  { getInitialIndices, intervalMs = 500 } = {}
) {
  const clients = new Set();

  const webSocketServer = new WebSocketServer({
    noServer: true,
  });

  let latestBySymbol = new Map();
  const displayBySymbol = new Map();

  let timer;

  function sendMessage(socket, type, data) {
    if (socket.readyState !== WebSocket.OPEN) return;

    socket.send(
      JSON.stringify({
        type,
        data,
        generatedAt: new Date().toISOString(),
      })
    );
  }

  const broadcast = () => {
    timer = null;

    if (!latestBySymbol.size) return;

    const quotes = [...latestBySymbol.values()];
    latestBySymbol = new Map();

    clients.forEach((client) => {
      sendMessage(client, "market_tick", quotes);
    });
  };

  webSocketServer.on("connection", async (socket) => {
    clients.add(socket);

    socket.on("close", () => clients.delete(socket));

    try {
      const initial = await getInitialIndices?.();

      if (initial?.length) {
        sendMessage(socket, "market_snapshot", initial);
      }
    } catch (_) {
      // Existing REST fallback remains available.
    }

    if (displayBySymbol.size) {
      sendMessage(
        socket,
        "market_display_snapshot",
        [...displayBySymbol.values()]
      );
    }
  });

  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(
      request.url,
      "http://localhost"
    ).pathname;

    if (pathname !== "/api/market/live") return;

    webSocketServer.handleUpgrade(
      request,
      socket,
      head,
      (client) =>
        webSocketServer.emit("connection", client, request)
    );
  });

  return {
    publish(quote) {
      if (!quote?.rawSymbol) return;

      latestBySymbol.set(quote.rawSymbol, quote);

      if (!timer) {
        timer = setTimeout(
          broadcast,
          Math.max(100, Number(intervalMs) || 500)
        );
      }
    },

    publishDisplay(quotes) {
      if (!Array.isArray(quotes)) return;

      const validQuotes = quotes.filter(
        (quote) => quote?.rawSymbol
      );

      if (!validQuotes.length) return;

      validQuotes.forEach((quote) => {
        displayBySymbol.set(quote.rawSymbol, quote);
      });

      clients.forEach((client) => {
        sendMessage(
          client,
          "market_display_tick",
          validQuotes
        );
      });
    },

    close() {
      clearTimeout(timer);

      clients.forEach((client) => client.close());

      displayBySymbol.clear();
      latestBySymbol.clear();

      webSocketServer.close();
    },
  };
}

module.exports = { attachMarketLiveBroadcast };
