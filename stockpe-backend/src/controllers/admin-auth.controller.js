const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../config/database");
const { getJwtSecret, getAdminRefreshSession, issueAdminSession, refreshAdminSession, revokeAdminSession } = require("../services/auth-session.service");
const { clearAdminCookies, createCsrfToken, setAdminCookies, verifyCsrfToken } = require("../security/admin-auth.config");

function publicError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.isOperational = true;
    return error;
}

function isAllowedAdminRole(role) {
    return ["SUPER_ADMIN", "OPERATIONS_ADMIN"].includes(role);
}

async function login(req, res, next) {
    try {
        const mobile = String(req.body?.mobile || "").trim();
        const password = String(req.body?.password || "");
        if (!/^\d{10}$/.test(mobile) || !password) {
            throw publicError(400, "Enter a valid mobile number and password");
        }

        const result = await pool.query(
                `SELECT app_user.id, app_user.mobile, app_user.password_hash, admin_account.role
                   FROM users app_user
                   JOIN admin_accounts admin_account ON admin_account.user_id = app_user.id
                  WHERE app_user.mobile = $1
                    AND app_user.mobile_verified = TRUE
                  LIMIT 1`,
                [mobile],
            );
        const admin = result.rows[0];
        if (!admin || !(await bcrypt.compare(password, admin.password_hash))) {
            throw publicError(401, "Invalid administrator credentials");
        }

        if (!isAllowedAdminRole(admin.role)) {
            throw publicError(403, "Administrator access is required");
        }
        const session = await issueAdminSession({ userId: admin.id, mobile: admin.mobile });
        setAdminCookies(res, session);
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({
            success: true,
            message: "Administrator session started",
            csrfToken: createCsrfToken({ sessionJti: jwt.decode(session.token).jti, expiresAt: session.refreshTokenExpiresAt }),
            administrator: { id: admin.id, mobile: admin.mobile, role: admin.role },
        });
    } catch (error) {
        return next(error);
    }
}

async function refresh(req, res, next) {
    try {
        const { readAdminCookie } = require("../middleware/admin-browser-security");
        const refreshToken = readAdminCookie(req, "refresh");
        const csrfToken = req.get("X-MarketPe-CSRF");
        const session = await refreshAdminSession({
            refreshToken,
            verifyCsrf: (sessionJti) => verifyCsrfToken(csrfToken, sessionJti),
        });
        setAdminCookies(res, session);
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({
            success: true,
            csrfToken: createCsrfToken({ sessionJti: jwt.decode(session.token).jti, expiresAt: session.refreshTokenExpiresAt }),
            administrator: session.administrator,
        });
    } catch (error) {
        return next(error);
    }
}

async function sessionStatus(req, res, next) {
    try {
        const { readAdminCookie } = require("../middleware/admin-browser-security");
        const refreshToken = readAdminCookie(req, "refresh");
        const session = await getAdminRefreshSession(refreshToken);
        const accessToken = readAdminCookie(req, "access");
        const secret = getJwtSecret();
        let accessValid = false;

        if (accessToken) {
            try {
                const auth = jwt.verify(accessToken, secret, { algorithms: ["HS256"] });
                accessValid = auth.sub === session.user_id && auth.jti === session.token_jti && Number.isFinite(auth.exp) && new Date(session.expires_at).getTime() > Date.now();
            } catch (error) {
                if (!["TokenExpiredError", "JsonWebTokenError", "NotBeforeError"].includes(error.name)) throw error;
            }
        }

        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({
            success: true,
            authenticated: accessValid,
            refreshRequired: !accessValid,
            csrfToken: createCsrfToken({ sessionJti: session.token_jti, expiresAt: session.refresh_expires_at }),
            administrator: { id: session.user_id, mobile: session.mobile, role: session.role },
        });
    } catch (error) {
        return next(error);
    }
}

async function logout(req, res, next) {
    try {
        const { readAdminCookie } = require("../middleware/admin-browser-security");
        const refreshToken = readAdminCookie(req, "refresh");
        const csrfToken = req.get("X-MarketPe-CSRF");

        await revokeAdminSession({
            refreshToken,
            verifyCsrf: (sessionJti) => verifyCsrfToken(csrfToken, sessionJti),
        });

        clearAdminCookies(res);
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({ success: true, message: "Administrator session ended" });
    } catch (error) {
        return next(error);
    }
}

module.exports = { login, refresh, sessionStatus, logout };
