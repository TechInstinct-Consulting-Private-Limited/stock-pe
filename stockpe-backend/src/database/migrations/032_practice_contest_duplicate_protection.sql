-- Prevent identical non-cancelled Practice contest configurations.
-- Different instruments, contest types, target times, entry fees,
-- prize pools and player capacities remain supported.
-- Cancelled contests may be recreated with a new public ID.

CREATE UNIQUE INDEX uq_practice_contest_configuration
ON practice.contests (
    instrument_id,
    contest_type,
    closes_at,
    entry_atomic,
    prize_pool_atomic,
    player_capacity
)
WHERE status <> 'CANCELLED';