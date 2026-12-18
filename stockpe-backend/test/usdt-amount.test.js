"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { toAtomicUsdt } = require("../src/utils/usdt-amount");
const { toAtomicUsdt: legacyToAtomicUsdt } = require("../src/services/wallet-ledger.service");

test("USDT amount utility preserves exact six-decimal conversions", () => {
    assert.equal(toAtomicUsdt("1"), 1000000n);
    assert.equal(toAtomicUsdt("12.345678"), 12345678n);
    assert.equal(toAtomicUsdt("0.000001"), 1n);
    assert.equal(toAtomicUsdt("001.5"), 1500000n);
});

test("USDT amount utility rejects invalid, non-positive, and excessive precision inputs", () => {
    for (const value of [null, "", "0", "-1", "1.0000001", "1.", ".1", "1e3", "NaN"]) {
        assert.throws(() => toAtomicUsdt(value));
    }
});

test("USDT amount utility retains BigInt conversion boundaries without floating-point loss", () => {
    const whole = "9223372036854";
    assert.equal(toAtomicUsdt(`${whole}.775807`), 9223372036854775807n);
    assert.equal(toAtomicUsdt(`${whole}.775808`), 9223372036854775808n);
});

test("wallet ledger retains the public toAtomicUsdt compatibility export", () => {
    assert.equal(legacyToAtomicUsdt("7.000001"), toAtomicUsdt("7.000001"));
});
