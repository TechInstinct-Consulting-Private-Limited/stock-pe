"use strict";

const WebError = require("../utils/web-error");

const BASE_URL = "https://api.msg91.com/api/v5/widget";

const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const OTP_PATTERN = /^\d{6}$/;

function getCredentials() {
    const widgetId = process.env.MSG91_WIDGET_ID;
    const tokenAuth = process.env.MSG91_TOKEN_AUTH;

    if (!widgetId || !tokenAuth) {
        throw new WebError(
            503,
            "OTP_SERVICE_UNAVAILABLE",
            "OTP service is currently unavailable."
        );
    }

    return { widgetId, tokenAuth };
}

async function requestMsg91(endpoint, payload) {
    const credentials = getCredentials();

    let response;

    try {
        response = await fetch(
            `${BASE_URL}/${endpoint}`,
            {
                method: "POST",
                headers: {
                    Accept: "application/json",
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    ...payload,
                    ...credentials,
                }),
                signal: AbortSignal.timeout(10000),
                redirect: "error",
            }
        );
    } catch {
        throw new WebError(
            503,
            "OTP_SERVICE_UNAVAILABLE",
            "OTP service is temporarily unavailable."
        );
    }

    if (response.status === 429) {
        throw new WebError(
            429,
            "OTP_RATE_LIMITED",
            "Too many OTP requests. Please try again later."
        );
    }

    if (!response.ok) {
        throw new WebError(
            503,
            "OTP_SERVICE_UNAVAILABLE",
            "OTP service could not process your request."
        );
    }

    let result;

    try {
        result = await response.json();
    } catch {
        throw new WebError(
            503,
            "OTP_SERVICE_UNAVAILABLE",
            "Invalid response from OTP service."
        );
    }

    if (!result || typeof result !== "object") {
        throw new WebError(
            503,
            "OTP_SERVICE_UNAVAILABLE",
            "Invalid response from OTP service."
        );
    }

    if (
        result.message === "IPBlocked" ||
        String(result.code) === "408"
    ) {
        throw new WebError(
            429,
            "OTP_RATE_LIMITED",
            "OTP requests are temporarily restricted. Please try again later."
        );
    }

    return result;
}

function validateRequestId(requestId) {
    if (
        typeof requestId !== "string" ||
        requestId.trim().length === 0 ||
        requestId.length > 512
    ) {
        throw new WebError(
            400,
            "INVALID_OTP_REQUEST",
            "Invalid OTP request."
        );
    }
}

async function sendOtp(mobile) {
    if (
        typeof mobile !== "string" ||
        !MOBILE_PATTERN.test(mobile)
    ) {
        throw new WebError(
            400,
            "INVALID_MOBILE",
            "Enter a valid 10-digit Indian mobile number."
        );
    }

    const result = await requestMsg91("sendOtp", {
        identifier: `91${mobile}`,
    });

    if (
        result.type !== "success" ||
        typeof result.message !== "string" ||
        !result.message.trim() ||
        result.message.length > 512
    ) {
        throw new WebError(
            503,
            "OTP_SEND_FAILED",
            "Unable to send OTP. Please try again."
        );
    }

    return {
        requestId: result.message,
    };
}

async function verifyOtp(requestId, otp) {
    validateRequestId(requestId);

    if (
        typeof otp !== "string" ||
        !OTP_PATTERN.test(otp)
    ) {
        throw new WebError(
            400,
            "INVALID_OTP",
            "Enter a valid 6-digit OTP."
        );
    }

    const result = await requestMsg91("verifyOtp", {
        reqId: requestId,
        otp,
    });

    if (result.type !== "success") {
        throw new WebError(
            400,
            "OTP_VERIFICATION_FAILED",
            "OTP is invalid or expired."
        );
    }

    const accessToken =
        result["access-token"] ||
        (
            typeof result.message === "string" &&
            result.message.startsWith("ey")
                ? result.message
                : null
        );

    if (
        typeof accessToken !== "string" ||
        !accessToken.trim()
    ) {
        throw new WebError(
            503,
            "OTP_SERVICE_UNAVAILABLE",
            "Unable to complete OTP verification."
        );
    }

    // Internal server-side use only.
    // Must be verified against the expected mobile.
    return { accessToken };
}

async function resendOtp(requestId) {
    validateRequestId(requestId);

    const result = await requestMsg91("retryOtp", {
        reqId: requestId,
        retryChannel: 11,
    });

    if (result.type !== "success") {
        throw new WebError(
            503,
            "OTP_RESEND_FAILED",
            "Unable to resend OTP. Please try again."
        );
    }

    return { resent: true };
}

module.exports = {
    sendOtp,
    verifyOtp,
    resendOtp,
};