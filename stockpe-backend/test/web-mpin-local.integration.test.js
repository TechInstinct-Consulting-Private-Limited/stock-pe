
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const jwt = require("jsonwebtoken");

const databasePath = require.resolve(
    "../src/config/database"
);

const sessionServicePath = require.resolve(
    "../src/services/auth-session.service"
);

const {
    setupMpin,
    unlockWithMpin,
} = require("../src/web/services/mpin.service");

const {
    continueWithMobile,
} = require("../src/web/services/auth-account.service");

const {
    refreshWebSession,
    logoutWebSession,
} = require("../src/web/services/session.service");

const requireWebSession = require(
    "../src/web/middleware/session-auth.middleware"
);

const enabled =
    process.env.RUN_LOCAL_WEB_MPIN_INTEGRATION === "true";

const MOBILE = "9876543210";
const DEVICE_A = `web:${"a".repeat(64)}`;
const DEVICE_B = `web:${"b".repeat(64)}`;
const MPIN = "654321";

test(
    "Web MPIN PostgreSQL integration",
    {
        skip: !enabled,
        timeout: 120000,
    },
    async (t) => {
        require("dotenv").config();

        // Prevent accidental production execution.

        assert.notEqual(
            process.env.NODE_ENV,
            "production"
        );

        assert.ok(
            ["localhost", "127.0.0.1", "::1"]
                .includes(process.env.DB_HOST)
        );

        assert.equal(
            process.env.DB_NAME,
            "stockpe_db"
        );

        const schema =
            `web_mpin_test_${randomUUID().replace(/-/g, "")}`;

        const dbConfig = {
            host: process.env.DB_HOST,
            port: Number(process.env.DB_PORT || 5432),
            database: process.env.DB_NAME,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            ssl: false,
            max: 10,
            connectionTimeoutMillis: 5000,
        };

        const adminPool = new Pool(dbConfig);

        let pool;
        let schemaCreated = false;

        const previousDatabase =
            require.cache[databasePath];

        const previousSessionService =
            require.cache[sessionServicePath];

        const previousJwtSecret =
            process.env.JWT_SECRET;

        // ====================================
        // Test Cleanup
        // ====================================

        t.after(async () => {
            try {
                if (pool) {
                    await pool.end();
                }

                if (schemaCreated) {
                    await adminPool.query(
                        `DROP SCHEMA "${schema}" CASCADE`
                    );
                }

            } finally {
                await adminPool.end();

                if (previousDatabase) {
                    require.cache[databasePath] =
                        previousDatabase;
                } else {
                    delete require.cache[databasePath];
                }

                if (previousSessionService) {
                    require.cache[sessionServicePath] =
                        previousSessionService;
                } else {
                    delete require.cache[sessionServicePath];
                }

                if (previousJwtSecret === undefined) {
                    delete process.env.JWT_SECRET;
                } else {
                    process.env.JWT_SECRET =
                        previousJwtSecret;
                }
            }
        });

        // ====================================
        // Isolated PostgreSQL Schema
        // ====================================

        await adminPool.query(
            `CREATE SCHEMA "${schema}"`
        );

        schemaCreated = true;

        pool = new Pool({
            ...dbConfig,
            options: `-c search_path=${schema}`,
        });

        const schemaResult = await pool.query(
            "SELECT current_schema() AS schema"
        );

        assert.equal(
            schemaResult.rows[0].schema,
            schema
        );

        // Apply existing migrations only inside
        // the temporary test schema.

        const migrationsDirectory = path.join(
            __dirname,
            "../src/database/migrations"
        );

        const migrations = [
            "001_initial_schema.sql",
            "023_device_mpin_auth.sql",
            "028_web_otp_challenges.sql",
            "029_web_otp_token_replay_protection.sql",
        ];

        for (const filename of migrations) {
            let sql = fs.readFileSync(
                path.join(
                    migrationsDirectory,
                    filename
                ),
                "utf8"
            );

            // Do not modify database extensions.

            sql = sql.replace(
                /CREATE EXTENSION IF NOT EXISTS pgcrypto\s*;/gi,
                ""
            );

            await pool.query(sql);
        }

        // Use the isolated database for real services.

        require.cache[databasePath] = {
            id: databasePath,
            filename: databasePath,
            loaded: true,
            exports: pool,
        };

        delete require.cache[sessionServicePath];

        process.env.JWT_SECRET =
            "local-mpin-test-only-secret-not-for-production";

        const sessionService = require(
            "../src/services/auth-session.service"
        );

        // ====================================
        // Test Helpers
        // ====================================

        async function reset() {
            await pool.query(`
                TRUNCATE TABLE
                    sessions,
                    user_auth_devices,
                    web_otp_challenges,
                    users
                CASCADE
            `);
        }

        async function createVerifiedChallenge(
            deviceId = DEVICE_A
        ) {
            const tokenHash = createHash("sha256")
                .update(randomUUID())
                .digest("hex");

            const result = await pool.query(
                `INSERT INTO web_otp_challenges (
                    mobile,
                    device_id,
                    status,
                    provider_token_hash,
                    verified_at,
                    expires_at
                 )
                 VALUES (
                    $1,
                    $2,
                    'VERIFIED',
                    $3,
                    NOW(),
                    NOW() + INTERVAL '10 minutes'
                 )
                 RETURNING id`,
                [MOBILE, deviceId, tokenHash]
            );

            return result.rows[0].id;
        }

        async function createExistingUser(
            verified = true
        ) {
            const passwordHash = await bcrypt.hash(
                "existing-test-password",
                4
            );

            const result = await pool.query(
                `INSERT INTO users (
                    mobile,
                    password_hash,
                    mobile_verified
                 )
                 VALUES ($1, $2, $3)
                 RETURNING *`,
                [MOBILE, passwordHash, verified]
            );

            return result.rows[0];
        }

        async function enroll(
            challengeId,
            deviceId = DEVICE_A,
            mpin = MPIN
        ) {
            return setupMpin({
                challengeId,
                deviceId,
                mpin,
                confirmMpin: mpin,
            });
        }

        async function unlock(
            mpin = MPIN,
            deviceId = DEVICE_A
        ) {
            return unlockWithMpin({
                mobile: MOBILE,
                deviceId,
                mpin,
            });
        }

        async function getDevice(
            deviceId = DEVICE_A
        ) {
            const result = await pool.query(
                `SELECT *
                 FROM user_auth_devices
                 WHERE device_id = $1`,
                [deviceId]
            );

            return result.rows[0];
        }

        async function countRows(table) {
            const allowedTables = [
                "users",
                "sessions",
                "user_auth_devices",
            ];

            assert.ok(
                allowedTables.includes(table)
            );

            const result = await pool.query(
                `SELECT COUNT(*)::INTEGER AS count
                 FROM ${table}`
            );

            return result.rows[0].count;
        }

        // ====================================
        // Test 1: New Account + MPIN Setup
        // ====================================

        await t.test(
            "creates verified account, MPIN and session atomically",
            async () => {
                await reset();

                const challengeId =
                    await createVerifiedChallenge();

                const result =
                    await enroll(challengeId);

                assert.ok(result.token);
                assert.ok(result.refreshToken);

                assert.equal(
                    result.user.mobile,
                    MOBILE
                );

                assert.equal(
                    await countRows("users"),
                    1
                );

                assert.equal(
                    await countRows("sessions"),
                    1
                );

                const device = await getDevice();

                assert.notEqual(
                    device.mpin_hash,
                    MPIN
                );

                assert.equal(
                    await bcrypt.compare(
                        MPIN,
                        device.mpin_hash
                    ),
                    true
                );

                const challenge =
                    await pool.query(
                        `SELECT status, consumed_at
                         FROM web_otp_challenges
                         WHERE id = $1`,
                        [challengeId]
                    );

                assert.equal(
                    challenge.rows[0].status,
                    "CONSUMED"
                );

                assert.ok(
                    challenge.rows[0].consumed_at
                );

                const session =
                    await pool.query(
                        `SELECT *
                         FROM sessions
                         WHERE user_id = $1`,
                        [result.user.id]
                    );

                assert.equal(
                    session.rows[0].device_id,
                    DEVICE_A
                );

                assert.equal(
                    session.rows[0].refresh_token_hash,
                    createHash("sha256")
                        .update(result.refreshToken)
                        .digest("hex")
                );
            }
        );

        // ====================================
        // Test 2: Existing Account Reuse
        // ====================================

        await t.test(
            "reuses existing user without replacing password",
            async () => {
                await reset();

                const existing =
                    await createExistingUser();

                const challengeId =
                    await createVerifiedChallenge();

                const result =
                    await enroll(challengeId);

                assert.equal(
                    result.user.id,
                    existing.id
                );

                assert.equal(
                    await countRows("users"),
                    1
                );

                const user = await pool.query(
                    `SELECT password_hash
                     FROM users
                     WHERE id = $1`,
                    [existing.id]
                );

                assert.equal(
                    user.rows[0].password_hash,
                    existing.password_hash
                );
            }
        );

        // ====================================
        // Test 3: Unverified Existing Account
        // ====================================

        await t.test(
            "marks existing unverified account as verified",
            async () => {
                await reset();

                const existing =
                    await createExistingUser(false);

                const challengeId =
                    await createVerifiedChallenge();

                const result =
                    await enroll(challengeId);

                assert.equal(
                    result.user.id,
                    existing.id
                );

                const user = await pool.query(
                    `SELECT mobile_verified
                     FROM users
                     WHERE id = $1`,
                    [existing.id]
                );

                assert.equal(
                    user.rows[0].mobile_verified,
                    true
                );
            }
        );

        // ====================================
        // Test 4: Mobile Continue
        // ====================================

        await t.test(
            "selects OTP or MPIN based on browser registration",
            async () => {
                await reset();

                assert.deepEqual(
                    await continueWithMobile({
                        mobile: MOBILE,
                        deviceId: DEVICE_A,
                    }),
                    { next: "OTP" }
                );

                await enroll(
                    await createVerifiedChallenge()
                );

                assert.deepEqual(
                    await continueWithMobile({
                        mobile: MOBILE,
                        deviceId: DEVICE_A,
                    }),
                    { next: "MPIN" }
                );

                assert.deepEqual(
                    await continueWithMobile({
                        mobile: MOBILE,
                        deviceId: DEVICE_B,
                    }),
                    { next: "OTP" }
                );
            }
        );

        // ====================================
        // Test 5: OTP Consumption Replay
        // ====================================

        await t.test(
            "rejects reuse of consumed OTP challenge",
            async () => {
                await reset();

                const challengeId =
                    await createVerifiedChallenge();

                await enroll(challengeId);

                await assert.rejects(
                    enroll(challengeId),
                    { code: "OTP_CHALLENGE_INVALID" }
                );

                assert.equal(
                    await countRows("sessions"),
                    1
                );
            }
        );

        // ====================================
        // Test 6: Concurrent MPIN Setup
        // ====================================

        await t.test(
            "concurrent setup consumes challenge only once",
            async () => {
                await reset();

                const challengeId =
                    await createVerifiedChallenge();

                const results =
                    await Promise.allSettled([
                        enroll(challengeId),
                        enroll(challengeId),
                    ]);

                assert.equal(
                    results.filter(
                        r => r.status === "fulfilled"
                    ).length,
                    1
                );

                const rejected = results.find(
                    r => r.status === "rejected"
                );

                assert.equal(
                    rejected.reason.code,
                    "OTP_CHALLENGE_INVALID"
                );

                assert.equal(
                    await countRows("users"),
                    1
                );

                assert.equal(
                    await countRows("sessions"),
                    1
                );
            }
        );

        // ====================================
        // Test 7: Wrong Browser
        // ====================================

        await t.test(
            "rejects MPIN setup from another browser",
            async () => {
                await reset();

                const challengeId =
                    await createVerifiedChallenge();

                await assert.rejects(
                    enroll(challengeId, DEVICE_B),
                    { code: "OTP_CHALLENGE_INVALID" }
                );

                assert.equal(
                    await countRows("users"),
                    0
                );
            }
        );

        // ====================================
        // Test 8: Correct MPIN Unlock
        // ====================================

        await t.test(
            "correct MPIN creates new browser session",
            async () => {
                await reset();

                const first = await enroll(
                    await createVerifiedChallenge()
                );

                const second = await unlock();

                assert.equal(
                    second.user.id,
                    first.user.id
                );

                assert.notEqual(
                    first.token,
                    second.token
                );

                const active = await pool.query(
                    `SELECT COUNT(*)::INTEGER AS count
                     FROM sessions
                     WHERE revoked_at IS NULL`
                );

                assert.equal(
                    active.rows[0].count,
                    1
                );
            }
        );

        // ====================================
        // Test 9: Failed MPIN Attempts
        // ====================================

        await t.test(
            "five incorrect attempts lock browser",
            async () => {
                await reset();

                await enroll(
                    await createVerifiedChallenge()
                );

                for (let i = 1; i <= 5; i++) {
                    await assert.rejects(
                        unlock("111111"),
                        {
                            code: i === 5
                                ? "MPIN_LOCKED"
                                : "INVALID_MPIN",
                        }
                    );
                }

                const device = await getDevice();

                assert.equal(
                    device.failed_mpin_attempts,
                    5
                );

                assert.ok(
                    new Date(device.locked_until)
                        > new Date()
                );

                await assert.rejects(
                    unlock(),
                    { code: "MPIN_LOCKED" }
                );
            }
        );

        // ====================================
        // Test 10: Concurrent Failed Attempts
        // ====================================

        await t.test(
            "concurrent incorrect MPIN attempts cannot bypass lock",
            async () => {
                await reset();

                await enroll(
                    await createVerifiedChallenge()
                );

                const results =
                    await Promise.allSettled(
                        Array.from(
                            { length: 6 },
                            () => unlock("111111")
                        )
                    );

                assert.ok(
                    results.every(
                        r => r.status === "rejected"
                    )
                );

                const device = await getDevice();

                assert.equal(
                    device.failed_mpin_attempts,
                    5
                );

                assert.ok(
                    new Date(device.locked_until)
                        > new Date()
                );
            }
        );

        // ====================================
        // Test 11: OTP-Based MPIN Reset
        // ====================================

        await t.test(
            "verified OTP resets MPIN and clears lock",
            async () => {
                await reset();

                const first = await enroll(
                    await createVerifiedChallenge()
                );

                await pool.query(
                    `UPDATE user_auth_devices
                     SET failed_mpin_attempts = 5,
                         locked_until =
                            NOW() + INTERVAL '15 minutes'`
                );

                const newMpin = "246810";

                const second = await enroll(
                    await createVerifiedChallenge(),
                    DEVICE_A,
                    newMpin
                );

                assert.equal(
                    first.user.id,
                    second.user.id
                );

                const device = await getDevice();

                assert.equal(
                    device.failed_mpin_attempts,
                    0
                );

                assert.equal(
                    device.locked_until,
                    null
                );

                await assert.rejects(
                    unlock(MPIN),
                    { code: "INVALID_MPIN" }
                );

                assert.ok(
                    (await unlock(newMpin)).token
                );
            }
        );

        // ====================================
        // Test 12: Transaction Rollback
        // ====================================

        await t.test(
            "session creation failure rolls back account and MPIN",
            async (subtest) => {
                await reset();

                const challengeId =
                    await createVerifiedChallenge();

                subtest.mock.method(
                    sessionService,
                    "issueSession",
                    async () => {
                        throw new Error(
                            "Simulated session failure"
                        );
                    }
                );

                await assert.rejects(
                    enroll(challengeId),
                    /Simulated session failure/
                );

                assert.equal(
                    await countRows("users"),
                    0
                );

                assert.equal(
                    await countRows("user_auth_devices"),
                    0
                );

                assert.equal(
                    await countRows("sessions"),
                    0
                );

                const challenge = await pool.query(
                    `SELECT status, consumed_at
                     FROM web_otp_challenges
                     WHERE id = $1`,
                    [challengeId]
                );

                assert.equal(
                    challenge.rows[0].status,
                    "VERIFIED"
                );

                assert.equal(
                    challenge.rows[0].consumed_at,
                    null
                );
            }
        );

        // ====================================
        // Test 13: Atomic Session Refresh
        // ====================================

        await t.test(
            "refresh rotates tokens and rejects old refresh token",
            async () => {
                await reset();

                const first = await enroll(
                    await createVerifiedChallenge()
                );

                const second = await refreshWebSession({
                    refreshToken: first.refreshToken,
                    deviceId: DEVICE_A,
                });

                assert.equal(
                    first.user.id,
                    second.user.id
                );

                assert.notEqual(
                    first.token,
                    second.token
                );

                assert.notEqual(
                    first.refreshToken,
                    second.refreshToken
                );

                await assert.rejects(
                    refreshWebSession({
                        refreshToken: first.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                    { code: "REFRESH_SESSION_INVALID" }
                );

                const active = await pool.query(
                    `SELECT COUNT(*)::INTEGER AS count
                     FROM sessions
                     WHERE revoked_at IS NULL`
                );

                assert.equal(
                    active.rows[0].count,
                    1
                );
            }
        );

        // ====================================
        // Test 14: Concurrent Refresh
        // ====================================

        await t.test(
            "concurrent refresh permits only one rotation",
            async () => {
                await reset();

                const session = await enroll(
                    await createVerifiedChallenge()
                );

                const results = await Promise.allSettled([
                    refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                    refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                ]);

                assert.equal(
                    results.filter(
                        r => r.status === "fulfilled"
                    ).length,
                    1
                );

                assert.equal(
                    results.find(
                        r => r.status === "rejected"
                    ).reason.code,
                    "REFRESH_SESSION_INVALID"
                );
            }
        );

        // ====================================
        // Test 15: Wrong Browser Refresh
        // ====================================

        await t.test(
            "refresh rejects another browser",
            async () => {
                await reset();

                const session = await enroll(
                    await createVerifiedChallenge()
                );

                await assert.rejects(
                    refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_B,
                    }),
                    { code: "REFRESH_SESSION_INVALID" }
                );

                assert.ok(
                    (await refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    })).token
                );
            }
        );

        // ====================================
        // Test 16: Expired Refresh Token
        // ====================================

        await t.test(
            "expired refresh token is rejected",
            async () => {
                await reset();

                const session = await enroll(
                    await createVerifiedChallenge()
                );

                await pool.query(
                    `UPDATE sessions
                     SET refresh_expires_at =
                         NOW() - INTERVAL '1 minute'`
                );

                await assert.rejects(
                    refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                    { code: "REFRESH_SESSION_INVALID" }
                );
            }
        );

        // ====================================
        // Test 17: Refresh Transaction Rollback
        // ====================================

        await t.test(
            "failed refresh restores previous session",
            async (subtest) => {
                await reset();

                const session = await enroll(
                    await createVerifiedChallenge()
                );

                subtest.mock.method(
                    sessionService,
                    "issueSession",
                    async () => {
                        throw new Error(
                            "Simulated refresh failure"
                        );
                    }
                );

                await assert.rejects(
                    refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                    /Simulated refresh failure/
                );

                const result = await pool.query(
                    `SELECT revoked_at
                     FROM sessions
                     WHERE refresh_token_hash = $1`,
                    [
                        createHash("sha256")
                            .update(session.refreshToken)
                            .digest("hex")
                    ]
                );

                assert.equal(
                    result.rows[0].revoked_at,
                    null
                );
            }
        );

        // ====================================
        // Test 18: Browser-Specific Logout
        // ====================================

        await t.test(
            "logout preserves other browser and mobile sessions",
            async () => {
                await reset();

                const first = await enroll(
                    await createVerifiedChallenge()
                );

                const second = await enroll(
                    await createVerifiedChallenge(DEVICE_B),
                    DEVICE_B
                );

                const mobileDevice =
                    "mobile-test-device-001";

                const mobileSession =
                    await sessionService.issueSession({
                        userId: first.user.id,
                        mobile: MOBILE,
                        deviceId: mobileDevice,
                    });

                assert.equal(
                    first.user.id,
                    second.user.id
                );

                const result = await logoutWebSession({
                    userId: first.user.id,
                    deviceId: DEVICE_A,
                });

                assert.equal(
                    result.loggedOut,
                    true
                );

                await assert.rejects(
                    refreshWebSession({
                        refreshToken: first.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                    { code: "REFRESH_SESSION_INVALID" }
                );

                const active = await pool.query(
                    `SELECT device_id
                     FROM sessions
                     WHERE revoked_at IS NULL`
                );

                assert.deepEqual(
                    active.rows
                        .map(row => row.device_id)
                        .sort(),
                    [DEVICE_B, mobileDevice].sort()
                );

                assert.equal(
                    await sessionService.requireActiveSession(
                        jwt.decode(mobileSession.token).jti
                    ),
                    true
                );

                // Logout must preserve MPIN registration.

                assert.deepEqual(
                    await continueWithMobile({
                        mobile: MOBILE,
                        deviceId: DEVICE_A,
                    }),
                    { next: "MPIN" }
                );

                assert.ok(
                    (await unlock()).token
                );
            }
        );

        // ====================================
        // Test 19: Legacy Session Isolation
        // ====================================

        await t.test(
            "legacy authentication rejects web sessions",
            async () => {
                await reset();

                const session = await enroll(
                    await createVerifiedChallenge()
                );

                const payload = jwt.decode(
                    session.token
                );

                assert.equal(
                    await sessionService.requireActiveSession(
                        payload.jti
                    ),
                    false
                );

                await assert.rejects(
                    sessionService.refreshSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    }),
                    { statusCode: 401 }
                );

                // Rejected legacy refresh must not
                // invalidate the actual web session.

                assert.ok(
                    (await refreshWebSession({
                        refreshToken: session.refreshToken,
                        deviceId: DEVICE_A,
                    })).token
                );
            }
        );

        // ====================================
        // Test 20: Web Session Middleware
        // ====================================

        await t.test(
            "web middleware validates browser and active session",
            async () => {
                await reset();

                const session = await enroll(
                    await createVerifiedChallenge()
                );

                async function authenticate(
                    token,
                    deviceId
                ) {
                    const headers = {
                        authorization: `Bearer ${token}`,
                        "x-web-device-id": deviceId,
                    };

                    const req = {
                        get(name) {
                            return headers[
                                name.toLowerCase()
                            ];
                        },
                    };

                    let authenticationError;

                    await requireWebSession(
                        req,
                        {},
                        error => {
                            authenticationError = error;
                        }
                    );

                    if (authenticationError) {
                        throw authenticationError;
                    }

                    return req.webAuth;
                }

                const auth = await authenticate(
                    session.token,
                    DEVICE_A
                );

                assert.equal(
                    auth.userId,
                    session.user.id
                );

                assert.equal(
                    auth.deviceId,
                    DEVICE_A
                );

                await assert.rejects(
                    authenticate(
                        session.token,
                        DEVICE_B
                    ),
                    { code: "SESSION_REVOKED" }
                );

                const legacy =
                    await sessionService.issueSession({
                        userId: session.user.id,
                        mobile: MOBILE,
                    });

                await assert.rejects(
                    authenticate(
                        legacy.token,
                        DEVICE_A
                    ),
                    { code: "SESSION_REVOKED" }
                );

                await logoutWebSession({
                    userId: session.user.id,
                    deviceId: DEVICE_A,
                });

                await assert.rejects(
                    authenticate(
                        session.token,
                        DEVICE_A
                    ),
                    { code: "SESSION_REVOKED" }
                );
            }
        );
    }
);
