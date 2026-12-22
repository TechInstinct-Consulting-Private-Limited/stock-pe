const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function fixture(o = {}) {
    const calls = [];

    const entries = o.entries ?? [
        {
            id: 'e1',
            user_id: 'u1',
            status: 'ACTIVE',
            entry_atomic: '5000000'
        }
    ];

    const contest = {
        id: 'c1',
        public_id: 'test-contest',
        status: o.status ?? 'OPEN',
        lifecycle_mode: o.mode ?? 'SCHEDULED',
        player_count: entries.length,
        prize_pool_atomic: '100000000',
        instrument_id: 'instrument-1',
        contest_type: 'ONE_HOUR',
        settlement_policy: 'YAHOO_TARGET_MINUTE_V1',
        closes_at: new Date('2026-12-18T04:30:00Z'),

        winner_policy: 'LEGACY_CLOSEST_V1',
        minimum_participants: null,
        max_prediction_error_bps: null,
        max_paid_winners: null,

        ...o.contest
    };

    const client = {
        release() {
            calls.push(['release']);
        },

        async query(sql, args) {
            calls.push([sql, args]);

            if (
                sql.includes('FROM practice.contests') &&
                sql.includes('player_count < minimum_participants') &&
                sql.includes('FOR UPDATE')
            ) {
                const insufficient =
                    contest.status === 'OPEN' &&
                    contest.lifecycle_mode === 'SCHEDULED' &&
                    contest.winner_policy === 'ACCURACY_HYBRID_V2' &&
                    contest.player_count < contest.minimum_participants;

                return {
                    rowCount: insufficient ? 1 : 0,
                    rows: insufficient ? [contest] : []
                };
            }

            if (
                sql.includes('FOR UPDATE') &&
                sql.includes('FROM practice.contests')
            ) {
                return {
                    rowCount: o.missing ? 0 : 1,
                    rows: o.missing ? [] : [contest]
                };
            }

            if (sql.includes('FROM practice.contest_entries')) {
                return {
                    rows: entries,
                    rowCount: entries.length
                };
            }

            if (sql.includes('FROM market_settlement_observations')) {
                return {
                    rowCount: o.noSnapshot ? 0 : 1,
                    rows: o.noSnapshot
                        ? []
                        : [
                            {
                                value: '25000.0000',
                                observed_at: new Date(contest.closes_at),
                                source_timestamp: new Date(contest.closes_at),
                                provider_key: 'yahoo-chart'
                            }
                        ]
                };
            }

            if (
                sql.includes('UPDATE practice.contests') &&
                sql.includes('lifecycle_mode')
            ) {
                return {
                    rows: [
                        {
                            id: 'c1',
                            public_id: 'test-contest'
                        }
                    ],
                    rowCount: 1
                };
            }

            if (
                sql.includes('INSERT INTO practice.contest_lifecycle_events') &&
                o.eventFail
            ) {
                throw new Error('event failure');
            }

            return {
                rows: [],
                rowCount: 1
            };
        }
    };

    const pool = {
        connect: async () => client,

        query: async (sql, args) => {
            calls.push([sql, args]);

            return {
                rowCount: 1,
                rows: [
                    {
                        public_id: 'test-contest'
                    }
                ]
            };
        }
    };

    const original = Module._load;

    const admin = require.resolve(
        '../src/services/admin-contest.service'
    );

    const scheduler = require.resolve(
        '../src/services/contest-lifecycle.service'
    );

    delete require.cache[admin];
    delete require.cache[scheduler];

    Module._load = function (id, ...args) {
        if (id === '../config/database') {
            return pool;
        }

        if (id === './profile-notification.service') {
            return {
                createNotification: async (c, n) => {
                    calls.push(['notice', n]);
                },

                notifyContestCreated: async () => {},

                notifyContestLifecycle: async (...a) => {
                    calls.push(['lifecycle', a]);
                }
            };
        }

        if (id === './practice/wallet.service') {
            return {
                formatAtomicUsdt: v => String(v),

                refundPracticeEntry: async (c, a) => {
                    calls.push(['refund', a]);

                    if (o.refundFail) {
                        throw new Error('refund failure');
                    }

                    return {
                        refundPerformed: !o.replay
                    };
                },

                settlePracticeEntry: async () => ({
                    settlementPerformed: true
                })
            };
        }

        if (id === './prize-distribution.service') {
            return {
                normalizePracticeSettlementValue: v => v,
                calculatePracticeRankRewards: () => []
            };
        }

        if (id === './market-snapshot.service') {
            return {
                syncDashboardMarketPrices: async () => {
                    calls.push(['sync']);
                }
            };
        }

        if (id === './market-settlement.service') {
            return {
                collectPendingYahooObservations: async () => {
                    throw new Error(
                        'Market collection is not allowed in lifecycle tests'
                    );
                }
            };
        }

        if (id === './admin-notification.service') {
            return {
                sendDueCampaigns: async () => {}
            };
        }

        if (
            [
                '../utils/usdt-amount',
                './demo-usdt.service',
                './contest-bulk-schedule.service'
            ].includes(id)
        ) {
            return {};
        }

        return original.call(this, id, ...args);
    };

    let a;
    let s;

    try {
        a = require(admin);
        s = require(scheduler);
    } finally {
        Module._load = original;
    }

    return {
        calls,
        a,
        s,

        cancel: (reason = 'test reason') =>
            a.changeContestStatus({
                adminUserId: 'admin',
                publicId: 'test-contest',
                status: 'CANCELLED',
                reason,
                practice: true
            })
    };
}

