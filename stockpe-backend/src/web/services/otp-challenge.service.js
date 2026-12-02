"use strict";

const { createHash } = require("node:crypto");

function getPool() {
    return require("../../config/database");
}
const WebError = require("../utils/web-error");
const otpConfig = require("../config/otp.config");
const msg91 = require("./msg91.service");

const {
    Msg91AccessTokenService,
} = require("../../services/msg91-access-token.service");

const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const DEVICE_PATTERN = /^web:[a-f0-9]{64}$/;
const OTP_PATTERN = /^\d{6}$/;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateMobile(mobile) {
    if (
        typeof mobile !== "string" ||
        !MOBILE_PATTERN.test(mobile)
    ) {
        throw new WebError(
            400,
            "INVALID_MOBILE",
            "Enter a valid mobile number."
        );
    }
}

function validateDevice(deviceId) {
    if (
        typeof deviceId !== "string" ||
        !DEVICE_PATTERN.test(deviceId)
    ) {
        throw new WebError(
            400,
            "INVALID_DEVICE",
            "Browser device could not be verified."
        );
    }
}

function validateChallengeId(challengeId) {
    if (
        typeof challengeId !== "string" ||
        !UUID_PATTERN.test(challengeId)
    ) {
        throw new WebError(
            400,
            "INVALID_OTP_REQUEST",
            "Invalid OTP challenge."
        );
    }
}

async function createChallenge({ mobile, deviceId }) {
    validateMobile(mobile);
    validateDevice(deviceId);

    const client = await 	getPool().connect()

    let challenge;

    try {
        await client.query("BEGIN");

        // Serialize requests for the same mobile.
        await client.query(
            `SELECT pg_advisory_xact_lock(
                hashtextextended($1, 0)
            )`,
            [`web-otp-mobile:${mobile}`]
        );

        // Serialize requests for the same device.
        await client.query(
            `SELECT pg_advisory_xact_lock(
                hashtextextended($1, 0)
            )`,
            [`web-otp-device:${deviceId}`]
        );

        // Close expired challenges.
        await client.query(
            `UPDATE web_otp_challenges
             SET status = 'EXPIRED',
                 updated_at = NOW()
             WHERE (mobile = $1 OR device_id = $2)
               AND expires_at <= NOW()
               AND status IN (
                   'PENDING',
                   'SENT',
                   'VERIFYING',
                   'VERIFIED'
               )`,
            [mobile, deviceId]
        );

        const limits = await client.query(
            `SELECT
                COUNT(*) FILTER (
                    WHERE mobile = $1
                ) AS mobile_count,

                COUNT(*) FILTER (
                    WHERE device_id = $2
                ) AS device_count,

                COUNT(*) FILTER (
                    WHERE mobile = $1
                      AND created_at >
                          NOW() - ($4 * INTERVAL '1 second')
                ) AS cooldown_count

             FROM web_otp_challenges

             WHERE (mobile = $1 OR device_id = $2)
               AND created_at >
                   NOW() - ($3 * INTERVAL '1 minute')`,
            [
                mobile,
                deviceId,
                otpConfig.requestWindowMinutes,
                otpConfig.resendCooldownSeconds,
            ]
        );

        const counts = limits.rows[0];

        if (
            Number(counts.mobile_count) >=
                otpConfig.maxRequestsPerMobile ||
            Number(counts.device_count) >=
                otpConfig.maxRequestsPerDevice ||
            Number(counts.cooldown_count) > 0
        ) {
            throw new WebError(
                429,
                "OTP_RATE_LIMITED",
                "Please wait before requesting another OTP."
            );
        }

        const active = await client.query(
            `SELECT id
             FROM web_otp_challenges
             WHERE mobile = $1
               AND device_id = $2
               AND status IN (
                   'PENDING',
                   'VERIFYING',
                   'VERIFIED'
               )
             LIMIT 1`,
            [mobile, deviceId]
        );

        if (active.rowCount > 0) {
            throw new WebError(
                409,
                "OTP_CHALLENGE_ACTIVE",
                "An authentication request is already active."
            );
        }

        // Invalidate previous unverified OTP.
        await client.query(
            `UPDATE web_otp_challenges
             SET status = 'CANCELLED',
                 updated_at = NOW()
             WHERE mobile = $1
               AND device_id = $2
               AND status = 'SENT'`,
            [mobile, deviceId]
        );

        const result = await client.query(
            `INSERT INTO web_otp_challenges (
                mobile,
                device_id,
                status,
                expires_at
             )
             VALUES (
                $1,
                $2,
                'PENDING',
                NOW() + ($3 * INTERVAL '1 minute')
             )
             RETURNING id`,
            [
                mobile,
                deviceId,
                otpConfig.expiryMinutes,
            ]
        );

        challenge = result.rows[0];

        await client.query("COMMIT");

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;

    } finally {
        client.release();
    }

    // External provider call outside DB transaction.
    try {
        const provider = await msg91.sendOtp(mobile);

        const result = await getPool().query(
            `UPDATE web_otp_challenges
             SET provider_request_id = $2,
                 status = 'SENT',
                 last_sent_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1
               AND status = 'PENDING'
               AND expires_at > NOW()
             RETURNING id, expires_at`,
            [
                challenge.id,
                provider.requestId,
            ]
        );

        if (result.rowCount !== 1) {
            throw new WebError(
                400,
                "OTP_EXPIRED",
                "OTP request expired. Please try again."
            );
        }

        return {
            challengeId: result.rows[0].id,
            expiresAt: result.rows[0].expires_at,
            resendAfterSeconds:
                otpConfig.resendCooldownSeconds,
        };

    } catch (error) {
        await getPool().query(
            `UPDATE web_otp_challenges
             SET status = 'FAILED',
                 updated_at = NOW()
             WHERE id = $1
               AND status = 'PENDING'`,
            [challenge.id]
        );

        throw error;
    }
}

