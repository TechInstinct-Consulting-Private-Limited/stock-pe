"use strict";

const crypto = require("crypto");

const PRODUCTION_ADMIN_ORIGIN = "https://admin.market-pe.com";
const PRODUCTION_COOKIE_NAMES = Object.freeze({
    access: "__Host-marketpe_admin_access",
    refresh: "__Host-marketpe_admin_refresh",
});
const LOCAL_COOKIE_NAMES = Object.freeze({
    access: "marketpe_admin_access",
    refresh: "marketpe_admin_refresh",
});

function configurationError(message) {
    const error = new Error(message);
    error.statusCode = 503;
    error.isOperational = true;
    error.code = "ADMIN_AUTH_CONFIGURATION_ERROR";
    return error;
}

function parseOrigins(value) {
    return String(value || "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);
}

function isApprovedLocalOrigin(origin) {
    try {
        const parsed = new URL(origin);
        return parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) && parsed.origin === origin && !parsed.username && !parsed.password;
    } catch {
        return false;
    }
}

function getAdminAuthConfig() {
    const productionEnabled = process.env.ADMIN_AUTH_PRODUCTION_ENABLED === "true";
    const localEnabled = process.env.ADMIN_AUTH_LOCAL_DEVELOPMENT === "true";

    if (productionEnabled && localEnabled) {
        throw configurationError("Production and local Admin authentication cannot both be enabled");
    }

    if (localEnabled && process.env.NODE_ENV === "production") {
        throw configurationError("Local Admin authentication is forbidden in production");
    }

    if (process.env.ADMIN_AUTH_PRODUCTION_ENABLED === "true") {
        const origin = process.env.ADMIN_AUTH_ALLOWED_ORIGIN;
        if (origin !== PRODUCTION_ADMIN_ORIGIN || process.env.ADMIN_AUTH_COOKIE_SECURE !== "true") {
            throw configurationError("Production Admin cookie authentication is not securely configured");
        }
        if (!process.env.ADMIN_CSRF_SECRET || process.env.ADMIN_CSRF_SECRET.length < 32) {
            throw configurationError("ADMIN_CSRF_SECRET must be configured securely");
        }
        return {
            mode: "production",
            origins: [PRODUCTION_ADMIN_ORIGIN],
            secure: true,
            cookies: PRODUCTION_COOKIE_NAMES,
        };
    }

    if (process.env.ADMIN_AUTH_LOCAL_DEVELOPMENT === "true") {
        const origins = parseOrigins(process.env.ADMIN_AUTH_LOCAL_ORIGINS);
        if (!origins.length || origins.some((origin) => !isApprovedLocalOrigin(origin))) {
            throw configurationError("Local Admin origins must be explicit localhost HTTP origins");
        }
        if (!process.env.ADMIN_CSRF_SECRET || process.env.ADMIN_CSRF_SECRET.length < 32) {
            throw configurationError("ADMIN_CSRF_SECRET must be configured securely");
        }
        return {
            mode: "local",
            origins,
            secure: false,
            cookies: LOCAL_COOKIE_NAMES,
        };
    }

    throw configurationError("Admin cookie authentication is disabled until a secure explicit configuration is provided");
}

function cookieOptions(config, maxAge) {
    return {
        httpOnly: true,
        secure: config.secure,
        sameSite: "strict",
        path: "/",
        maxAge: Math.max(0, maxAge),
    };
}

function clearAdminCookies(res, config = getAdminAuthConfig()) {
    const options = cookieOptions(config, 0);
    delete options.maxAge;
    res.clearCookie(config.cookies.access, options);
    res.clearCookie(config.cookies.refresh, options);
}

function setAdminCookies(res, session, config = getAdminAuthConfig()) {
    const accessMaxAge = new Date(session.accessTokenExpiresAt).getTime() - Date.now();
    const refreshMaxAge = new Date(session.refreshTokenExpiresAt).getTime() - Date.now();
    res.cookie(config.cookies.access, session.token, cookieOptions(config, accessMaxAge));
    res.cookie(config.cookies.refresh, session.refreshToken, cookieOptions(config, refreshMaxAge));
}

function createCsrfToken({ sessionJti, expiresAt }) {
    getAdminAuthConfig();

    if (typeof sessionJti !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sessionJti)) {
        throw new Error("Invalid administrator session identifier");
    }

    const expiry = Math.floor(new Date(expiresAt).getTime() / 1000);
    if (!Number.isSafeInteger(expiry) || expiry <= Math.floor(Date.now() / 1000) || expiry > 999999999999) {
        throw new Error("Invalid administrator CSRF token expiry");
    }

    const nonce = crypto.randomBytes(18).toString("base64url");
    const payload = `${sessionJti}.${expiry}.${nonce}`;
    const signature = crypto.createHmac("sha256", process.env.ADMIN_CSRF_SECRET).update(payload).digest("base64url");
    return `v1.${payload}.${signature}`;
}

function verifyCsrfToken(token, sessionJti) {
    getAdminAuthConfig();

    if (typeof token !== "string" || token.length > 256) return false;
    if (typeof sessionJti !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sessionJti)) return false;

    const parts = token.split(".");
    if (parts.length !== 5 || parts[0] !== "v1") return false;

    const [, tokenJti, expiry, nonce, suppliedSignature] = parts;
    const expiresAt = Number(expiry);

    if (tokenJti !== sessionJti || !/^\d{1,12}$/.test(expiry) || !Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false;
    if (!/^[A-Za-z0-9_-]{24}$/.test(nonce) || !/^[A-Za-z0-9_-]{43}$/.test(suppliedSignature)) return false;

    const payload = `${tokenJti}.${expiry}.${nonce}`;
    const expectedSignature = crypto.createHmac("sha256", process.env.ADMIN_CSRF_SECRET).update(payload).digest("base64url");
    const supplied = Buffer.from(suppliedSignature);
    const expected = Buffer.from(expectedSignature);

    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

module.exports = {
    clearAdminCookies,
    configurationError,
    createCsrfToken,
    getAdminAuthConfig,
    setAdminCookies,
    verifyCsrfToken,
};
