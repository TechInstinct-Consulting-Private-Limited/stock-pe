const SandboxDigiLockerProvider = require("./providers/sandbox-digilocker.provider");

function createAadhaarKycProvider({
    providerName = "sandbox_digilocker",
    env = process.env,
} = {}) {
    if (providerName !== "sandbox_digilocker") {
        throw new Error("Unsupported Aadhaar KYC provider");
    }

    return new SandboxDigiLockerProvider({ env });
}

module.exports = {
    createAadhaarKycProvider,
};