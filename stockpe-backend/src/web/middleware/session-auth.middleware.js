
"use strict";

const jwt = require("jsonwebtoken");

const WebError = require("../utils/web-error");

const DEVICE_PATTERN = /^web:[a-f0-9]{64}$/;

const UUID_PATTERN =
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function getPool() {
    return require("../../config/database");
}

function getSessionService() {
    return require("../../services/auth-session.service");
}

async function requireWebSession(req, res, next) {
    try {
        // Validate authorization header.

        const authorization = req.get("Authorization");

        if (
            typeof authorization !== "string" ||
            !/^Bearer \S+$/i.test(authorization)
        ) {
            throw new WebError(
                401,
                "AUTH_REQUIRED",
                "Please sign in to continue."
            );
        }

        const token = authorization.slice(7);

        // Browser identity supplied by trusted BFF.

        const deviceId = req.get("X-Web-Device-ID");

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

        // Validate JWT signature and expiration.

        const secret =
            getSessionService().getJwtSecret();

        let payload;

        try {
            payload = jwt.verify(
                token,
                secret,
                {
                    algorithms: ["HS256"],
                }
            );

        } catch (error) {
            if (error.name === "TokenExpiredError") {
                throw new WebError(
                    401,
                    "ACCESS_TOKEN_EXPIRED",
                    "Your access token has expired."
                );
            }

            throw new WebError(
                401,
                "INVALID_ACCESS_TOKEN",
                "Your session is invalid."
            );
        }

        // Validate required token claims.

        if (
            !payload ||
            typeof payload !== "object" ||
            typeof payload.sub !== "string" ||
            !UUID_PATTERN.test(payload.sub) ||
            typeof payload.jti !== "string" ||
            !UUID_PATTERN.test(payload.jti) ||
            !Number.isInteger(payload.exp)
        ) {
            throw new WebError(
                401,
                "INVALID_ACCESS_TOKEN",
                "Your session is invalid."
            );
        }

        // Verify active session and browser registration.

        const result = await getPool().query(
            `SELECT
                session.id AS session_id,
                session.user_id,
                session.token_jti,
                session.device_id,
                app_user.mobile

             FROM sessions AS session

             INNER JOIN users AS app_user
                ON app_user.id = session.user_id

             INNER JOIN user_auth_devices AS device
                ON device.user_id = session.user_id
               AND device.device_id = session.device_id

             WHERE session.token_jti = $1
               AND session.user_id = $2
               AND session.device_id = $3
               AND session.revoked_at IS NULL
               AND session.expires_at > clock_timestamp()
               AND device.revoked_at IS NULL
               AND app_user.mobile_verified = TRUE

             LIMIT 1`,
            [
                payload.jti,
                payload.sub,
                deviceId,
            ]
        );

        const session = result.rows[0];

        if (!session) {
            throw new WebError(
                401,
                "SESSION_REVOKED",
                "Your session is no longer active. Please sign in again."
            );
        }

        // Attach verified authentication context.

        req.webAuth = Object.freeze({
            userId: session.user_id,
            mobile: session.mobile,
            deviceId: session.device_id,
            sessionId: session.session_id,
            jti: session.token_jti,
        });

        return next();

    } catch (error) {
        return next(error);
    }
}

module.exports = requireWebSession;
