-- Dedicated Practice domain. All monetary values are Demo USDT atomic units
-- (1 Demo USDT = 1,000,000 atomic units). This migration is additive only;
-- legacy demo tables and their data remain untouched until a later cutover.

CREATE SCHEMA IF NOT EXISTS practice;

CREATE TABLE practice.wallets (
    user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
    available_atomic BIGINT NOT NULL DEFAULT 0 CHECK (available_atomic >= 0),
    reserved_atomic BIGINT NOT NULL DEFAULT 0 CHECK (reserved_atomic >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE practice.contests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    public_id TEXT NOT NULL UNIQUE,
    instrument_id UUID NOT NULL REFERENCES public.market_instruments(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    question TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN (
        'DRAFT', 'SOON', 'OPEN', 'LIVE', 'CLOSED', 'SETTLED', 'CANCELLED'
    )),
    entry_atomic BIGINT NOT NULL CHECK (entry_atomic > 0),
    prize_pool_atomic BIGINT NOT NULL CHECK (prize_pool_atomic > 0),
    player_capacity INTEGER NOT NULL CHECK (player_capacity > 0),
    player_count INTEGER NOT NULL DEFAULT 0
        CHECK (player_count >= 0 AND player_count <= player_capacity),
    opens_at TIMESTAMPTZ NOT NULL,
    live_at TIMESTAMPTZ,
    closes_at TIMESTAMPTZ NOT NULL CHECK (closes_at > opens_at),
    settlement_source TEXT NOT NULL,
    settlement_value NUMERIC(20, 4),
    settlement_notes TEXT,
    settled_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancelled_reason TEXT,
    display_order INTEGER NOT NULL DEFAULT 0,
    lifecycle_mode TEXT NOT NULL DEFAULT 'MANUAL'
        CHECK (lifecycle_mode IN ('MANUAL', 'SCHEDULED')),
    contest_type TEXT NOT NULL DEFAULT 'CUSTOM'
        CHECK (contest_type IN (
            'CUSTOM', 'DAY_OPEN', 'ONE_HOUR', 'MIDDAY', 'CLOSING', 'NEXT_DAY_CLOSE'
        )),
    prize_distribution JSONB NOT NULL DEFAULT '[
      {"label":"1st Place","startRank":1,"endRank":1,"percent":40},
      {"label":"2nd Place","startRank":2,"endRank":2,"percent":20},
      {"label":"3rd Place","startRank":3,"endRank":3,"percent":15},
      {"label":"Rank 4-5","startRank":4,"endRank":5,"percent":10},
      {"label":"Rank 6-10","startRank":6,"endRank":10,"percent":8},
      {"label":"Rank 11-50","startRank":11,"endRank":50,"percent":5},
      {"label":"Rank 51+","startRank":51,"endRank":100,"percent":2}
    ]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT practice_contests_scheduled_timing_check CHECK (
        lifecycle_mode = 'MANUAL'
        OR (live_at IS NOT NULL AND opens_at < live_at AND live_at < closes_at)
    ),
    CONSTRAINT practice_contests_prize_distribution_array_check CHECK (
        jsonb_typeof(prize_distribution) = 'array'
    )
);

CREATE INDEX practice_contests_status_display_order_closes_at_idx
    ON practice.contests (status, display_order, closes_at);

CREATE INDEX practice_contests_type_status_opens_at_idx
    ON practice.contests (contest_type, status, opens_at);

CREATE INDEX practice_contests_scheduled_lifecycle_idx
    ON practice.contests (status, opens_at, live_at, closes_at)
    WHERE lifecycle_mode = 'SCHEDULED';

CREATE TABLE practice.contest_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contest_id UUID NOT NULL REFERENCES practice.contests(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'WON', 'LOST', 'CANCELLED')),
    prediction_value NUMERIC(20, 4) NOT NULL
        CHECK (
            prediction_value > 0
            AND prediction_value NOT IN (
                'NaN'::NUMERIC, 'Infinity'::NUMERIC, '-Infinity'::NUMERIC
            )
        ),
    entry_atomic BIGINT NOT NULL CHECK (entry_atomic > 0),
    reward_atomic BIGINT NOT NULL DEFAULT 0 CHECK (reward_atomic >= 0),
    settlement_rank INTEGER CHECK (settlement_rank IS NULL OR settlement_rank > 0),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    settled_at TIMESTAMPTZ,
    UNIQUE (contest_id, user_id),
    UNIQUE (id, contest_id, user_id),
    CONSTRAINT practice_contest_entries_outcome_check CHECK (
        (status = 'ACTIVE' AND reward_atomic = 0 AND settled_at IS NULL)
        OR (status = 'WON' AND reward_atomic > 0 AND settled_at IS NOT NULL)
        OR (status = 'LOST' AND reward_atomic = 0 AND settled_at IS NOT NULL)
        OR (status = 'CANCELLED' AND reward_atomic = 0 AND settled_at IS NOT NULL)
    )
);