/*
|--------------------------------------------------------------------------
| Contest Cancellation Tests
|--------------------------------------------------------------------------
*/

for (const mode of ['MANUAL', 'SCHEDULED']) {
    for (const status of ['DRAFT', 'SOON', 'OPEN', 'LIVE', 'CLOSED']) {
        test(`${mode} ${status} cancellation`, async () => {
            const f = fixture({
                mode,
                status,
                entries: ['DRAFT', 'SOON'].includes(status)
                    ? []
                    : undefined
            });

            assert.equal(
                (await f.cancel()).status,
                'CANCELLED'
            );

            assert.equal(
                f.calls.filter(x => x[0] === 'refund').length,
                ['DRAFT', 'SOON'].includes(status) ? 0 : 1
            );

            assert.ok(
                f.calls.some(x => x[0] === 'COMMIT')
            );
        });
    }
}

/*
|--------------------------------------------------------------------------
| Invalid Cancellation Tests
|--------------------------------------------------------------------------
*/

for (const status of ['SETTLED', 'CANCELLED']) {
    test(`reject ${status} cancellation`, async () => {
        const f = fixture({ status });

        await assert.rejects(f.cancel());

        assert.ok(
            !f.calls.some(x => x[0] === 'refund')
        );
    });
}

test('reason required', async () => {
    const f = fixture();

    await assert.rejects(f.cancel(' '));

    assert.equal(f.calls.length, 0);
});

/*
|--------------------------------------------------------------------------
| Transaction Rollback Tests
|--------------------------------------------------------------------------
*/

for (const o of [
    { refundFail: true },
    { replay: true },
    { eventFail: true },
    { contest: { player_count: 2 } }
]) {
    test(`rollback ${JSON.stringify(o)}`, async () => {
        const f = fixture(o);

        await assert.rejects(f.cancel());

        assert.ok(
            f.calls.some(x => x[0] === 'ROLLBACK')
        );

        assert.ok(
            !f.calls.some(x => x[0] === 'COMMIT')
        );
    });
}

/*
|--------------------------------------------------------------------------
| Scheduled Contest Lifecycle Tests
|--------------------------------------------------------------------------
*/

