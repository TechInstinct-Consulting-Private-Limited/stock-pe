"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const WebError = require("../src/web/utils/web-error");

const msg91 = require("../src/web/services/msg91.service");

const {
    Msg91AccessTokenService,
} = require("../src/services/msg91-access-token.service");

const databasePath = require.resolve(
    "../src/config/database"
);

const {
    createChallenge,
    verifyChallenge,
} = require("../src/web/services/otp-challenge.service");

const MOBILE = "9876543210";
const DEVICE = `web:${"a".repeat(64)}`;

const CHALLENGE_ID =
    "12345678-1234-1234-1234-123456789012";

const PROVIDER_REQUEST_ID = "test-provider-request";

const EXPIRES_AT = new Date(
    Date.now() + 5 * 60 * 1000
);

function mockDatabase(t, database) {
    const previous = require.cache[databasePath];

    require.cache[databasePath] = {
        id: databasePath,
        filename: databasePath,
        loaded: true,
        exports: database,
    };

    t.after(() => {
        if (previous) {
            require.cache[databasePath] = previous;
        } else {
            delete require.cache[databasePath];
        }
    });
}

function result(rows = []) {
    return {
        rows,
        rowCount: rows.length,
    };
}

// ========================================
// OTP Creation
// ========================================

test("creates an OTP challenge successfully", async (t) => {
    const statements = [];
    let released = false;

    const client = {
        async query(sql) {
            statements.push(sql);

            if (sql.includes("COUNT(*)")) {
                return result([{
                    mobile_count: "0",
                    device_count: "0",
                    cooldown_count: "0",
                }]);
            }

            if (sql.includes("INSERT INTO web_otp_challenges")) {
                return result([{ id: CHALLENGE_ID }]);
            }

            return result();
        },

        release() {
            released = true;
        },
    };

    mockDatabase(t, {
        async connect() {
            return client;
        },

        async query(sql, params) {
            assert.match(sql, /status = 'SENT'/);

            assert.deepEqual(params, [
                CHALLENGE_ID,
                PROVIDER_REQUEST_ID,
            ]);

            return result([{
                id: CHALLENGE_ID,
                expires_at: EXPIRES_AT,
            }]);
        },
    });

    const sendOtp = t.mock.method(
        msg91,
        "sendOtp",
        async (mobile) => {
            assert.equal(mobile, MOBILE);
            assert.equal(released, true);
            assert.ok(statements.includes("COMMIT"));

            return {
                requestId: PROVIDER_REQUEST_ID,
            };
        }
    );

    const response = await createChallenge({
        mobile: MOBILE,
        deviceId: DEVICE,
    });

    assert.equal(response.challengeId, CHALLENGE_ID);
    assert.equal(response.expiresAt, EXPIRES_AT);
    assert.equal(response.resendAfterSeconds, 60);

    assert.equal(sendOtp.mock.callCount(), 1);
    assert.equal(released, true);
    assert.ok(statements.includes("BEGIN"));
    assert.ok(statements.includes("COMMIT"));
});

// ========================================
// OTP Rate Limiting
// ========================================

test("rejects OTP requests during cooldown", async (t) => {
    const statements = [];
    let released = false;

    mockDatabase(t, {
        async connect() {
            return {
                async query(sql) {
                    statements.push(sql);

                    if (sql.includes("COUNT(*)")) {
                        return result([{
                            mobile_count: "1",
                            device_count: "1",
                            cooldown_count: "1",
                        }]);
                    }

                    return result();
                },

                release() {
                    released = true;
                },
            };
        },
    });

    const sendOtp = t.mock.method(
        msg91,
        "sendOtp",
        async () => {
            throw new Error("Provider must not be called");
        }
    );

    await assert.rejects(
        createChallenge({
            mobile: MOBILE,
            deviceId: DEVICE,
        }),
        {
            statusCode: 429,
            code: "OTP_RATE_LIMITED",
        }
    );

    assert.equal(sendOtp.mock.callCount(), 0);
    assert.ok(statements.includes("ROLLBACK"));
    assert.equal(released, true);
});

// ========================================
// Successful OTP Verification
// ========================================

