
const pool = require("../config/database");
const { createAadhaarKycProvider } = require("./aadhaar-kyc");

function normalizedDateOfBirth(value) {
    if (typeof value === "number" && Number.isFinite(value)) {
        const date = new Date(value);

        return Number.isNaN(date.getTime())
            ? null
            : date.toISOString().slice(0, 10);
    }

    if (typeof value !== "string") return null;

    const trimmed = value.trim();

    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return trimmed;
    }

    const match = trimmed.match(
        /^(\d{2})[/-](\d{2})[/-](\d{4})$/
    );

    if (!match) return null;

    return `${match[3]}-${match[2]}-${match[1]}`;
}

function safeKycData(kycData) {
    const fullName =
        typeof kycData?.fullName === "string"
            ? kycData.fullName.trim().slice(0, 120)
            : null;

    return {
        fullName,
        dateOfBirth: normalizedDateOfBirth(
            kycData?.dateOfBirth
        ),
        isMock: false,
    };
}

function publicError(statusCode, message) {
    const error = new Error(message);

    error.statusCode = statusCode;
    error.isOperational = true;

    return error;
}

function safeProviderReason(reason, fallback) {
    const message =
        typeof reason === "string"
            ? reason.replace(/\s+/g, " ").trim().slice(0, 160)
            : "";

    if (!message) return fallback;

    return message
        .replace(/\b\d{12}\b/g, "[redacted Aadhaar number]")
        .replace(/\b\d{6}\b/g, "[redacted OTP]")
        .replace(
            /\b(api[ _-]?key|secret|authorization|token)\b\s*[:=]?\s*\S+/gi,
            "$1: [redacted]"
        );
}

function assertDigiLockerRedirectUrl(platform = "mobile") {
    if (!["mobile", "web"].includes(platform)) {
        throw publicError(400, "Invalid KYC platform");
    }

    const envKey =
        platform === "web"
            ? "DIGILOCKER_WEB_REDIRECT_URL"
            : "DIGILOCKER_REDIRECT_URL";

    const value = String(
        process.env[envKey] || ""
    ).trim();

    let url;

    try {
        url = new URL(value);
    } catch {
        throw publicError(
            503,
            "DigiLocker verification is not configured yet. Please try again later."
        );
    }

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.hash
    ) {
        throw publicError(
            503,
            "DigiLocker verification is not configured yet. Please try again later."
        );
    }

    return value;
}

/**
 * Start DigiLocker Aadhaar KYC verification.
 */
async function initiateDigiLockerKyc({ userId, platform = "mobile" }) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '5s'");

        await client.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))",
            [`digilocker-initiate:${userId}`]
        );

        const result = await initiateDigiLockerKycInternal({
            userId,
            platform,
            client,
        });

        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");

        if (error.code === "55P03") {
            throw publicError(409, "DigiLocker verification is already being processed.");
        }

        throw error;
    } finally {
        client.release();
    }
}

async function initiateDigiLockerKycInternal({
    userId,
    platform = "mobile",
    client,
}) {
    const existing = await client.query(
        `SELECT id
         FROM aadhaar_kyc_verifications
         WHERE user_id = $1
           AND provider = 'sandbox_digilocker'
           AND status = 'verified'
         LIMIT 1`,
        [userId]
    );

    if (existing.rowCount) {
        throw publicError(409, "KYC is already verified");
    }



    const provider = createAadhaarKycProvider();

    const result = await provider.initiateSession({
        redirectUrl: assertDigiLockerRedirectUrl(platform),
    });

    if (!result.accepted) {
        throw publicError(
            400,
            safeProviderReason(
                result.reason,
                "Could not start DigiLocker verification. Please try again later."
            )
        );
    }

    const verification = await client.query(
        `INSERT INTO aadhaar_kyc_verifications (
            user_id,
            provider,
            provider_transaction_id,
            aadhaar_last_four,
            status,
            consent_given_at,
            expires_at
         )
         VALUES (
            $1,
            $2,
            $3,
            NULL,
            'consent_pending',
            NOW(),
            NOW() + ($4 * INTERVAL '1 second')
         )
         RETURNING id, status, expires_at`,
        [
            userId,
            provider.name,
            result.sessionId,
            result.expiresInSeconds,
        ]
    );

    return {
        verificationId: verification.rows[0].id,
        status: verification.rows[0].status,
        authorizationUrl: result.authorizationUrl,
        expiresInSeconds: result.expiresInSeconds,
    };
}

/**
 * Refresh DigiLocker verification using its internal ID.
 */


async function getCurrentVerificationState({
    userId,
    verificationId,
}) {
    const result = await pool.query(
        `SELECT id, status
         FROM aadhaar_kyc_verifications
         WHERE id = $1
           AND user_id = $2
           AND provider = 'sandbox_digilocker'
         LIMIT 1`,
        [verificationId, userId]
    );

    const record = result.rows[0];

    if (!record) {
        throw publicError(
            404,
            "KYC verification not found"
        );
    }

    return {
        verificationId: record.id,
        status: record.status,
        completed: record.status === "verified",
    };
}


