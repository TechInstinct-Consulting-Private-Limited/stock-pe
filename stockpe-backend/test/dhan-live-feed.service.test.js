const test = require("node:test");
const assert = require("node:assert/strict");
const { isDhanLiveFeedEnabled, parseDhanPacket } = require("../src/services/dhan-live-feed.service");

function packet(responseCode, securityId, value, timestamp) {
  const buffer = Buffer.alloc(responseCode === 2 ? 16 : 12);

  buffer.writeUInt8(responseCode, 0);
  buffer.writeInt32LE(securityId, 4);
  buffer.writeFloatLE(value, 8);

  if (responseCode === 2) {
    buffer.writeUInt32LE(timestamp, 12);
  }

  return buffer;
}

test("Dhan live feed only enables with explicit streaming and credentials", () => {
  assert.equal(isDhanLiveFeedEnabled({ MARKET_TICK_STREAM_ENABLED: "true", MARKET_DATA_PROVIDER: "dhan", DHAN_CLIENT_ID: "id", DHAN_ACCESS_TOKEN: "token" }), true);
  assert.equal(isDhanLiveFeedEnabled({ MARKET_DATA_PROVIDER: "dhan", DHAN_CLIENT_ID: "id", DHAN_ACCESS_TOKEN: "token" }), false);
});

test("parses Dhan ticker with exchange timestamp and previous close", () => {
  const timestamp = Math.floor(Date.now() / 1000) - 60;


  test("rejects invalid settlement ticker data", () => {
  const timestamp = Math.floor(Date.now() / 1000);

  const truncated = packet(2, 13, 22600.25, timestamp)
    .subarray(0, 12);

  assert.equal(parseDhanPacket(truncated), null);
  assert.equal(parseDhanPacket(packet(2, 13, 0, timestamp)), null);
  assert.equal(parseDhanPacket(packet(2, 13, -100, timestamp)), null);
  assert.equal(parseDhanPacket(packet(2, 13, 22600, 0)), null);
  assert.equal(
    parseDhanPacket(packet(2, 13, 22600, timestamp + 3600)),
    null
  );
});



  assert.deepEqual(
    parseDhanPacket(packet(2, 13, 22600.25, timestamp)),
    {
      type: "ticker",
      securityId: 13,
      lastPrice: 22600.25,
      exchangeTimestamp: timestamp,
      exchangeUpdatedAt: new Date(timestamp * 1000).toISOString(),
    }
  );

  assert.deepEqual(
    parseDhanPacket(packet(6, 13, 22500)),
    {
      type: "previous-close",
      securityId: 13,
      previousClose: 22500,
    }
  );

  assert.equal(parseDhanPacket(Buffer.alloc(4)), null);
});
