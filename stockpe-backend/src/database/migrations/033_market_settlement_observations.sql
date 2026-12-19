CREATE TABLE market_settlement_observations (
    id BIGSERIAL PRIMARY KEY,

    instrument_id UUID NOT NULL
        REFERENCES market_instruments(id),

    provider_key VARCHAR(50) NOT NULL,

    observation_type VARCHAR(30) NOT NULL
        CHECK (observation_type IN (
            'EXCHANGE_TICK',
            'OFFICIAL_OPEN',
            'OFFICIAL_CLOSE'
        )),

    market_value NUMERIC(20, 4) NOT NULL
        CHECK (
            market_value > 0
            AND market_value < 'Infinity'::numeric
        ),

    exchange_at TIMESTAMPTZ NOT NULL,

    received_at TIMESTAMPTZ NOT NULL
        DEFAULT NOW(),

    CONSTRAINT uq_market_settlement_observation
        UNIQUE (
            instrument_id,
            provider_key,
            observation_type,
            exchange_at,
            market_value
        )
);

CREATE INDEX idx_market_settlement_lookup
ON market_settlement_observations (
    instrument_id,
    exchange_at,
    observation_type
);