ALTER TABLE practice.contests
    ADD CONSTRAINT practice_minimum_paid_winner_ranks_check
    CHECK (
        winner_policy <> 'ACCURACY_HYBRID_V2'
        OR (
            max_paid_winners IS NOT NULL
            AND max_paid_winners >= 2
        )
    );