async function verifyChallenge({
    challengeId,
    deviceId,
    otp,
}) {
    validateChallengeId(challengeId);
    validateDevice(deviceId);

    if (
        typeof otp !== "string" ||
        !OTP_PATTERN.test(otp)
    ) {
        throw new WebError(
            400,
            "INVALID_OTP",
            "Enter a valid 6-digit OTP."
        );
    }

    // Atomically claim one verification attempt.
    const result = await 	getPool().query(
        `UPDATE web_otp_challenges
         SET status = 'VERIFYING',
             attempts = attempts + 1,
             verification_started_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
           AND device_id = $2
           AND status = 'SENT'
           AND expires_at > NOW()
           AND attempts < $3
           AND provider_request_id IS NOT NULL
         RETURNING
             id,
             mobile,
             provider_request_id,
             attempts`,
        [
            challengeId,
            deviceId,
            otpConfig.maxAttempts,
        ]
    );

    if (result.rowCount !== 1) {
        throw new WebError(
            400,
            "OTP_CHALLENGE_INVALID",
            "OTP request is invalid, expired or unavailable."
        );
    }

    const challenge = result.rows[0];

    try {
        const provider = await msg91.verifyOtp(
            challenge.provider_request_id,
            otp
        );

        const verifier =
            new Msg91AccessTokenService();

        await verifier.verify({
            accessToken: provider.accessToken,
            expectedMobile: challenge.mobile,
        });

        const providerTokenHash = createHash("sha256")
    .update(provider.accessToken, "utf8")
    .digest("hex");

        const verified = await getPool().query(
            `UPDATE web_otp_challenges
            SET status = 'VERIFIED',
                provider_token_hash = $3,
                verified_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            AND device_id = $2
            AND status = 'VERIFYING'
            AND expires_at > NOW()
            RETURNING id`,
            [
                challengeId,
                deviceId,
                providerTokenHash,
            ]
        );

        if (verified.rowCount !== 1) {
            throw new WebError(
                400,
                "OTP_EXPIRED",
                "OTP request has expired."
            );
        }

        return {
            challengeId,
            verified: true,
        };

    } catch (error) {
        const retryable =
            error instanceof WebError &&
            error.code === "OTP_VERIFICATION_FAILED";

        await getPool().query(
            `UPDATE web_otp_challenges
             SET status = CASE
                 WHEN expires_at <= NOW()
                     THEN 'EXPIRED'
                 WHEN attempts >= $2
                     THEN 'FAILED'
                 WHEN $3::BOOLEAN
                     THEN 'SENT'
                 ELSE 'FAILED'
             END,
             updated_at = NOW()
             WHERE id = $1
               AND status = 'VERIFYING'`,
            [
                challengeId,
                otpConfig.maxAttempts,
                retryable,
            ]
        );

        if (
    error?.code === "23505" &&
    error?.constraint ===
        "web_otp_provider_token_hash_unique"
) {
    throw new WebError(
        400,
        "OTP_VERIFICATION_FAILED",
        "Mobile verification could not be confirmed. Please request a new OTP."
    );
}


        if (error instanceof WebError) {
            throw error;
        }

        if (error?.statusCode === 401) {
            throw new WebError(
                401,
                "OTP_VERIFICATION_FAILED",
                "Mobile verification could not be confirmed."
            );
        }

        if (error?.statusCode === 503) {
            throw new WebError(
                503,
                "OTP_SERVICE_UNAVAILABLE",
                "Mobile verification is unavailable."
            );
        }

        throw error;
    }
}

module.exports = {
    createChallenge,
    verifyChallenge,
};
