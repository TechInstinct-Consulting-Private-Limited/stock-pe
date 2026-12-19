ALTER TABLE market_settlement_observations
DROP CONSTRAINT market_settlement_observations_observation_type_check;

ALTER TABLE market_settlement_observations
ADD CONSTRAINT market_settlement_observations_observation_type_check
CHECK (
    observation_type IN (
        'EXCHANGE_TICK',
        'OFFICIAL_OPEN',
        'OFFICIAL_CLOSE',
        'DAILY_OPEN',
        'DAILY_CLOSE',
        'MINUTE_OPEN'
    )
);

ALTER TABLE market_settlement_observations
ADD COLUMN source_timestamp TIMESTAMPTZ,
ADD COLUMN source_interval VARCHAR(10),
ADD COLUMN source_price_field VARCHAR(10);

ALTER TABLE practice.contests
ADD COLUMN settlement_policy VARCHAR(40);

ALTER TABLE practice.contests
ADD CONSTRAINT practice_contest_settlement_policy_check
CHECK (
    settlement_policy IN (
        'EXACT_EXCHANGE_TICK_V1',
        'YAHOO_TARGET_MINUTE_V1'
    )
);