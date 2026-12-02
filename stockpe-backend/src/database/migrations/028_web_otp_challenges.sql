CREATE TABLE web_otp_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    mobile VARCHAR(10) NOT NULL
        CHECK (mobile ~ '^[6-9][0-9]{9}$'),

    device_id VARCHAR(160) NOT NULL,

    provider_request_id TEXT,

    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (
            status IN (
                'PENDING',
                'SENT',
                'VERIFYING',
                'VERIFIED',
                'CONSUMED',
                'EXPIRED',
                'FAILED',
                'CANCELLED'
            )
        ),

    attempts SMALLINT NOT NULL DEFAULT 0
        CHECK (attempts BETWEEN 0 AND 5),

    resend_count SMALLINT NOT NULL DEFAULT 0
        CHECK (resend_count BETWEEN 0 AND 3),

    expires_at TIMESTAMPTZ NOT NULL,

    last_sent_at TIMESTAMPTZ,

    verification_started_at TIMESTAMPTZ,

    verified_at TIMESTAMPTZ,

    consumed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX web_otp_challenges_mobile_created_idx
    ON web_otp_challenges (mobile, created_at DESC);

CREATE INDEX web_otp_challenges_device_created_idx
    ON web_otp_challenges (device_id, created_at DESC);

CREATE INDEX web_otp_challenges_expiry_idx
    ON web_otp_challenges (expires_at);

CREATE UNIQUE INDEX web_otp_challenges_active_unique
    ON web_otp_challenges (mobile, device_id)
    WHERE status IN (
        'PENDING',
        'SENT',
        'VERIFYING',
        'VERIFIED'
    );