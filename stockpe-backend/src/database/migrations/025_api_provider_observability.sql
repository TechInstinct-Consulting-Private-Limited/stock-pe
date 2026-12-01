CREATE TABLE IF NOT EXISTS api_provider_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source TEXT NOT NULL CHECK (source IN ('API', 'PROVIDER')),
    provider TEXT NOT NULL,
    operation TEXT NOT NULL,
    method TEXT,
    status_code INTEGER,
    outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE', 'TIMEOUT', 'SKIPPED')),
    duration_ms INTEGER,
    correlation_id UUID,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    client_fingerprint TEXT,
    error_code TEXT,
    error_message TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS api_provider_logs_recent_idx
    ON api_provider_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS api_provider_logs_provider_recent_idx
    ON api_provider_logs (provider, created_at DESC);
CREATE INDEX IF NOT EXISTS api_provider_logs_source_outcome_recent_idx
    ON api_provider_logs (source, outcome, created_at DESC);