CREATE INDEX practice_contest_entries_user_status_joined_at_idx
    ON practice.contest_entries (user_id, status, joined_at DESC);

CREATE INDEX practice_contest_entries_contest_prediction_idx
    ON practice.contest_entries (contest_id, status, prediction_value);

CREATE INDEX practice_contest_entries_user_settlement_rank_idx
    ON practice.contest_entries (user_id, settlement_rank)
    WHERE settlement_rank IS NOT NULL;

CREATE TABLE practice.wallet_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES practice.wallets(user_id) ON DELETE RESTRICT,
    contest_id UUID,
    entry_id UUID,
    transaction_type TEXT NOT NULL CHECK (transaction_type IN (
        'WELCOME', 'ENTRY_RESERVED', 'ENTRY_SETTLED', 'REWARD_CREDITED', 'ENTRY_REFUNDED'
    )),
    amount_atomic BIGINT NOT NULL CHECK (amount_atomic > 0),
    available_delta_atomic BIGINT NOT NULL,
    reserved_delta_atomic BIGINT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE CHECK (BTRIM(idempotency_key) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT practice_wallet_transactions_entry_owner_fk
        FOREIGN KEY (entry_id, contest_id, user_id)
        REFERENCES practice.contest_entries (id, contest_id, user_id)
        ON DELETE RESTRICT,
    CONSTRAINT practice_wallet_transactions_reference_check CHECK (
        (transaction_type = 'WELCOME' AND contest_id IS NULL AND entry_id IS NULL)
        OR (transaction_type <> 'WELCOME' AND contest_id IS NOT NULL AND entry_id IS NOT NULL)
    ),
    CONSTRAINT practice_wallet_transactions_delta_check CHECK (
        (transaction_type = 'WELCOME'
            AND available_delta_atomic = amount_atomic AND reserved_delta_atomic = 0)
        OR (transaction_type = 'ENTRY_RESERVED'
            AND available_delta_atomic = -amount_atomic AND reserved_delta_atomic = amount_atomic)
        OR (transaction_type = 'ENTRY_SETTLED'
            AND available_delta_atomic = 0 AND reserved_delta_atomic = -amount_atomic)
        OR (transaction_type = 'REWARD_CREDITED'
            AND available_delta_atomic = amount_atomic AND reserved_delta_atomic = 0)
        OR (transaction_type = 'ENTRY_REFUNDED'
            AND available_delta_atomic = amount_atomic AND reserved_delta_atomic = -amount_atomic)
    )
);

CREATE UNIQUE INDEX practice_wallet_transactions_welcome_user_unique
    ON practice.wallet_transactions (user_id)
    WHERE transaction_type = 'WELCOME';

CREATE UNIQUE INDEX practice_wallet_transactions_entry_type_unique
    ON practice.wallet_transactions (entry_id, transaction_type)
    WHERE entry_id IS NOT NULL;

CREATE UNIQUE INDEX practice_wallet_transactions_entry_finalization_unique
    ON practice.wallet_transactions (entry_id)
    WHERE transaction_type IN ('ENTRY_SETTLED', 'ENTRY_REFUNDED');

CREATE INDEX practice_wallet_transactions_user_created_at_idx
    ON practice.wallet_transactions (user_id, created_at DESC);

CREATE TABLE practice.contest_lifecycle_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contest_id UUID NOT NULL REFERENCES practice.contests(id) ON DELETE RESTRICT,
    previous_status TEXT NOT NULL CHECK (previous_status IN (
        'DRAFT', 'SOON', 'OPEN', 'LIVE', 'CLOSED', 'SETTLED', 'CANCELLED'
    )),
    next_status TEXT NOT NULL CHECK (next_status IN (
        'DRAFT', 'SOON', 'OPEN', 'LIVE', 'CLOSED', 'SETTLED', 'CANCELLED'
    )),
    trigger_source TEXT NOT NULL CHECK (trigger_source IN ('SCHEDULER', 'ADMIN')),
    actor_user_id UUID REFERENCES public.users(id) ON DELETE RESTRICT,
    reason TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT practice_contest_lifecycle_events_transition_check CHECK (
        previous_status <> next_status
    ),
    CONSTRAINT practice_contest_lifecycle_events_actor_check CHECK (
        (trigger_source = 'SCHEDULER' AND actor_user_id IS NULL)
        OR (trigger_source = 'ADMIN' AND actor_user_id IS NOT NULL)
    )
);

CREATE INDEX practice_contest_lifecycle_events_contest_occurred_at_idx
    ON practice.contest_lifecycle_events (contest_id, occurred_at DESC);
