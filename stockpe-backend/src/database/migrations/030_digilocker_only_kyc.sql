
-- Migration: 030_digilocker_only_kyc
-- Restrict Aadhaar KYC to DigiLocker only.
-- Preserve existing DigiLocker records and user accounts.

-- Prevent concurrent KYC writes during cleanup.
LOCK TABLE aadhaar_kyc_verifications
IN ACCESS EXCLUSIVE MODE;

-- Remove legacy non-DigiLocker KYC records.
DELETE FROM aadhaar_kyc_verifications
WHERE provider <> 'sandbox_digilocker';

-- Prevent unsupported KYC providers.
ALTER TABLE aadhaar_kyc_verifications
    ADD CONSTRAINT aadhaar_kyc_verifications_provider_check
    CHECK (provider = 'sandbox_digilocker');

-- Remove the previous status constraint.
ALTER TABLE aadhaar_kyc_verifications
    DROP CONSTRAINT aadhaar_kyc_verifications_status_check;

-- Allow only DigiLocker-compatible statuses.
ALTER TABLE aadhaar_kyc_verifications
    ADD CONSTRAINT aadhaar_kyc_verifications_status_check
    CHECK (
        status IN (
            'consent_pending',
            'verified',
            'failed',
            'expired'
        )
    );
