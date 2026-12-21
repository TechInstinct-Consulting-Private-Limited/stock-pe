const test = require('node:test');
const assert = require('node:assert/strict');

const {
    calculatePracticeHybridRewards
} = require('../src/services/prize-distribution.service');

const POOL = 1000000000n;

const DISTRIBUTION = [
    { label: 'Rank 1', startRank: 1, endRank: 1, percent: 40 },
    { label: 'Rank 2', startRank: 2, endRank: 2, percent: 25 },
    { label: 'Rank 3', startRank: 3, endRank: 3, percent: 15 },
    { label: 'Rank 4', startRank: 4, endRank: 4, percent: 10 },
    { label: 'Rank 5', startRank: 5, endRank: 5, percent: 10 }
];

const CONFIG = {
    minimumParticipants: 2,
    maxPredictionErrorBps: 10,
    maxPaidWinners: 5
};

function makeEntries(predictions) {
    return predictions.map((prediction, index) => ({
        id: `entry-${index + 1}`,
        prediction_value: String(prediction),
        joined_at: new Date(
            Date.UTC(2026, 11, 21, 4, 0, index)
        ).toISOString()
    }));
}

function calculate(predictions, config = CONFIG) {
    return calculatePracticeHybridRewards(
        makeEntries(predictions),
        '25500.0000',
        POOL,
        DISTRIBUTION,
        config
    );
}

test('no eligible players receive no reward', () => {
    const result = calculate([24500, 26000, 27000]);

    assert.equal(result.eligibleCount, 0);
    assert.equal(result.paidWinnerCount, 0);
    assert.equal(result.distributedPrize, 0n);
    assert.equal(result.unallocatedPrize, POOL);
    assert.equal(
        result.settlementOutcome,
        'NO_ELIGIBLE_WINNERS'
    );
});

test('single eligible winner receives only Rank 1 reward', () => {
    const result = calculate([25501, 24500, 26000]);

    assert.equal(result.eligibleCount, 1);
    assert.equal(result.paidWinnerCount, 1);
    assert.equal(result.distributedPrize, 400000000n);
    assert.equal(result.unallocatedPrize, 600000000n);
    assert.equal(result.rewards[0].reward, 400000000n);
});

test('two eligible winners redistribute full pool', () => {
    const result = calculate([25501, 25502, 24500]);

    assert.equal(result.eligibleCount, 2);
    assert.equal(result.paidWinnerCount, 2);
    assert.equal(result.distributedPrize, POOL);
    assert.equal(result.unallocatedPrize, 0n);

    assert.equal(result.rewards[0].reward, 615384615n);
    assert.equal(result.rewards[1].reward, 384615385n);
});

test('three eligible winners redistribute full pool', () => {
    const result = calculate([25501, 25502, 25503]);

    assert.equal(result.eligibleCount, 3);
    assert.equal(result.paidWinnerCount, 3);

    assert.deepEqual(
        result.rewards.map(item => item.reward),
        [500000000n, 312500000n, 187500000n]
    );
});

test('all five eligible winners receive original allocation', () => {
    const result = calculate([
        25501, 25502, 25503, 25504, 25505
    ]);

    assert.deepEqual(
        result.rewards.map(item => item.reward),
        [
            400000000n,
            250000000n,
            150000000n,
            100000000n,
            100000000n
        ]
    );

    assert.equal(result.distributedPrize, POOL);
});

test('exact accuracy boundary is inclusive', () => {
    const result = calculate([
        '25474.5000',
        '25525.5000',
        '25474.4999',
        '25525.5001'
    ]);

    assert.deepEqual(
        result.rewards.map(item => item.eligible),
        [true, true, false, false]
    );
});

test('equal prediction errors share combined rank rewards', () => {
    const result = calculate([25499, 25501, 26000]);

    assert.equal(result.rewards[0].rank, 1);
    assert.equal(result.rewards[1].rank, 1);
    assert.equal(result.rewards[0].reward, 500000000n);
    assert.equal(result.rewards[1].reward, 500000000n);
});

test('eligible players outside paid ranks receive zero', () => {
    const result = calculate([
        25501, 25502, 25503,
        25504, 25505, 25506, 25507
    ]);

    assert.equal(result.eligibleCount, 7);
    assert.equal(result.paidWinnerCount, 5);
    assert.equal(result.rewards[5].reward, 0n);
    assert.equal(result.rewards[6].reward, 0n);
    assert.equal(result.distributedPrize, POOL);
});

test('cutoff tie shares available paid rank reward', () => {
    const result = calculate([
        25501, 25502, 25503, 25504,
        25505, 25495
    ]);

    assert.equal(result.eligibleCount, 6);
    assert.equal(result.paidWinnerCount, 6);

    assert.equal(result.rewards[4].rank, 5);
    assert.equal(result.rewards[5].rank, 5);

    assert.equal(result.rewards[4].reward, 50000000n);
    assert.equal(result.rewards[5].reward, 50000000n);

    assert.equal(result.distributedPrize, POOL);
});

test('insufficient participants cannot be settled', () => {
    assert.throws(
        () => calculate([25500]),
        /Minimum participation/
    );
});

test('single configured paid rank is rejected', () => {
    assert.throws(
        () => calculate([25501, 25502], {
            ...CONFIG,
            maxPaidWinners: 1
        }),
        /Invalid Practice winner configuration/
    );
});

test('1000 participants with 450 eligible and 300 paid winners', () => {
    const predictions = Array.from(
        { length: 1000 },
        (_, index) => index < 450
            ? (25500 + (index + 1) / 100).toFixed(4)
            : '26000.0000'
    );

    const distribution = [
        {
            label: 'Rank 1',
            startRank: 1,
            endRank: 1,
            percent: 20
        },
        {
            label: 'Rank 2-10',
            startRank: 2,
            endRank: 10,
            percent: 30
        },
        {
            label: 'Rank 11-100',
            startRank: 11,
            endRank: 100,
            percent: 30
        },
        {
            label: 'Rank 101-300',
            startRank: 101,
            endRank: 300,
            percent: 20
        }
    ];

    const result = calculatePracticeHybridRewards(
        makeEntries(predictions),
        '25500.0000',
        10000000000n,
        distribution,
        {
            minimumParticipants: 2,
            maxPredictionErrorBps: 10,
            maxPaidWinners: 300
        }
    );

    assert.equal(result.rewards.length, 1000);
    assert.equal(result.eligibleCount, 450);
    assert.equal(result.paidWinnerCount, 300);
    assert.equal(result.distributedPrize, 10000000000n);
    assert.equal(result.unallocatedPrize, 0n);
});