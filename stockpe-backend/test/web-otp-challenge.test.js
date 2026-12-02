"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createChallenge,
    verifyChallenge,
} = require("../src/web/services/otp-challenge.service");

const VALID_MOBILE = "9876543210";
const VALID_DEVICE = `web:${"a".repeat(64)}`;

const VALID_CHALLENGE =
    "12345678-1234-1234-1234-123456789012";

function expectedError(statusCode, code) {
    return (error) => {
        assert.equal(error.statusCode, statusCode);
        assert.equal(error.code, code);

        return true;
    };
}

// ========================================
// OTP Creation Validation
// ========================================

test("OTP creation rejects an invalid mobile number", async () => {
    await assert.rejects(
        createChallenge({
            mobile: "123",
            deviceId: VALID_DEVICE,
        }),
        expectedError(400, "INVALID_MOBILE")
    );
});

test("OTP creation rejects a missing mobile number", async () => {
    await assert.rejects(
        createChallenge({
            deviceId: VALID_DEVICE,
        }),
        expectedError(400, "INVALID_MOBILE")
    );
});

test("OTP creation rejects a numeric mobile value", async () => {
    await assert.rejects(
        createChallenge({
            mobile: 9876543210,
            deviceId: VALID_DEVICE,
        }),
        expectedError(400, "INVALID_MOBILE")
    );
});

test("OTP creation rejects an invalid browser device", async () => {
    await assert.rejects(
        createChallenge({
            mobile: VALID_MOBILE,
            deviceId: "invalid-device",
        }),
        expectedError(400, "INVALID_DEVICE")
    );
});

test("OTP creation rejects a missing browser device", async () => {
    await assert.rejects(
        createChallenge({
            mobile: VALID_MOBILE,
        }),
        expectedError(400, "INVALID_DEVICE")
    );
});

// ========================================
// OTP Verification Validation
// ========================================

test("OTP verification rejects an invalid challenge ID", async () => {
    await assert.rejects(
        verifyChallenge({
            challengeId: "invalid-challenge",
            deviceId: VALID_DEVICE,
            otp: "123456",
        }),
        expectedError(400, "INVALID_OTP_REQUEST")
    );
});

test("OTP verification rejects a missing challenge ID", async () => {
    await assert.rejects(
        verifyChallenge({
            deviceId: VALID_DEVICE,
            otp: "123456",
        }),
        expectedError(400, "INVALID_OTP_REQUEST")
    );
});

test("OTP verification rejects an invalid device", async () => {
    await assert.rejects(
        verifyChallenge({
            challengeId: VALID_CHALLENGE,
            deviceId: "invalid-device",
            otp: "123456",
        }),
        expectedError(400, "INVALID_DEVICE")
    );
});

test("OTP verification rejects a short OTP", async () => {
    await assert.rejects(
        verifyChallenge({
            challengeId: VALID_CHALLENGE,
            deviceId: VALID_DEVICE,
            otp: "123",
        }),
        expectedError(400, "INVALID_OTP")
    );
});

test("OTP verification rejects a non-numeric OTP", async () => {
    await assert.rejects(
        verifyChallenge({
            challengeId: VALID_CHALLENGE,
            deviceId: VALID_DEVICE,
            otp: "abcdef",
        }),
        expectedError(400, "INVALID_OTP")
    );
});

test("OTP verification rejects a numeric OTP value", async () => {
    await assert.rejects(
        verifyChallenge({
            challengeId: VALID_CHALLENGE,
            deviceId: VALID_DEVICE,
            otp: 123456,
        }),
        expectedError(400, "INVALID_OTP")
    );
});

test("OTP verification rejects a missing OTP", async () => {
    await assert.rejects(
        verifyChallenge({
            challengeId: VALID_CHALLENGE,
            deviceId: VALID_DEVICE,
        }),
        expectedError(400, "INVALID_OTP")
    );
});