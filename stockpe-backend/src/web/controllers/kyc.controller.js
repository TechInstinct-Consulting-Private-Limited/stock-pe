
"use strict";

const {
    getAadhaarKycStatus,
    initiateDigiLockerKyc,
    refreshDigiLockerKyc,
    refreshDigiLockerKycBySession,
} = require("../../services/aadhaar-kyc.service");

const {
    sendSuccess,
} = require("../utils/api-response");

const WebError = require("../utils/web-error");

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function handleKycError(error, next) {
    if (error.isOperational === true) {
        switch (error.statusCode) {
            case 400:
                return next(new WebError(
                    400,
                    "KYC_REQUEST_FAILED",
                    "DigiLocker verification could not be processed. Please try again."
                ));

            case 404:
                return next(new WebError(
                    404,
                    "KYC_NOT_FOUND",
                    "DigiLocker verification was not found."
                ));

            case 409:
                return next(new WebError(
                    409,
                    "KYC_CONFLICT",
                    "KYC is already verified or this verification is unavailable."
                ));

            case 503:
                return next(new WebError(
                    503,
                    "SERVICE_UNAVAILABLE",
                    "DigiLocker is currently unavailable."
                ));
        }
    }

    return next(error);
}

function validateId(value) {
    if (
        typeof value !== "string" ||
        !UUID_PATTERN.test(value)
    ) {
        throw new WebError(
            400,
            "VALIDATION_ERROR",
            "Invalid DigiLocker verification identifier."
        );
    }

    return value;
}

function verificationResponse(result) {
    return {
        verificationId: result.verificationId,
        status: result.status,
        completed: result.status === "verified",
    };
}

// Get existing Aadhaar KYC status.
async function getStatus(req, res, next) {
    try {
        const result = await getAadhaarKycStatus({
            userId: req.webAuth.userId,
        });

        return sendSuccess(res, {
            verificationId: result.verificationId || null,
            status: result.status,
            completed: result.status === "verified",
            verifiedAt: result.verifiedAt || null,
            canSkip: true,
        });
    } catch (error) {
        return handleKycError(error, next);
    }
}

// Initiate DigiLocker verification for Web.

async function initiateDigiLocker(req, res, next) {
    try {
        const allowedHosts = String(
            process.env.DIGILOCKER_WEB_ALLOWED_HOSTS || ""
        )
            .split(",")
            .map((host) => host.trim().toLowerCase())
            .filter(Boolean);

        if (allowedHosts.length === 0) {
            throw new WebError(
                503,
                "SERVICE_UNAVAILABLE",
                "DigiLocker is currently unavailable."
            );
        }

        const result = await initiateDigiLockerKyc({
            userId: req.webAuth.userId,
            platform: "web",
        });

        let authorizationUrl;

        try {
            authorizationUrl = new URL(
                result.authorizationUrl
            );
        } catch {
            throw new WebError(
                503,
                "SERVICE_UNAVAILABLE",
                "DigiLocker is currently unavailable."
            );
        }

        if (
            authorizationUrl.protocol !== "https:" ||
            authorizationUrl.username ||
            authorizationUrl.password ||
            authorizationUrl.port ||
            !allowedHosts.includes(
                authorizationUrl.hostname.toLowerCase()
            )
        ) {
            throw new WebError(
                503,
                "SERVICE_UNAVAILABLE",
                "DigiLocker is currently unavailable."
            );
        }

        return sendSuccess(
            res,
            {
                verificationId: result.verificationId,
                status: result.status,
                authorizationUrl: authorizationUrl.href,
                expiresInSeconds: result.expiresInSeconds,
            },
            201
        );
    } catch (error) {
        return handleKycError(error, next);
    }
}


// Refresh verification using internal verification ID.
async function refreshDigiLocker(req, res, next) {
    try {
        const verificationId = validateId(
            req.params.verificationId
        );

        const result = await refreshDigiLockerKyc({
            userId: req.webAuth.userId,
            verificationId,
        });

        return sendSuccess(
            res,
            verificationResponse(result)
        );
    } catch (error) {
        return handleKycError(error, next);
    }
}

// Refresh verification after DigiLocker browser callback.
async function refreshDigiLockerBySession(req, res, next) {
    try {
        const sessionId = validateId(
            req.params.sessionId
        );

        const result = await refreshDigiLockerKycBySession({
            userId: req.webAuth.userId,
            sessionId,
        });

        return sendSuccess(
            res,
            verificationResponse(result)
        );
    } catch (error) {
        return handleKycError(error, next);
    }
}

module.exports = {
    getStatus,
    initiateDigiLocker,
    refreshDigiLocker,
    refreshDigiLockerBySession,
};
