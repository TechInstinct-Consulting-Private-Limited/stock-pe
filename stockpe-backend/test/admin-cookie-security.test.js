"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/security/admin-auth.config");
const databasePath = require.resolve("../src/config/database");
require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release() {} }) } };
const { adminCors, readAdminCookie } = require("../src/middleware/admin-browser-security");

const originalEnv = { ...process.env };
const jti = "11111111-1111-4111-8111-111111111111";
function localConfig() {
    process.env.ADMIN_AUTH_LOCAL_DEVELOPMENT = "true";
    process.env.ADMIN_AUTH_LOCAL_ORIGINS = "http://localhost:5173";
    process.env.ADMIN_CSRF_SECRET = "a".repeat(48);
    delete process.env.ADMIN_AUTH_PRODUCTION_ENABLED;
}
function restore() { for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key]; Object.assign(process.env, originalEnv); }

test.after(restore);

test("Admin cookie configuration fails closed without an explicit secure mode", () => {
    delete process.env.ADMIN_AUTH_LOCAL_DEVELOPMENT;
    delete process.env.ADMIN_AUTH_PRODUCTION_ENABLED;
    assert.throws(() => config.getAdminAuthConfig(), { code: "ADMIN_AUTH_CONFIGURATION_ERROR" });
    localConfig();
});

test("Admin CSRF values are session-bound and expire safely", () => {
    localConfig();
    const token = config.createCsrfToken({ sessionJti: jti, expiresAt: new Date(Date.now() + 60_000).toISOString() });
    assert.equal(config.verifyCsrfToken(token, jti), true);
    assert.equal(config.verifyCsrfToken(token, "22222222-2222-4222-8222-222222222222"), false);
    assert.equal(config.verifyCsrfToken(`${token}x`, jti), false);
});

test("Admin cookie helpers use HttpOnly strict host-only attributes", () => {
    localConfig();
    const calls = []; const res = { cookie: (...args) => calls.push(args), clearCookie: (...args) => calls.push(args) };
    config.setAdminCookies(res, { token: "access", refreshToken: "refresh", accessTokenExpiresAt: new Date(Date.now() + 60_000).toISOString(), refreshTokenExpiresAt: new Date(Date.now() + 120_000).toISOString() });
    assert.equal(calls.length, 2);
    for (const [, , options] of calls) { assert.equal(options.httpOnly, true); assert.equal(options.sameSite, "strict"); assert.equal(options.path, "/"); assert.equal("domain" in options, false); }
});

test("Admin CORS accepts only the configured origin and rejects duplicate cookies", async () => {
    localConfig();
    const headers = new Map(); let nextCalled = false;
    const res = { getHeader: (name) => headers.get(name), setHeader: (name, value) => headers.set(name, value), status: () => ({ json: (body) => ({ body }), end: () => {} }), end: () => {} };
    await adminCors({ method: "OPTIONS", get: (name) => name === "Origin" ? "http://localhost:5173" : undefined }, res, () => { nextCalled = true; });
    assert.equal(headers.get("Access-Control-Allow-Origin"), "http://localhost:5173"); assert.equal(nextCalled, false);
    const req = { headers: { cookie: "marketpe_admin_access=one; marketpe_admin_access=two" } };
    assert.equal(readAdminCookie(req, "access"), "");
});
