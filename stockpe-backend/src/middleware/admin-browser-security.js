"use strict";

const jwt = require("jsonwebtoken");
const { getAdminAuthConfig, clearAdminCookies, verifyCsrfToken } = require("../security/admin-auth.config");
const { getJwtSecret, requireActiveAdminSession } = require("../services/auth-session.service");

function sendError(res, statusCode, message, code) {
    return res.status(statusCode).json({ success: false, code, message });
}

function parseCookies(header) {
    const cookies = Object.create(null);
    for (const part of String(header || "").split(";")) {
        const separator = part.indexOf("=");
        if (separator < 1) continue;
        const name = part.slice(0, separator).trim();
        const value = part.slice(separator + 1).trim();
        if (!name || !value) continue;
        try {
            cookies[name] = decodeURIComponent(value);
        } catch {
            continue;
        }
    }
    return cookies;
}

function readAdminCookie(req, kind) {
    const config = getAdminAuthConfig();
    const cookieName = config.cookies[kind];
    const matches = String(req.headers.cookie || "").split(";")
        .map((part) => part.trim())
        .filter((part) => part.startsWith(`${cookieName}=`));
    if (matches.length !== 1) return "";
    return parseCookies(matches[0])[cookieName] || "";
}

function appendVary(res, value) {
    const existing = String(res.getHeader("Vary") || "");
    const values = new Set(existing.split(",").map((item) => item.trim()).filter(Boolean));
    values.add(value);
    res.setHeader("Vary", [...values].join(", "));
}

function adminCors(req, res, next) {
    const origin = req.get("Origin");
    // Non-browser requests do not need CORS. Protected routes still reject
    // missing cookies/origins through their authentication/mutation guards.
    if (!origin && req.method !== "OPTIONS") return next();
    let config;
    try {
        config = getAdminAuthConfig();
    } catch (error) {
        return next(error);
    }
    appendVary(res, "Origin");
    if (!origin || !config.origins.includes(origin)) {
        return sendError(res, 403, "Unapproved Admin origin", "ADMIN_ORIGIN_REJECTED");
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-MarketPe-CSRF");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") return res.status(204).end();
    return next();
}

function requireAdminMutationOrigin(req, res, next) {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    let config;
    try {
        config = getAdminAuthConfig();
    } catch (error) {
        return next(error);
    }
    if (!config.origins.includes(req.get("Origin"))) {
        return sendError(res, 403, "Unapproved Admin origin", "ADMIN_ORIGIN_REJECTED");
    }
    if (!String(req.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
        return sendError(res, 415, "Admin requests must use application/json", "ADMIN_CONTENT_TYPE_REQUIRED");
    }
    return next();
}

async function requireAdminCookieAuth(req, res, next) {
    try {
        if (!req.headers.cookie) return sendError(res, 401, "Administrator session is required", "ADMIN_SESSION_REQUIRED");
        const token = readAdminCookie(req, "access");
        if (!token || token.length > 4096) return sendError(res, 401, "Administrator session is required", "ADMIN_SESSION_REQUIRED");

        let auth;
        const secret = getJwtSecret();
        try {
            auth = jwt.verify(token, secret, { algorithms: ["HS256"] });
        } catch (error) {
            if (error.name === "TokenExpiredError") return sendError(res, 401, "Administrator access token has expired", "ADMIN_ACCESS_EXPIRED");
            if (error.name === "JsonWebTokenError" || error.name === "NotBeforeError") return sendError(res, 401, "Administrator session is invalid", "ADMIN_SESSION_INVALID");
            throw error;
        }

        if (!auth || typeof auth.sub !== "string" || typeof auth.jti !== "string" || !Number.isFinite(auth.exp) || !(await requireActiveAdminSession(auth.jti))) {
            return sendError(res, 401, "Administrator session is invalid or expired", "ADMIN_SESSION_INVALID");
        }

        req.auth = auth;
        return next();
    } catch (error) {
        return next(error);
    }
}

function requireAdminCsrf(req, res, next) {
    const csrfToken = req.get("X-MarketPe-CSRF");
    if (!req.auth?.jti || !verifyCsrfToken(csrfToken, req.auth.jti)) {
        return sendError(res, 403, "CSRF validation failed", "ADMIN_CSRF_INVALID");
    }
    return next();
}

module.exports = {
    adminCors,
    parseCookies,
    readAdminCookie,
    requireAdminCookieAuth,
    requireAdminCsrf,
    requireAdminMutationOrigin,
};
