ALTER TABLE web_otp_challenges
ADD COLUMN provider_token_hash VARCHAR(64);

ALTER TABLE web_otp_challenges
ADD CONSTRAINT web_otp_provider_token_hash_format
CHECK (
    provider_token_hash IS NULL
    OR provider_token_hash ~ '^[a-f0-9]{64}$'
);

CREATE UNIQUE INDEX web_otp_provider_token_hash_unique
ON web_otp_challenges (provider_token_hash)
WHERE provider_token_hash IS NOT NULL;