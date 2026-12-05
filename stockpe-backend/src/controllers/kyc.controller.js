
const {
    getAadhaarKycStatus,
    initiateDigiLockerKyc,
    refreshDigiLockerKyc,
    refreshDigiLockerKycBySession,
} = require("../services/aadhaar-kyc.service");

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validationError(res, message) {
    return res.status(400).json({
        success: false,
        message,
    });
}

async function initiateDigiLocker(req, res, next) {
    try {
        const result = await initiateDigiLockerKyc({
            userId: req.auth.sub,
        });

        return res.status(201).json({
            success: true,
            message: "DigiLocker verification started",
            ...result,
        });
    } catch (error) {
        return next(error);
    }
}

async function refreshDigiLocker(req, res, next) {
    try {
        const verificationId = String(
            req.params.verificationId || ""
        );

        if (!UUID_PATTERN.test(verificationId)) {
            return validationError(
                res,
                "Invalid DigiLocker verification request"
            );
        }

        const result = await refreshDigiLockerKyc({
            userId: req.auth.sub,
            verificationId,
        });

        return res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        return next(error);
    }
}

async function refreshDigiLockerBySession(req, res, next) {
    try {
        const sessionId = String(req.params.sessionId || "");

        if (!UUID_PATTERN.test(sessionId)) {
            return validationError(
                res,
                "Invalid DigiLocker session"
            );
        }

        const result = await refreshDigiLockerKycBySession({
            userId: req.auth.sub,
            sessionId,
        });

        return res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        return next(error);
    }
}

async function getStatus(req, res, next) {
    try {
        const result = await getAadhaarKycStatus({
            userId: req.auth.sub,
        });

        return res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    getStatus,
    initiateDigiLocker,
    refreshDigiLocker,
    refreshDigiLockerBySession,
};
