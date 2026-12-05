
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createAadhaarKycProvider,
} = require("../src/services/aadhaar-kyc");

const SandboxDigiLockerProvider = require(
    "../src/services/aadhaar-kyc/providers/sandbox-digilocker.provider"
);

const env = {
    SANDBOX_API_KEY: "test-key",
    SANDBOX_API_SECRET: "test-secret",
    SANDBOX_BASE_URL: "https://sandbox.example",
    DIGILOCKER_REQUESTOR_NAME: "MarketPe",
};

test("DigiLocker is the default Aadhaar KYC provider", () => {
    const provider = createAadhaarKycProvider({ env });

    assert.ok(provider instanceof SandboxDigiLockerProvider);
});

test("explicit DigiLocker provider selection is supported", () => {
    const provider = createAadhaarKycProvider({
        providerName: "sandbox_digilocker",
        env,
    });

    assert.ok(provider instanceof SandboxDigiLockerProvider);
});

test("legacy environment configuration cannot enable mock KYC", () => {
    const provider = createAadhaarKycProvider({
        env: {
            ...env,
            AADHAAR_KYC_PROVIDER: "mock",
        },
    });

    assert.ok(provider instanceof SandboxDigiLockerProvider);
});

for (const providerName of [
    "mock",
    "sandbox_coin",
    "sandbox",
    "unknown",
    "",
    null,
]) {
    test(`rejects unsupported KYC provider: ${providerName}`, () => {
        assert.throws(
            () => createAadhaarKycProvider({
                providerName,
                env,
            }),
            /Unsupported Aadhaar KYC provider/
        );
    });
}