test('scheduler ordered transitions and notifications', async () => {
    const f = fixture({
        status: 'CLOSED',
        entries: [],
        noSnapshot: true
    });

    const old = process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED;

    process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED = 'false';

    try {
        const r = await f.s.runScheduledContestLifecycle({
            practice: true
        });

        assert.deepEqual(
            r.transitions.map(x => x.status),
            ['OPEN', 'LIVE', 'CLOSED']
        );

        assert.equal(r.settlements.length, 0);

        assert.equal(
            f.calls.filter(x => x[0] === 'lifecycle').length,
            3
        );

    } finally {
        if (old === undefined) {
            delete process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED;
        } else {
            process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED = old;
        }
    }
});

/*
|--------------------------------------------------------------------------
| Exact Yahoo Automatic Settlement Test
|--------------------------------------------------------------------------
*/

test('automatic settlement empty contest with exact Yahoo observation', async () => {
    const f = fixture({
        status: 'CLOSED',
        entries: []
    });

    const r = await f.a.autoSettleScheduledContests({
        practice: true
    });

    assert.equal(r.settlements.length, 1);

    assert.equal(
        r.settlements[0].closingValue,
        '25000.0000'
    );

    assert.equal(
        r.settlements[0].status,
        'SETTLED'
    );

    const observationQuery = f.calls.find(
        x =>
            x[0].includes('FROM market_settlement_observations') &&
            x[0].includes('GROUP BY') &&
            x[0].includes('$2::timestamptz')
    );

    assert.ok(
        observationQuery,
        'Expected exact market settlement observation query'
    );

    assert.match(
        observationQuery[0],
        /exchange_at\s*=\s*\$2::timestamptz/
    );

    assert.match(
        observationQuery[0],
        /yahoo-chart/
    );

    assert.ok(
        !f.calls.some(
            x => x[0].includes('FROM market_price_snapshots')
        )
    );

assert.ok(
    f.calls.some(
        x =>
            x[0].includes('INSERT INTO practice.contest_lifecycle_events') &&
            /'CLOSED'\s*,\s*'SETTLED'\s*,\s*'SCHEDULER'/.test(x[0])
    ),
    'Expected automatic settlement lifecycle event'
);

    assert.ok(
        f.calls.some(x => x[0] === 'COMMIT')
    );
});


test('scheduler cancels insufficient hybrid contest with explicit SQL parameter types', async () => {
    const f = fixture({
        status: 'OPEN',
        contest: {
            winner_policy: 'ACCURACY_HYBRID_V2',
            minimum_participants: 2,
            max_prediction_error_bps: 10,
            max_paid_winners: 3
        }
    });

    const old = process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED;

    process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED = 'false';

    try {
        await f.s.runScheduledContestLifecycle({
            practice: true
        });

        const cancellationQuery = f.calls.find(
            x =>
                x[0].includes('UPDATE practice.contests') &&
                x[0].includes("status = 'CANCELLED'") &&
                x[0].includes('settlement_outcome')
        );

        assert.ok(
            cancellationQuery,
            'Expected insufficient participant cancellation query'
        );

        assert.match(
            cancellationQuery[0],
            /cancelled_reason\s*=\s*\$2::text/
        );

        assert.match(
            cancellationQuery[0],
            /settlement_outcome\s*=\s*\(\$2::text\)::varchar/
        );

        assert.deepEqual(
            cancellationQuery[1],
            ['c1', 'INSUFFICIENT_PARTICIPANTS']
        );

        assert.equal(
            f.calls.filter(x => x[0] === 'refund').length,
            1
        );

        assert.ok(
            f.calls.some(
                x =>
                    x[0].includes(
                        'INSERT INTO practice.contest_lifecycle_events'
                    ) &&
                    /'OPEN'\s*,\s*'CANCELLED'/.test(x[0])
            )
        );

        assert.ok(
            f.calls.some(x => x[0] === 'COMMIT')
        );

        assert.ok(
            !f.calls.some(x => x[0] === 'ROLLBACK')
        );

    } finally {
        if (old === undefined) {
            delete process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED;
        } else {
            process.env.PRACTICE_AUTO_SETTLEMENT_ENABLED = old;
        }
    }
});