-- Referral-program foundation. Rewards are deliberately not auto-credited by
-- this migration; that requires an explicitly approved business policy.
CREATE TABLE IF NOT EXISTS user_referral_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    referral_code TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_referral_profiles_code_format CHECK (referral_code ~ '^[A-Z0-9]{8,16}$')
);

CREATE TABLE IF NOT EXISTS user_referrals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    referrer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    referred_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    referral_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'QUALIFIED', 'REWARDED', 'REJECTED')),
    reward_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (reward_amount_paise >= 0),
    qualified_at TIMESTAMPTZ,
    rewarded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT user_referrals_no_self_referral CHECK (referrer_user_id <> referred_user_id),
    CONSTRAINT user_referrals_referred_user_unique UNIQUE (referred_user_id)
);

CREATE INDEX IF NOT EXISTS user_referrals_referrer_created_idx
    ON user_referrals (referrer_user_id, created_at DESC);
