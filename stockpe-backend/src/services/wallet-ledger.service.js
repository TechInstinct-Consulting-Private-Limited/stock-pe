const { toAtomicUsdt } = require("../utils/usdt-amount");

function assertBalancedEntries(entries) {
    if (!Array.isArray(entries) || entries.length < 2) {
        throw new Error("A ledger transaction requires at least one debit and one credit entry");
    }

    let debits = 0n;
    let credits = 0n;

    for (const entry of entries) {
        const amount = toAtomicUsdt(entry.amountUsdt);
        if (entry.direction === "DEBIT") debits += amount;
        else if (entry.direction === "CREDIT") credits += amount;
        else throw new Error("Ledger entry direction must be DEBIT or CREDIT");
    }

    if (debits !== credits) {
        throw new Error("Ledger transaction debits and credits must balance exactly");
    }
}

module.exports = { assertBalancedEntries, toAtomicUsdt };
