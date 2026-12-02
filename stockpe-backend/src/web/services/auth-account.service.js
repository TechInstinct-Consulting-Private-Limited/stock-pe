"use strict";

const bcrypt = require("bcryptjs");
const { randomBytes } = require("node:crypto");

const WebError = require("../utils/web-error");

const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const DEVICE_PATTERN = /^web:[a-f0-9]{64}$/;

const UUID_PATTERN =
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function getPool() {
    return require("../../config/database");
}

// ========================================
// Input Validation
// ========================================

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
            "INVALID_CHALLENGE",
            "Invalid verification request."
        );
    }
}

// ========================================
// Identify Authentication Step
// ========================================

async function continueWithMobile({
    mobile,
    deviceId,
}) {
    validateMobile(mobile);
    validateDevice(deviceId);

    const result = await getPool().query(
        `SELECT EXISTS (
            SELECT 1
            FROM users AS app_user
            INNER JOIN user_auth_devices AS device
                ON device.user_id = app_user.id
            WHERE app_user.mobile = $1
              AND app_user.mobile_verified = TRUE
              AND device.device_id = $2
              AND device.revoked_at IS NULL
        ) AS known_device`,
        [mobile, deviceId]
    );

    const knownDevice =
        result.rows[0]?.known_device === true;

    return {
        next: knownDevice ? "MPIN" : "OTP",
    };
}

// ========================================
// Lock Verified OTP Challenge
// ========================================

// Must be called inside an active transaction
// using the same PostgreSQL client.

async function lockVerifiedChallenge(
    client,
    { challengeId, deviceId }
) {
    validateChallengeId(challengeId);
    validateDevice(deviceId);

    const result = await client.query(
        `SELECT id, mobile, device_id
         FROM web_otp_challenges
         WHERE id = $1
           AND device_id = $2
           AND status = 'VERIFIED'
           AND verified_at IS NOT NULL
           AND provider_token_hash IS NOT NULL
           AND consumed_at IS NULL
           AND expires_at > NOW()
         FOR UPDATE`,
        [challengeId, deviceId]
    );

    const challenge = result.rows[0];

    if (!challenge) {
        throw new WebError(
            400,
            "OTP_CHALLENGE_INVALID",
            "Verification is invalid or expired."
        );
    }

    return challenge;
}

// ========================================
// Reuse or Create Verified User
// ========================================

// Internal helper only.
// Mobile must come from a locked, verified challenge.
// Never call directly with unverified request data.

async function resolveVerifiedUser(
    client,
    mobile
) {
    validateMobile(mobile);

    const existingResult = await client.query(
        `SELECT id, mobile, mobile_verified
         FROM users
         WHERE mobile = $1
         FOR UPDATE`,
        [mobile]
    );

    const existingUser = existingResult.rows[0];

    // Existing account: preserve user ID and password.

    if (existingUser) {
        if (!existingUser.mobile_verified) {
            await client.query(
                `UPDATE users
                 SET mobile_verified = TRUE,
                     updated_at = NOW()
                 WHERE id = $1`,
                [existingUser.id]
            );
        }

        return {
            id: existingUser.id,
            mobile: existingUser.mobile,
            mobileVerified: true,
        };
    }

    // New account: generate an unavailable random
    // password for compatibility with legacy schema.

    const passwordHash = await bcrypt.hash(
        randomBytes(32).toString("base64url"),
        12
    );

    // UNIQUE mobile constraint prevents duplicate
    // accounts during concurrent registrations.

    const result = await client.query(
        `INSERT INTO users (
            mobile,
            password_hash,
            mobile_verified
         )
         VALUES ($1, $2, TRUE)

         ON CONFLICT (mobile)
         DO UPDATE SET
            mobile_verified = TRUE,
            updated_at = NOW()

         RETURNING id, mobile, mobile_verified`,
        [mobile, passwordHash]
    );

    const user = result.rows[0];

    return {
        id: user.id,
        mobile: user.mobile,
        mobileVerified: user.mobile_verified,
    };
}

// ========================================
// Resolve Account From Verified Challenge
// ========================================

// Caller must own the transaction.
// MPIN setup and challenge consumption will
// use the same transaction in the next phase.

async function resolveAccountFromChallenge(
    client,
    { challengeId, deviceId }
) {
    const challenge = await lockVerifiedChallenge(
        client,
        {
            challengeId,
            deviceId,
        }
    );

    const user = await resolveVerifiedUser(
        client,
        challenge.mobile
    );

    return {
        challengeId: challenge.id,
        user,
    };
}

module.exports = {
    continueWithMobile,
    resolveAccountFromChallenge,
};