"use strict";

const USDT_DECIMALS = 6;
const DECIMAL_AMOUNT_PATTERN = /^\d+(?:\.\d{1,6})?$/;

function toAtomicUsdt(amount) {
    const normalized = String(amount ?? "").trim();

    if (!DECIMAL_AMOUNT_PATTERN.test(normalized)) {
        throw new Error("USDT amount must be a positive value with up to 6 decimal places");
    }

    const [whole, fraction = ""] = normalized.split(".");
    const atomic = BigInt(whole) * 10n ** BigInt(USDT_DECIMALS)
        + BigInt(fraction.padEnd(USDT_DECIMALS, "0"));

    if (atomic <= 0n) {
        throw new Error("USDT amount must be greater than zero");
    }

    return atomic;
}

module.exports = {
    USDT_DECIMALS,
    toAtomicUsdt,
};
