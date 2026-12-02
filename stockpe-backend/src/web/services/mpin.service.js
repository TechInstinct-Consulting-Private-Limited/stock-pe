"use strict";

const bcrypt = require("bcryptjs");

const WebError = require("../utils/web-error");

const mpinConfig = require("../config/mpin.config");

const {
    resolveAccountFromChallenge,
} = require("./auth-account.service");

const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const DEVICE_PATTERN = /^web:[a-f0-9]{64}$/;
const MPIN_PATTERN = /^\d{6}$/;

const UUID_PATTERN =
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function getPool() {
    return require("../../config/database");
}

function getSessionService() {
    return require("../../services/auth-session.service");
}

// ========================================
// Input Validation
// ========================================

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

function validateMpin(mpin) {
    if (
        typeof mpin !== "string" ||
        !MPIN_PATTERN.test(mpin)
    ) {
        throw new WebError(
            400,
            "INVALID_MPIN",
            "MPIN must contain exactly 6 digits."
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
// Transaction Helper
// ========================================

async function withTransaction(callback) {
    const client = await getPool().connect();

    try {
        await client.query("BEGIN");

        const result = await callback(client);

        await client.query("COMMIT");

        return result;

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;

    } finally {
        client.release();
    }
}

// ========================================
// MPIN Setup / OTP-Based Reset
// ========================================

async function setupMpin({
    challengeId,
    deviceId,
    mpin,
    confirmMpin,
}) {
    validateChallengeId(challengeId);
    validateDevice(deviceId);
    validateMpin(mpin);
    validateMpin(confirmMpin);

    if (mpin !== confirmMpin) {
        throw new WebError(
            400,
            "MPIN_MISMATCH",
            "MPIN and confirmation do not match."
        );
    }

    const mpinHash = await bcrypt.hash(
        mpin,
        mpinConfig.bcryptRounds
    );

    return withTransaction(async (client) => {

        // Resolve account only from verified OTP.

        const account = await resolveAccountFromChallenge(
            client,
            {
                challengeId,
                deviceId,
            }
        );

        const user = account.user;

        // Create or reset MPIN for this browser only.

        await client.query(
            `INSERT INTO user_auth_devices (
                user_id,
                device_id,
                mpin_hash,
                biometric_enabled,
                failed_mpin_attempts,
                last_authenticated_at
             )
             VALUES ($1, $2, $3, FALSE, 0, NOW())

             ON CONFLICT (user_id, device_id)
             DO UPDATE SET
                mpin_hash = EXCLUDED.mpin_hash,
                biometric_enabled = FALSE,
                failed_mpin_attempts = 0,
                locked_until = NULL,
                revoked_at = NULL,
                last_authenticated_at = NOW(),
                updated_at = NOW()`,
            [
                user.id,
                deviceId,
                mpinHash,
            ]
        );

        // Consume verified OTP exactly once.

        const consumed = await client.query(
            `UPDATE web_otp_challenges
             SET status = 'CONSUMED',
                 consumed_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1
               AND device_id = $2
               AND status = 'VERIFIED'
               AND consumed_at IS NULL
               AND expires_at > clock_timestamp()
             RETURNING id`,
            [
                challengeId,
                deviceId,
            ]
        );

        if (consumed.rowCount !== 1) {
            throw new WebError(
                400,
                "OTP_CHALLENGE_INVALID",
                "Verification is invalid or expired."
            );
        }

        // Revoke previous sessions for this browser.
        // Other mobile and browser sessions stay active.

        await client.query(
            `UPDATE sessions
             SET revoked_at = NOW()
             WHERE user_id = $1
               AND device_id = $2
               AND revoked_at IS NULL`,
            [
                user.id,
                deviceId,
            ]
        );

        // Issue session using the SAME transaction.

        const session =
            await getSessionService().issueSession(
                {
                    userId: user.id,
                    mobile: user.mobile,
                    deviceId,
                },
                client
            );

        return {
            ...session,
            user: {
                id: user.id,
                mobile: user.mobile,
            },
        };
    });
}

// ========================================
// MPIN Unlock
// ========================================

async function unlockWithMpin({
    mobile,
    deviceId,
    mpin,
}) {
    validateMobile(mobile);
    validateDevice(deviceId);
    validateMpin(mpin);

    const result = await withTransaction(
        async (client) => {

            // Lock the device row so simultaneous
            // requests cannot bypass failed attempts.

            const deviceResult = await client.query(
                `SELECT
                    device.id,
                    device.user_id,
                    device.mpin_hash,
                    device.failed_mpin_attempts,
                    device.locked_until,
                    app_user.mobile,
                    (
                        device.locked_until >
                        clock_timestamp()
                    ) AS is_locked
                 FROM user_auth_devices AS device
                 INNER JOIN users AS app_user
                    ON app_user.id = device.user_id
                 WHERE app_user.mobile = $1
                   AND app_user.mobile_verified = TRUE
                   AND device.device_id = $2
                   AND device.revoked_at IS NULL
                 FOR UPDATE OF device`,
                [
                    mobile,
                    deviceId,
                ]
            );

            const device = deviceResult.rows[0];

            if (!device) {
                throw new WebError(
                    401,
                    "MPIN_NOT_CONFIGURED",
                    "Please verify your mobile number."
                );
            }

            if (device.is_locked === true) {
                throw new WebError(
                    423,
                    "MPIN_LOCKED",
                    "Too many incorrect attempts. Try again later or reset your MPIN."
                );
            }

            // Reset the counter after a completed lock period.

            const previousAttempts =
                device.locked_until
                    ? 0
                    : Number(
                        device.failed_mpin_attempts || 0
                    );

            const matches = await bcrypt.compare(
                mpin,
                device.mpin_hash
            );

            if (!matches) {
                const attempts = previousAttempts + 1;

                const shouldLock =
                    attempts >= mpinConfig.maxFailedAttempts;

                await client.query(
                    `UPDATE user_auth_devices
                     SET failed_mpin_attempts = $2,
                         locked_until = CASE
                            WHEN $3::BOOLEAN
                            THEN clock_timestamp()
                                + ($4::INTEGER * INTERVAL '1 minute')
                            ELSE NULL
                         END,
                         updated_at = NOW()
                     WHERE id = $1`,
                    [
                        device.id,
                        attempts,
                        shouldLock,
                        mpinConfig.lockMinutes,
                    ]
                );

                // Return an error result instead of throwing.
                // Failed attempt updates must be committed.

                return {
                    authenticated: false,
                    locked: shouldLock,
                };
            }

            // Successful MPIN authentication.

            await client.query(
                `UPDATE user_auth_devices
                 SET failed_mpin_attempts = 0,
                     locked_until = NULL,
                     last_authenticated_at = NOW(),
                     updated_at = NOW()
                 WHERE id = $1`,
                [device.id]
            );

            await client.query(
                `UPDATE sessions
                 SET revoked_at = NOW()
                 WHERE user_id = $1
                   AND device_id = $2
                   AND revoked_at IS NULL`,
                [
                    device.user_id,
                    deviceId,
                ]
            );

            const session =
                await getSessionService().issueSession(
                    {
                        userId: device.user_id,
                        mobile: device.mobile,
                        deviceId,
                    },
                    client
                );

            return {
                authenticated: true,
                data: {
                    ...session,
                    user: {
                        id: device.user_id,
                        mobile: device.mobile,
                    },
                },
            };
        }
    );

    // Throw authentication errors AFTER committing
    // failed attempt counters.

    if (!result.authenticated) {
        if (result.locked) {
            throw new WebError(
                423,
                "MPIN_LOCKED",
                "Too many incorrect attempts. Try again later or reset your MPIN."
            );
        }

        throw new WebError(
            401,
            "INVALID_MPIN",
            "Incorrect MPIN."
        );
    }

    return result.data;
}

module.exports = {
    setupMpin,
    unlockWithMpin,
};