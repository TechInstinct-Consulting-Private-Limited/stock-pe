
"use strict";

const { createHash } = require("node:crypto");

const WebError = require("../utils/web-error");

const DEVICE_PATTERN = /^web:[a-f0-9]{64}$/;
const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{64}$/;

function getPool() {
    return require("../../config/database");
}

function getSessionService() {
    return require("../../services/auth-session.service");
}

function validateDevice(deviceId) {
    if (
        typeof deviceId !== "string" ||
        !DEVICE_PATTERN.test(deviceId)
    ) {
        throw new WebError(
            401,
            "INVALID_DEVICE",
            "Browser device could not be verified."
        );
    }
}

function validateRefreshToken(refreshToken) {
    if (
        typeof refreshToken !== "string" ||
        !REFRESH_TOKEN_PATTERN.test(refreshToken)
    ) {
        throw new WebError(
            401,
            "INVALID_REFRESH_TOKEN",
            "Please sign in again."
        );
    }
}

function hashRefreshToken(refreshToken) {
    return createHash("sha256")
        .update(refreshToken)
        .digest("hex");
}

function invalidSession() {
    return new WebError(
        401,
        "REFRESH_SESSION_INVALID",
        "Your session has expired. Please sign in again."
    );
}

// ========================================
// Atomic Web Session Refresh
// ========================================

async function refreshWebSession({
    refreshToken,
    deviceId,
}) {
    validateDevice(deviceId);
    validateRefreshToken(refreshToken);

    const tokenHash = hashRefreshToken(refreshToken);

    const client = await getPool().connect();

    try {
        await client.query("BEGIN");

        // Identify the session without acquiring
        // a session lock before the device lock.

        const candidateResult = await client.query(
            `SELECT user_id
             FROM sessions
             WHERE refresh_token_hash = $1
               AND device_id = $2
               AND revoked_at IS NULL
               AND refresh_expires_at > clock_timestamp()
             LIMIT 1`,
            [tokenHash, deviceId]
        );

        const candidate = candidateResult.rows[0];

        if (!candidate) {
            throw invalidSession();
        }

        // Lock browser registration first.
        // MPIN setup and unlock use the same device row.

        const deviceResult = await client.query(
            `SELECT device.id
             FROM user_auth_devices AS device
             INNER JOIN users AS app_user
                ON app_user.id = device.user_id
             WHERE device.user_id = $1
               AND device.device_id = $2
               AND device.revoked_at IS NULL
               AND app_user.mobile_verified = TRUE
             FOR UPDATE OF device`,
            [
                candidate.user_id,
                deviceId,
            ]
        );

        if (deviceResult.rowCount !== 1) {
            throw invalidSession();
        }

        // Atomically consume the old refresh session.
        // Concurrent refresh requests cannot both succeed.

        const consumedResult = await client.query(
            `UPDATE sessions
             SET revoked_at = clock_timestamp()
             WHERE refresh_token_hash = $1
               AND device_id = $2
               AND user_id = $3
               AND revoked_at IS NULL
               AND refresh_expires_at > clock_timestamp()
             RETURNING user_id`,
            [
                tokenHash,
                deviceId,
                candidate.user_id,
            ]
        );

        if (consumedResult.rowCount !== 1) {
            throw invalidSession();
        }

        const userResult = await client.query(
            `SELECT id, mobile
             FROM users
             WHERE id = $1
               AND mobile_verified = TRUE`,
            [candidate.user_id]
        );

        const user = userResult.rows[0];

        if (!user) {
            throw invalidSession();
        }

        // Create replacement session inside
        // the same database transaction.

        const session =
            await getSessionService().issueSession(
                {
                    userId: user.id,
                    mobile: user.mobile,
                    deviceId,
                },
                client
            );

        await client.query("COMMIT");

        return {
            ...session,
            user: {
                id: user.id,
                mobile: user.mobile,
            },
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;

    } finally {
        client.release();
    }
}

// ========================================
// Browser-Specific Logout
// ========================================

async function logoutWebSession({
    userId,
    deviceId,
}) {
    validateDevice(deviceId);

    const client = await getPool().connect();

    try {
        await client.query("BEGIN");

        // Serialize logout against refresh and unlock.

        await client.query(
            `SELECT id
             FROM user_auth_devices
             WHERE user_id = $1
               AND device_id = $2
             FOR UPDATE`,
            [userId, deviceId]
        );

        await client.query(
            `UPDATE sessions
             SET revoked_at = clock_timestamp()
             WHERE user_id = $1
               AND device_id = $2
               AND revoked_at IS NULL`,
            [userId, deviceId]
        );

        await client.query("COMMIT");

        return {
            loggedOut: true,
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;

    } finally {
        client.release();
    }
}

module.exports = {
    refreshWebSession,
    logoutWebSession,
};
