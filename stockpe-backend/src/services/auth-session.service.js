const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const pool = require("../config/database");

function operationalError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.isOperational = true;
    return error;
}

function getJwtSecret() {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
        throw new Error("JWT_SECRET must be set to a value of at least 32 characters");
    }
    return process.env.JWT_SECRET;
}

function readDuration(value, fallback) {
    const input = String(value || fallback).trim();
    const match = /^(\d+)\s*([smhd])$/i.exec(input);
    if (!match) return readDuration(fallback, "30d");
    const multiplier = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2].toLowerCase()];
    return Number(match[1]) * multiplier;
}

function accessTokenDuration() {
    return process.env.JWT_ACCESS_EXPIRES_IN || "15m";
}

function refreshTokenDurationMs() {
    return readDuration(process.env.JWT_REFRESH_EXPIRES_IN, "30d");
}

function hashRefreshToken(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

function createRefreshToken() {
    return crypto.randomBytes(48).toString("base64url");
}

async function issueSession(
    { userId, mobile, deviceId = null, includeRefreshExpiry = false },
    client = pool
) {
    const tokenJti = crypto.randomUUID();
    const token = jwt.sign(
        { sub: userId, mobile, jti: tokenJti },
        getJwtSecret(),
        { expiresIn: accessTokenDuration() },
    );
    const tokenPayload = jwt.decode(token);
    const refreshToken = createRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + refreshTokenDurationMs());

await client.query(
    `INSERT INTO sessions (
            user_id, token_jti, expires_at, refresh_token_hash, refresh_expires_at, device_id, refreshed_at
         ) VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
        [
            userId,
            tokenJti,
            new Date(tokenPayload.exp * 1000),
            hashRefreshToken(refreshToken),
            refreshExpiresAt,
            deviceId || null,
        ],
    );

    return {
        token,
        refreshToken,
        accessTokenExpiresAt: new Date(tokenPayload.exp * 1000).toISOString(),
        ...(includeRefreshExpiry ? { refreshTokenExpiresAt: refreshExpiresAt.toISOString() } : {}),
    };
}

function createAdminDeviceId() {
    return `admin:${crypto.randomUUID()}`;
}

async function issueAdminSession({ userId, mobile, deviceId = createAdminDeviceId() }, client = pool) {
    if (typeof deviceId !== "string" || !/^admin:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(deviceId)) {
        throw new Error("Admin sessions require an admin-scoped device identifier");
    }
    return issueSession({ userId, mobile, deviceId, includeRefreshExpiry: true }, client);
}

async function refreshSession({ refreshToken, deviceId }) {
if (
    typeof refreshToken !== "string" ||
    !refreshToken ||
    typeof deviceId !== "string" ||
    !deviceId ||
    deviceId.startsWith("web:") ||
    deviceId.startsWith("admin:")
) {
    throw operationalError(
        401,
        "Your session has expired. Please sign in again."
    );
}

    const sessionResult = await pool.query(
        `SELECT session.id, session.user_id, app_user.mobile
         FROM sessions session
         JOIN users app_user ON app_user.id = session.user_id
         JOIN user_auth_devices device
           ON device.user_id = session.user_id
          AND device.device_id = session.device_id
          AND device.revoked_at IS NULL
         WHERE session.refresh_token_hash = $1
           AND session.device_id = $2
           AND session.revoked_at IS NULL
           AND session.refresh_expires_at > NOW()
         LIMIT 1`,
        [hashRefreshToken(refreshToken), deviceId],
    );
    const session = sessionResult.rows[0];
    if (!session) throw operationalError(401, "Your session has expired. Please sign in again.");

    await pool.query("UPDATE sessions SET revoked_at = NOW() WHERE id = $1", [session.id]);
    return issueSession({ userId: session.user_id, mobile: session.mobile, deviceId });
}

// Admin Console sessions are browser sessions, not mobile-device sessions.
// Keep their refresh path separate so it never depends on an MPIN device row.
async function lockAdminSessionFamily(client, deviceId) {
    await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))",
        [deviceId],
    );
}

async function refreshAdminSession({ refreshToken, verifyCsrf }) {
    if (typeof refreshToken !== "string" || !refreshToken) {
        throw operationalError(401, "Your administrator session has expired. Please sign in again.");
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const familyResult = await client.query(
            `SELECT device_id FROM sessions
              WHERE refresh_token_hash = $1
                AND device_id LIKE 'admin:%'
              LIMIT 1`,
            [hashRefreshToken(refreshToken)],
        );
        const family = familyResult.rows[0];
        if (!family) throw operationalError(401, "Your administrator session has expired. Please sign in again.");
        await lockAdminSessionFamily(client, family.device_id);

        const sessionResult = await client.query(
        `SELECT session.id, session.user_id, session.token_jti, session.device_id, app_user.mobile, admin_account.role
           FROM sessions session
           JOIN users app_user ON app_user.id = session.user_id
           JOIN admin_accounts admin_account ON admin_account.user_id = session.user_id
          WHERE session.refresh_token_hash = $1
            AND session.device_id LIKE 'admin:%'
            AND session.revoked_at IS NULL
            AND session.refresh_expires_at > NOW()
            AND app_user.mobile_verified = TRUE
            AND admin_account.role IN ('SUPER_ADMIN', 'OPERATIONS_ADMIN')
          LIMIT 1
          FOR UPDATE OF session`,
        [hashRefreshToken(refreshToken)],
    );
    const session = sessionResult.rows[0];
    if (!session) throw operationalError(401, "Your administrator session has expired. Please sign in again.");
    if (typeof verifyCsrf !== "function" || !verifyCsrf(session.token_jti)) {
        throw operationalError(403, "CSRF validation failed");
    }

        const consumed = await client.query(
            `UPDATE sessions
                SET revoked_at = NOW()
              WHERE id = $1
                AND revoked_at IS NULL
              RETURNING id`,
            [session.id],
        );
        if (consumed.rowCount !== 1) {
            throw operationalError(401, "Your administrator session has expired. Please sign in again.");
        }
        const replacement = await issueAdminSession(
            { userId: session.user_id, mobile: session.mobile, deviceId: session.device_id },
            client,
        );
        await client.query("COMMIT");
        return { ...replacement, administrator: { id: session.user_id, mobile: session.mobile, role: session.role } };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

async function getAdminRefreshSession(refreshToken) {
    if (typeof refreshToken !== "string" || !/^[A-Za-z0-9_-]{64}$/.test(refreshToken)) {
        throw operationalError(401, "Your administrator session has expired. Please sign in again.");
    }

    const result = await pool.query(
        `SELECT s.user_id, s.token_jti, s.device_id, s.expires_at, s.refresh_expires_at, u.mobile, a.role
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           JOIN admin_accounts a ON a.user_id = s.user_id
          WHERE s.refresh_token_hash = $1
            AND s.device_id LIKE 'admin:%'
            AND s.revoked_at IS NULL
            AND s.refresh_expires_at > NOW()
            AND u.mobile_verified = TRUE
            AND a.role IN ('SUPER_ADMIN', 'OPERATIONS_ADMIN')
          LIMIT 1`,
        [hashRefreshToken(refreshToken)],
    );

    const session = result.rows[0];
    if (!session) {
        throw operationalError(401, "Your administrator session has expired. Please sign in again.");
    }

    return session;
}

async function requireActiveAdminSession(tokenJti) {
    const result = await pool.query(
        `SELECT id
         FROM sessions
         WHERE token_jti = $1
           AND device_id LIKE 'admin:%'
           AND revoked_at IS NULL
           AND expires_at > NOW()
         LIMIT 1`,
        [tokenJti],
    );
    return Boolean(result.rowCount);
}

async function revokeAdminSession({ refreshToken, verifyCsrf }) {
    if (typeof refreshToken !== "string" || !/^[A-Za-z0-9_-]{64}$/.test(refreshToken)) {
        throw operationalError(401, "Administrator session is invalid or expired");
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT user_id, token_jti, device_id FROM sessions
              WHERE refresh_token_hash = $1
                AND device_id LIKE 'admin:%'
            AND revoked_at IS NULL
                AND refresh_expires_at > NOW()
              LIMIT 1`,
            [hashRefreshToken(refreshToken)],
        );
        const session = result.rows[0];
        if (!session) throw operationalError(401, "Administrator session is invalid or expired");

        await lockAdminSessionFamily(client, session.device_id);

        if (typeof verifyCsrf !== "function" || !verifyCsrf(session.token_jti)) {
            throw operationalError(403, "CSRF validation failed");
        }

        await client.query(
            `UPDATE sessions
                SET revoked_at = NOW()
              WHERE user_id = $1
                AND device_id = $2
                AND revoked_at IS NULL`,
            [session.user_id, session.device_id],
        );
        await client.query("COMMIT");
        return true;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

async function requireActiveSession(tokenJti) {
    const result = await pool.query(
        `SELECT id
         FROM sessions
         WHERE token_jti = $1
           AND revoked_at IS NULL
           AND expires_at > NOW()
           AND (
               device_id IS NULL
               OR (device_id NOT LIKE 'web:%' AND device_id NOT LIKE 'admin:%')
           )
         LIMIT 1`,
        [tokenJti]
    );

    return Boolean(result.rowCount);
}

module.exports = {
    getAdminRefreshSession,
    getJwtSecret,
    issueAdminSession,
    issueSession,
    requireActiveAdminSession,
    refreshAdminSession,
    refreshSession,
    revokeAdminSession,
    requireActiveSession,
    operationalError,
};
