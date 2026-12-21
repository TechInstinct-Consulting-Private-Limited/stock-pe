ALTER TABLE practice.contests
    ADD COLUMN winner_policy VARCHAR(40)
        NOT NULL DEFAULT 'LEGACY_CLOSEST_V1',

    ADD COLUMN minimum_participants INTEGER,

    ADD COLUMN max_prediction_error_bps INTEGER,

    ADD COLUMN max_paid_winners INTEGER,

    ADD COLUMN eligible_player_count INTEGER,

    ADD COLUMN paid_winner_count INTEGER,

    ADD COLUMN distributed_prize_atomic BIGINT,

    ADD COLUMN unallocated_prize_atomic BIGINT,

    ADD COLUMN settlement_outcome VARCHAR(40);


ALTER TABLE practice.contests
    ADD CONSTRAINT practice_winner_policy_check
    CHECK (
        winner_policy IN (
            'LEGACY_CLOSEST_V1',
            'ACCURACY_HYBRID_V2'
        )
    ),

    ADD CONSTRAINT practice_winner_configuration_check
    CHECK (
        (
            winner_policy = 'LEGACY_CLOSEST_V1'
            AND minimum_participants IS NULL
            AND max_prediction_error_bps IS NULL
            AND max_paid_winners IS NULL
        )
        OR
        (
            winner_policy = 'ACCURACY_HYBRID_V2'

            AND minimum_participants IS NOT NULL
            AND minimum_participants >= 2
            AND minimum_participants <= player_capacity

            AND max_prediction_error_bps IS NOT NULL
            AND max_prediction_error_bps BETWEEN 1 AND 10000

            AND max_paid_winners IS NOT NULL
            AND max_paid_winners BETWEEN 1 AND player_capacity
        )
    ),

    ADD CONSTRAINT practice_settlement_outcome_check
    CHECK (
        settlement_outcome IS NULL
        OR settlement_outcome IN (
            'WINNERS_FOUND',
            'NO_ELIGIBLE_WINNERS',
            'INSUFFICIENT_PARTICIPANTS'
        )
    ),

    ADD CONSTRAINT practice_winner_counts_check
    CHECK (
        (
            eligible_player_count IS NULL
            AND paid_winner_count IS NULL
        )
        OR
        (
            eligible_player_count IS NOT NULL
            AND paid_winner_count IS NOT NULL
            AND eligible_player_count BETWEEN 0 AND player_count
            AND paid_winner_count BETWEEN 0 AND eligible_player_count
        )
    ),

    ADD CONSTRAINT practice_prize_accounting_check
    CHECK (
        (
            distributed_prize_atomic IS NULL
            AND unallocated_prize_atomic IS NULL
        )
        OR
        (
            distributed_prize_atomic IS NOT NULL
            AND unallocated_prize_atomic IS NOT NULL
            AND distributed_prize_atomic BETWEEN 0 AND prize_pool_atomic
            AND unallocated_prize_atomic =
                prize_pool_atomic - distributed_prize_atomic
        )
    );


ALTER TABLE practice.contest_entries
    ADD COLUMN prediction_error NUMERIC(20,4),

    ADD COLUMN winner_eligible BOOLEAN;


ALTER TABLE practice.contest_entries
    ADD CONSTRAINT practice_prediction_error_check
    CHECK (
        prediction_error IS NULL
        OR (
            prediction_error >= 0
            AND prediction_error NOT IN (
                'NaN'::numeric,
                'Infinity'::numeric,
                '-Infinity'::numeric
            )
        )
    );