test("verifies OTP and confirms mobile ownership", async (t) => {
    const previousAuthKey = process.env.MSG91_AUTH_KEY;

        process.env.MSG91_AUTH_KEY = "test-only-msg91-auth-key";

        t.after(() => {
            if (previousAuthKey === undefined) {
                delete process.env.MSG91_AUTH_KEY;
            } else {
                process.env.MSG91_AUTH_KEY = previousAuthKey;
            }
        });
    let queryCount = 0;

    mockDatabase(t, {
        async query(sql, params) {
            queryCount++;

            if (queryCount === 1) {
                assert.match(sql, /status = 'VERIFYING'/);

                assert.equal(params[0], CHALLENGE_ID);
                assert.equal(params[1], DEVICE);

                return result([{
                    id: CHALLENGE_ID,
                    mobile: MOBILE,
                    provider_request_id: PROVIDER_REQUEST_ID,
                    attempts: 1,
                }]);
            }

            if (sql.includes("SET status = CASE")) {
                return result();
            }

            assert.match(sql, /status = 'VERIFIED'/);

            return result([{ id: CHALLENGE_ID }]);
        },
    });

    const verifyOtp = t.mock.method(
        msg91,
        "verifyOtp",
        async (requestId, otp) => {
            assert.equal(requestId, PROVIDER_REQUEST_ID);
            assert.equal(otp, "123456");

            return {
                accessToken: "simulated-access-token",
            };
        }
    );

    const verifyToken = t.mock.method(
        Msg91AccessTokenService.prototype,
        "verify",
        async ({ accessToken, expectedMobile }) => {
            assert.equal(
                accessToken,
                "simulated-access-token"
            );

            assert.equal(expectedMobile, MOBILE);

            return {
    verifiedMobile: MOBILE,
};
        }
    );

    const response = await verifyChallenge({
        challengeId: CHALLENGE_ID,
        deviceId: DEVICE,
        otp: "123456",
    });

    assert.deepEqual(response, {
        challengeId: CHALLENGE_ID,
        verified: true,
    });

    assert.equal(verifyOtp.mock.callCount(), 1);
    assert.equal(verifyToken.mock.callCount(), 1);
    assert.equal(queryCount, 2);
});

// ========================================
// Invalid or Expired Challenge
// ========================================

test("rejects an unavailable OTP challenge", async (t) => {
    mockDatabase(t, {
        async query() {
            return result();
        },
    });

    const verifyOtp = t.mock.method(
        msg91,
        "verifyOtp",
        async () => {
            throw new Error("Provider must not be called");
        }
    );

    await assert.rejects(
        verifyChallenge({
            challengeId: CHALLENGE_ID,
            deviceId: DEVICE,
            otp: "123456",
        }),
        {
            statusCode: 400,
            code: "OTP_CHALLENGE_INVALID",
        }
    );

    assert.equal(verifyOtp.mock.callCount(), 0);
});

// ========================================
// Incorrect OTP
// ========================================

test("handles an incorrect OTP without verifying the challenge", async (t) => {
    let queryCount = 0;

    mockDatabase(t, {
        async query(sql, params) {
            queryCount++;

            if (queryCount === 1) {
                return result([{
                    id: CHALLENGE_ID,
                    mobile: MOBILE,
                    provider_request_id: PROVIDER_REQUEST_ID,
                    attempts: 1,
                }]);
            }

            assert.match(sql, /SET status = CASE/);
            assert.equal(params[0], CHALLENGE_ID);
            assert.equal(params[2], true);

            return result();
        },
    });

    t.mock.method(
        msg91,
        "verifyOtp",
        async () => {
            throw new WebError(
                400,
                "OTP_VERIFICATION_FAILED",
                "Incorrect OTP."
            );
        }
    );

    const verifyToken = t.mock.method(
        Msg91AccessTokenService.prototype,
        "verify",
        async () => {
            throw new Error("Token verifier must not be called");
        }
    );

    await assert.rejects(
        verifyChallenge({
            challengeId: CHALLENGE_ID,
            deviceId: DEVICE,
            otp: "111111",
        }),
        {
            statusCode: 400,
            code: "OTP_VERIFICATION_FAILED",
        }
    );

    assert.equal(verifyToken.mock.callCount(), 0);
    assert.equal(queryCount, 2);
});