async function refreshDigiLockerKyc({
    userId,
    verificationId,
}) {
    const recordResult = await pool.query(
        `SELECT
            id,
            provider,
            provider_transaction_id,
            status,
            expires_at
         FROM aadhaar_kyc_verifications
         WHERE id = $1
           AND user_id = $2
         LIMIT 1`,
        [verificationId, userId]
    );

    const verification = recordResult.rows[0];

    if (!verification) {
        throw publicError(
            404,
            "DigiLocker verification was not found"
        );
    }

    if (verification.provider !== "sandbox_digilocker") {
        throw publicError(
            409,
            "This is not a DigiLocker verification"
        );
    }

    if (verification.status === "verified") {
        return {
            verificationId,
            status: "verified",
            completed: true,
        };
    }

    if (verification.status !== "consent_pending") {
        return {
            verificationId,
            status: verification.status,
            completed: false,
        };
    }

    if (new Date(verification.expires_at) <= new Date()) {
        const updateResult = await pool.query(
            `UPDATE aadhaar_kyc_verifications
             SET status = 'expired',
                 updated_at = NOW()
             WHERE id = $1 AND status = 'consent_pending'`,
            [verification.id]
        );

        if (updateResult.rowCount === 0) {
            return getCurrentVerificationState({ userId, verificationId });
        }

        return {
            verificationId,
            status: "expired",
            completed: false,
        };
    }

    const provider = createAadhaarKycProvider({
        providerName: verification.provider,
    });

    const session = await provider.getSessionStatus({
        sessionId: verification.provider_transaction_id,
    });

    if (!session.accepted) {
        throw publicError(
            400,
            safeProviderReason(
                session.reason,
                "Could not check DigiLocker verification. Please try again later."
            )
        );
    }

    if (
        session.status === "failed" ||
        session.status === "expired"
    ) {
        const updateResult = await pool.query(
            `UPDATE aadhaar_kyc_verifications
             SET status = $1,
                 updated_at = NOW()
             WHERE id = $2 AND status = 'consent_pending'`,
            [session.status, verification.id]
        );

        if (updateResult.rowCount === 0) {
            return getCurrentVerificationState({ userId, verificationId });
        }

        return {
            verificationId,
            status: session.status,
            completed: false,
        };
    }

    if (session.status !== "succeeded") {
        return {
            verificationId,
            status: "consent_pending",
            completed: false,
        };
    }

    if (!session.documentsConsented.includes("aadhaar")) {
        const updateResult = await pool.query(
            `UPDATE aadhaar_kyc_verifications
             SET status = 'failed',
                 updated_at = NOW()
             WHERE id = $1 AND status = 'consent_pending'`,
            [verification.id]
        );

        if (updateResult.rowCount === 0) {
            return getCurrentVerificationState({ userId, verificationId });
        }

        throw publicError(
            400,
            "Aadhaar document consent was not provided"
        );
    }

    const profile = await provider.getUserProfile({
        sessionId: verification.provider_transaction_id,
    });

    if (!profile.accepted) {
        throw publicError(
            400,
            safeProviderReason(
                profile.reason,
                "Could not retrieve the DigiLocker profile. Please try again later."
            )
        );
    }

    const kycData = safeKycData(profile.kycData);

    const updateResult = await pool.query(
        `UPDATE aadhaar_kyc_verifications
         SET status = 'verified',
             full_name = $1,
             date_of_birth = $2,
             verified_at = NOW(),
             updated_at = NOW()
         WHERE id = $3 AND status = 'consent_pending'`,
        [
            kycData.fullName,
            kycData.dateOfBirth,
            verification.id,
        ]
    );

        if (updateResult.rowCount === 0) {
            return getCurrentVerificationState({ userId, verificationId });
        }

    return {
        verificationId,
        status: "verified",
        completed: true,
        kycData,
    };
}

/**
 * Refresh DigiLocker verification using its provider session ID.
 */
async function refreshDigiLockerKycBySession({
    userId,
    sessionId,
}) {
    const recordResult = await pool.query(
        `SELECT id
         FROM aadhaar_kyc_verifications
         WHERE user_id = $1
           AND provider = 'sandbox_digilocker'
           AND provider_transaction_id = $2
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId, sessionId]
    );

    const verification = recordResult.rows[0];

    if (!verification) {
        throw publicError(
            404,
            "DigiLocker verification was not found"
        );
    }

    return refreshDigiLockerKyc({
        userId,
        verificationId: verification.id,
    });
}

/**
 * Return the user's DigiLocker Aadhaar KYC status.
 */

async function getAadhaarKycStatus({ userId }) {
    const result = await pool.query(
        `SELECT
            id,
            aadhaar_last_four,
            full_name,
            status,
            verified_at,
            created_at
         FROM aadhaar_kyc_verifications
         WHERE user_id = $1
           AND provider = 'sandbox_digilocker'
         ORDER BY
            CASE
                WHEN status = 'verified' THEN 0
                ELSE 1
            END,
            verified_at DESC NULLS LAST,
            created_at DESC
         LIMIT 1`,
        [userId]
    );

    const verification = result.rows[0];

    if (!verification) {
        return {
            status: "not_started",
        };
    }

    return {
        verificationId: verification.id,
        aadhaarLastFour: verification.aadhaar_last_four,
        fullName: verification.full_name || null,
        status: verification.status,
        verifiedAt: verification.verified_at,
        createdAt: verification.created_at,
    };
}

module.exports = {
    getAadhaarKycStatus,
    initiateDigiLockerKyc,
    refreshDigiLockerKyc,
    refreshDigiLockerKycBySession,
};
