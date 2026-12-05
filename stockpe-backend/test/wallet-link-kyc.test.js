
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DB_HOST ||= "127.0.0.1";
process.env.DB_NAME ||= "stockpe_test";
process.env.DB_USER ||= "stockpe_test";

const pool = require("../src/config/database");
const { linkUsdtWallet } = require("../src/services/wallet.service");

const address = `T${"1".repeat(33)}`;

test("demo wallet linking does not require Aadhaar; production requires verified DigiLocker KYC", async () => {
    const originalQuery = pool.query;
    const originalEnvironment = process.env.NODE_ENV;

    const queries = [];

    let hasVerifiedDigiLocker = false;

    pool.query = async (sql) => {
        queries.push(sql);

        if (sql.includes("aadhaar_kyc_verifications")) {
            assert.match(
                sql,
                /provider\s*=\s*'sandbox_digilocker'/i
            );

            assert.match(
                sql,
                /status\s*=\s*'verified'/i
            );

            return {
                rowCount: hasVerifiedDigiLocker ? 1 : 0,
                rows: hasVerifiedDigiLocker
                    ? [{ id: "verified-kyc" }]
                    : [],
            };
        }

        if (sql.includes("SELECT id, network")) {
            return {
                rowCount: 0,
                rows: [],
            };
        }

        return {
            rowCount: 1,
            rows: [
                {
                    id: "wallet",
                    network: "TRC20",
                    address,
                },
            ],
        };
    };

    try {
        // Development wallet linking remains unchanged.
        process.env.NODE_ENV = "development";

        const demoResult = await linkUsdtWallet({
            userId: "user",
            network: "TRC20",
            address,
        });

        assert.equal(demoResult.wallet.address, address);

        assert.equal(
            queries.some((sql) =>
                sql.includes("aadhaar_kyc_verifications")
            ),
            false
        );

        // Production rejects users without verified DigiLocker KYC.
        process.env.NODE_ENV = "production";

        await assert.rejects(
            linkUsdtWallet({
                userId: "user",
                network: "TRC20",
                address,
            }),
            /Complete Aadhaar KYC/
        );

        // Production allows users with verified DigiLocker KYC.
        hasVerifiedDigiLocker = true;

        const verifiedResult = await linkUsdtWallet({
            userId: "user",
            network: "TRC20",
            address,
        });

        assert.equal(verifiedResult.wallet.address, address);
    } finally {
        pool.query = originalQuery;

        if (originalEnvironment === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = originalEnvironment;
        }
    }
});
