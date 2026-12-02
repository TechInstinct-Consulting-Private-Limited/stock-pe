"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");

const WebError = require("../src/web/utils/web-error");

const msg91 = require(
    "../src/web/services/msg91.service"
);

const {
    Msg91AccessTokenService,
} = require("../src/services/msg91-access-token.service");

const {
    createChallenge,
    verifyChallenge,
} = require("../src/web/services/otp-challenge.service");

const databasePath = require.resolve(
    "../src/config/database"
);

const enabled =
    process.env.RUN_LOCAL_WEB_OTP_INTEGRATION === "true";

const MOBILE = "9876543210";

const DEVICE_A = `web:${"a".repeat(64)}`;
const DEVICE_B = `web:${"b".repeat(64)}`;

const OTP = "123456";

function hashToken(token) {
    return createHash("sha256")
        .update(token, "utf8")
        .digest("hex");
}

test(
    "Web OTP PostgreSQL security",
    {
        skip: !enabled,
        timeout: 120000,
    },
    async (t) => {
        require("dotenv").config();

        // ========================================
        // Database Safety Checks
        // ========================================

        assert.notEqual(
            process.env.NODE_ENV,
            "production",
            "Production testing is prohibited."
        );

        assert.ok(
            ["localhost", "127.0.0.1", "::1"].includes(
                process.env.DB_HOST
            ),
            "Only local PostgreSQL is allowed."
        );

        assert.equal(
            process.env.DB_NAME,
            "stockpe_db",
            "Unexpected database name."
        );

        const schema =
            "web_otp_test_" +
            randomUUID().replace(/-/g, "");

        const connectionConfig = {
            host: process.env.DB_HOST,
            port: Number(process.env.DB_PORT || 5432),
            database: process.env.DB_NAME,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            ssl: false,
            max: 10,
            connectionTimeoutMillis: 5000,
        };

        const adminPool = new Pool(connectionConfig);

        let pool;
        let schemaCreated = false;

        const previousDatabase =
            require.cache[databasePath];

        const previousAuthKey =
            process.env.MSG91_AUTH_KEY;

        // ========================================
        // Cleanup
        // ========================================

        t.after(async () => {
            try {
                if (pool) {
                    await pool.end();
                }
            } finally {
                try {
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

                    if (previousAuthKey === undefined) {
                        delete process.env.MSG91_AUTH_KEY;
                    } else {
                        process.env.MSG91_AUTH_KEY =
                            previousAuthKey;
                    }
                }
            }
        });

        // ========================================
        // Isolated Test Schema
        // ========================================

        await adminPool.query(
            `CREATE SCHEMA "${schema}"`
        );

        schemaCreated = true;

        pool = new Pool({
            ...connectionConfig,
            options: `-c search_path=${schema}`,
        });

        const schemaCheck = await pool.query(
            "SELECT current_schema() AS schema"
        );

        assert.equal(
            schemaCheck.rows[0].schema,
            schema
        );

        const migrationDirectory = path.join(
            __dirname,
            "../src/database/migrations"
        );

        const migrations = [
            "028_web_otp_challenges.sql",
            "029_web_otp_token_replay_protection.sql",
        ];

        for (const filename of migrations) {
            const sql = fs.readFileSync(
                path.join(migrationDirectory, filename),
                "utf8"
            );

            await pool.query(sql);
        }

        // Use actual PostgreSQL queries,
        // but only inside the isolated schema.

        require.cache[databasePath] = {
            id: databasePath,
            filename: databasePath,
            loaded: true,
            exports: pool,
        };

        process.env.MSG91_AUTH_KEY =
            "test-only-msg91-auth-key";

        // ========================================
        // Mock External Provider
        // ========================================

        let sendCalls = 0;
        let verifyCalls = 0;
        let tokenVerifyCalls = 0;

        let providerToken = "test-provider-token";

        let rejectOtp = false;

        t.mock.method(
            msg91,
            "sendOtp",
            async () => {
                sendCalls++;

                return {
                    requestId: randomUUID(),
                };
            }
        );

        t.mock.method(
            msg91,
            "verifyOtp",
            async () => {
                verifyCalls++;

                if (rejectOtp) {
                    throw new WebError(
                        400,
                        "OTP_VERIFICATION_FAILED",
                        "Incorrect OTP."
                    );
                }

                return {
                    accessToken: providerToken,
                };
            }
        );

        t.mock.method(
            Msg91AccessTokenService.prototype,
            "verify",
            async ({ expectedMobile }) => {
                tokenVerifyCalls++;

                return {
                    verifiedMobile: expectedMobile,
                };
            }
        );

        // ========================================
        // Test Helpers
        // ========================================

        async function reset() {
            await pool.query(
                "TRUNCATE TABLE web_otp_challenges"
            );

            sendCalls = 0;
            verifyCalls = 0;
            tokenVerifyCalls = 0;

            providerToken = randomUUID();
            rejectOtp = false;
        }

        async function getChallenge(id) {
            const result = await pool.query(
                `SELECT *
                 FROM web_otp_challenges
                 WHERE id = $1`,
                [id]
            );

            return result.rows[0];
        }

        async function createTestChallenge(
            deviceId = DEVICE_A
        ) {
            return createChallenge({
                mobile: MOBILE,
                deviceId,
            });
        }

        async function verifyTestChallenge(
            challengeId,
            deviceId = DEVICE_A
        ) {
            return verifyChallenge({
                challengeId,
                deviceId,
                otp: OTP,
            });
        }

        // ========================================
        // TEST 1: Successful Verification
        // ========================================

        await t.test(
            "valid challenge creation and verification stores only token hash",
            async () => {
                await reset();

                const challenge =
                    await createTestChallenge();

                const response =
                    await verifyTestChallenge(
                        challenge.challengeId
                    );

                assert.equal(response.verified, true);

                const row = await getChallenge(
                    challenge.challengeId
                );

                assert.equal(row.status, "VERIFIED");

                assert.equal(
                    row.provider_token_hash,
                    hashToken(providerToken)
                );

                assert.notEqual(
                    row.provider_token_hash,
                    providerToken
                );

                assert.equal(row.attempts, 1);
                assert.equal(sendCalls, 1);
                assert.equal(verifyCalls, 1);
                assert.equal(tokenVerifyCalls, 1);
            }
        );

        // ========================================
        // TEST 2: Same Challenge Replay
        // ========================================

        await t.test(
            "same challenge cannot be verified twice",
            async () => {
                await reset();

                const challenge =
                    await createTestChallenge();

                await verifyTestChallenge(
                    challenge.challengeId
                );

                await assert.rejects(
                    verifyTestChallenge(
                        challenge.challengeId
                    ),
                    {
                        statusCode: 400,
                        code: "OTP_CHALLENGE_INVALID",
                    }
                );

                assert.equal(verifyCalls, 1);
                assert.equal(tokenVerifyCalls, 1);
            }
        );

        // ========================================
        // TEST 3: Concurrent Verification
        // ========================================

        await t.test(
            "concurrent verification accepts only one request",
            async () => {
                await reset();

                const challenge =
                    await createTestChallenge();

                const results = await Promise.allSettled([
                    verifyTestChallenge(
                        challenge.challengeId
                    ),
                    verifyTestChallenge(
                        challenge.challengeId
                    ),
                ]);

                const accepted = results.filter(
                    (result) =>
                        result.status === "fulfilled"
                );

                const rejected = results.filter(
                    (result) =>
                        result.status === "rejected"
                );

                assert.equal(accepted.length, 1);
                assert.equal(rejected.length, 1);

                assert.equal(
                    rejected[0].reason.code,
                    "OTP_CHALLENGE_INVALID"
                );

                assert.equal(verifyCalls, 1);

                const row = await getChallenge(
                    challenge.challengeId
                );

                assert.equal(row.status, "VERIFIED");
                assert.equal(row.attempts, 1);
            }
        );

        // ========================================
        // TEST 4: Provider Token Replay
        // ========================================

        await t.test(
            "concurrent reuse of provider token across challenges is rejected",
            async () => {
                await reset();

                const first =
                    await createTestChallenge(DEVICE_A);

                // Simulate elapsed cooldown without waiting.
                // Only isolated test records are modified.

                await pool.query(
                    `UPDATE web_otp_challenges
                     SET created_at =
                         NOW() - INTERVAL '61 seconds'
                     WHERE id = $1`,
                    [first.challengeId]
                );

                const second =
                    await createTestChallenge(DEVICE_B);

                const results = await Promise.allSettled([
                    verifyTestChallenge(
                        first.challengeId,
                        DEVICE_A
                    ),
                    verifyTestChallenge(
                        second.challengeId,
                        DEVICE_B
                    ),
                ]);

                const accepted = results.filter(
                    (result) =>
                        result.status === "fulfilled"
                );

                const rejected = results.filter(
                    (result) =>
                        result.status === "rejected"
                );

                assert.equal(accepted.length, 1);
                assert.equal(rejected.length, 1);

                assert.equal(
                    rejected[0].reason.code,
                    "OTP_VERIFICATION_FAILED"
                );

                const rows = await pool.query(
                    `SELECT status, provider_token_hash
                     FROM web_otp_challenges`
                );

                assert.equal(
                    rows.rows.filter(
                        (row) => row.status === "VERIFIED"
                    ).length,
                    1
                );

                assert.equal(
                    rows.rows.filter(
                        (row) => row.status === "FAILED"
                    ).length,
                    1
                );

                assert.equal(
                    rows.rows.filter(
                        (row) =>
                            row.provider_token_hash ===
                            hashToken(providerToken)
                    ).length,
                    1
                );
            }
        );

        // ========================================
        // TEST 5: Incorrect Browser
        // ========================================

        await t.test(
            "wrong browser cannot verify challenge",
            async () => {
                await reset();

                const challenge =
                    await createTestChallenge(DEVICE_A);

                await assert.rejects(
                    verifyTestChallenge(
                        challenge.challengeId,
                        DEVICE_B
                    ),
                    {
                        statusCode: 400,
                        code: "OTP_CHALLENGE_INVALID",
                    }
                );

                assert.equal(verifyCalls, 0);

                const row = await getChallenge(
                    challenge.challengeId
                );

                assert.equal(row.status, "SENT");
                assert.equal(row.attempts, 0);
            }
        );

        // ========================================
        // TEST 6: Expired OTP
        // ========================================

        await t.test(
            "expired challenge cannot be verified",
            async () => {
                await reset();

                const challenge =
                    await createTestChallenge();

                await pool.query(
                    `UPDATE web_otp_challenges
                     SET expires_at =
                         NOW() - INTERVAL '1 second'
                     WHERE id = $1`,
                    [challenge.challengeId]
                );

                await assert.rejects(
                    verifyTestChallenge(
                        challenge.challengeId
                    ),
                    {
                        statusCode: 400,
                        code: "OTP_CHALLENGE_INVALID",
                    }
                );

                assert.equal(verifyCalls, 0);
            }
        );

        // ========================================
        // TEST 7: Maximum Attempts
        // ========================================

        await t.test(
            "five incorrect attempts block challenge",
            async () => {
                await reset();

                const challenge =
                    await createTestChallenge();

                rejectOtp = true;

                for (let attempt = 1; attempt <= 5; attempt++) {
                    await assert.rejects(
                        verifyTestChallenge(
                            challenge.challengeId
                        ),
                        {
                            statusCode: 400,
                            code: "OTP_VERIFICATION_FAILED",
                        }
                    );
                }

                const row = await getChallenge(
                    challenge.challengeId
                );

                assert.equal(row.attempts, 5);
                assert.equal(row.status, "FAILED");

                rejectOtp = false;

                await assert.rejects(
                    verifyTestChallenge(
                        challenge.challengeId
                    ),
                    {
                        statusCode: 400,
                        code: "OTP_CHALLENGE_INVALID",
                    }
                );

                assert.equal(verifyCalls, 5);
                assert.equal(tokenVerifyCalls, 0);
            }
        );

        // ========================================
        // TEST 8: Concurrent OTP Creation
        // ========================================

        await t.test(
            "concurrent OTP creation sends only one provider request",
            async () => {
                await reset();

                const results = await Promise.allSettled([
                    createTestChallenge(),
                    createTestChallenge(),
                ]);

                const accepted = results.filter(
                    (result) =>
                        result.status === "fulfilled"
                );

                const rejected = results.filter(
                    (result) =>
                        result.status === "rejected"
                );

                assert.equal(accepted.length, 1);
                assert.equal(rejected.length, 1);

                assert.equal(
                    rejected[0].reason.statusCode,
                    429
                );

                assert.equal(
                    rejected[0].reason.code,
                    "OTP_RATE_LIMITED"
                );

                assert.equal(sendCalls, 1);

                const result = await pool.query(
                    `SELECT COUNT(*)::INTEGER AS count
                     FROM web_otp_challenges`
                );

                assert.equal(result.rows[0].count, 1);
            }
        );
    }
);