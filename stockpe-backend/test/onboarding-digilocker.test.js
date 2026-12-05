const { test } = require("node:test");
const assert = require("node:assert/strict");

// Isolated environment for mocked database tests.
process.env.DB_HOST = "127.0.0.1";
process.env.DB_NAME = "stockpe_test";
process.env.DB_USER = "test_user";
process.env.DB_PASSWORD = "test_password";
process.env.DB_PORT = "5432";

const pool = require("../src/config/database");
const {
    getOnboardingStatus,
} = require("../src/services/onboarding.service");

test("Verified DigiLocker KYC returns correct onboarding metadata", async (t) => {
    const verifiedAt = new Date("2026-12-05T11:00:00Z");

    t.mock.method(pool, "query", async (sql) => {
        assert.match(
            sql,
            /provider\s*=\s*'sandbox_digilocker'/
        );

        return {
            rows: [
                {
                    mobile_verified: true,
                    kyc_provider: "sandbox_digilocker",
                    kyc_verified_at: verifiedAt,
                    wallet_network: null,
                    wallet_linked_at: null,
                },
            ],
        };
    });

    const result = await getOnboardingStatus({
        userId: "test-user",
    });

    assert.equal(result.aadhaarKyc.completed, true);

    assert.deepEqual(result.aadhaarKyc.method, {
        code: "digilocker",
        label: "DigiLocker",
    });

    assert.equal(result.aadhaarKyc.verifiedAt, verifiedAt);
    assert.equal(result.wallet.linked, false);
    assert.equal(result.onboardingCompleted, false);
    assert.equal(result.nextStep, "wallet");
});

test("Incomplete KYC returns no verification method", async (t) => {
    t.mock.method(pool, "query", async () => ({
        rows: [
            {
                mobile_verified: true,
                kyc_provider: null,
                kyc_verified_at: null,
                wallet_network: null,
                wallet_linked_at: null,
            },
        ],
    }));

    const result = await getOnboardingStatus({
        userId: "test-user",
    });

    assert.equal(result.aadhaarKyc.completed, false);
    assert.equal(result.aadhaarKyc.method, null);
    assert.equal(result.aadhaarKyc.verifiedAt, null);
    assert.equal(result.onboardingCompleted, false);
    assert.equal(result.nextStep, "aadhaar_kyc");
});

test("Verified KYC and linked wallet complete onboarding", async (t) => {
    const verifiedAt = new Date("2026-12-05T11:00:00Z");

    t.mock.method(pool, "query", async () => ({
        rows: [
            {
                mobile_verified: true,
                kyc_provider: "sandbox_digilocker",
                kyc_verified_at: verifiedAt,
                wallet_network: "TRC20",
                wallet_linked_at: verifiedAt,
            },
        ],
    }));

    const result = await getOnboardingStatus({
        userId: "test-user",
    });

    assert.equal(result.mobileOtp.completed, true);
    assert.equal(result.aadhaarKyc.completed, true);
    assert.equal(result.aadhaarKyc.method.code, "digilocker");
    assert.equal(result.wallet.linked, true);
    assert.equal(result.onboardingCompleted, true);
    assert.equal(result.nextStep, null);
});