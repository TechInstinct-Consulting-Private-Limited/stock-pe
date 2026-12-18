const TOTAL_BASIS_POINTS = 10_000;

// This is the approved Figma payout schedule. Percentages for grouped ranks
// are totals for the full range, not for each individual player.
const DEFAULT_PRIZE_DISTRIBUTION = Object.freeze([
    { label: "1st Place", startRank: 1, endRank: 1, percent: 40 },
    { label: "2nd Place", startRank: 2, endRank: 2, percent: 20 },
    { label: "3rd Place", startRank: 3, endRank: 3, percent: 15 },
    { label: "Rank 4–5", startRank: 4, endRank: 5, percent: 10 },
    { label: "Rank 6–10", startRank: 6, endRank: 10, percent: 8 },
    { label: "Rank 11–50", startRank: 11, endRank: 50, percent: 5 },
    { label: "Rank 51+", startRank: 51, endRank: 100, percent: 2 },
]);

function operationalError(message) {
    const error = new Error(message);
    error.statusCode = 400;
    error.isOperational = true;
    return error;
}

function cloneDefaultPrizeDistribution() {
    return DEFAULT_PRIZE_DISTRIBUTION.map((tier) => ({ ...tier }));
}

function normalizePrizeDistribution(value) {
    const source = value === undefined || value === null ? cloneDefaultPrizeDistribution() : value;
    if (!Array.isArray(source) || source.length === 0) throw operationalError("prizeDistribution must contain at least one tier");
    const normalized = source.map((tier) => {
        const label = String(tier?.label || "").trim();
        const startRank = Number(tier?.startRank);
        const endRank = Number(tier?.endRank);
        const percent = Number(tier?.percent);
        if (!label || !Number.isInteger(startRank) || !Number.isInteger(endRank) || startRank < 1 || endRank < startRank
            || !Number.isFinite(percent) || percent <= 0 || Math.round(percent * 100) !== percent * 100) {
            throw operationalError("Each prizeDistribution tier requires a label, valid rank range, and positive percentage");
        }
        return { label, startRank, endRank, percent };
    }).sort((left, right) => left.startRank - right.startRank);

    let previousEnd = 0;
    let totalBasisPoints = 0;
    normalized.forEach((tier) => {
        if (tier.startRank <= previousEnd) throw operationalError("prizeDistribution rank ranges must not overlap");
        previousEnd = tier.endRank;
        totalBasisPoints += Math.round(tier.percent * 100);
    });
    if (totalBasisPoints !== TOTAL_BASIS_POINTS) throw operationalError("prizeDistribution percentages must total 100%");
    return normalized;
}

function createPositionAllocations(poolAmount, distribution) {
    const pool = BigInt(poolAmount);
    const tierAllocations = distribution.map((tier, index) => {
        const basisPoints = BigInt(Math.round(tier.percent * 100));
        const numerator = pool * basisPoints;
        return { ...tier, index, amount: numerator / BigInt(TOTAL_BASIS_POINTS), remainder: numerator % BigInt(TOTAL_BASIS_POINTS) };
    });
    let assigned = tierAllocations.reduce((sum, tier) => sum + tier.amount, 0n);
    let remainder = pool - assigned;
    tierAllocations.sort((left, right) => right.remainder > left.remainder ? 1 : right.remainder < left.remainder ? -1 : left.index - right.index);
    for (let index = 0; remainder > 0n; index = (index + 1) % tierAllocations.length) {
        tierAllocations[index].amount += 1n;
        remainder -= 1n;
    }

    const byRank = new Map();
    tierAllocations.forEach((tier) => {
        const slotCount = BigInt(tier.endRank - tier.startRank + 1);
        const each = tier.amount / slotCount;
        let tierRemainder = tier.amount % slotCount;
        for (let rank = tier.startRank; rank <= tier.endRank; rank += 1) {
            byRank.set(rank, each + (tierRemainder-- > 0n ? 1n : 0n));
        }
    });
    return byRank;
}

function splitAmount(amount, count) {
    if (!count) return [];
    const size = BigInt(count);
    const base = amount / size;
    let remainder = amount % size;
    return Array.from({ length: count }, () => base + (remainder-- > 0n ? 1n : 0n));
}

// Equal predictions share every rank slot they occupy. For example, a tie for
// first consumes rank 1 and rank 2 allocations, then divides that combined
// amount between the tied players. This is deterministic and does not mint
// extra prize money.
function calculateRankRewards(entries, finalValue, prizePoolAmount, distribution) {
    const final = Number(finalValue);
    if (!Number.isFinite(final) || final <= 0) throw operationalError("A positive settlement value is required");
    const rules = normalizePrizeDistribution(distribution);
    const positionAllocations = createPositionAllocations(prizePoolAmount, rules);
    const eligible = entries
        .filter((entry) => entry.prediction_value !== null && entry.prediction_value !== undefined && Number.isFinite(Number(entry.prediction_value)))
        .map((entry) => ({ entry, distance: Math.abs(Number(entry.prediction_value) - final) }))
        .sort((left, right) => left.distance - right.distance || new Date(left.entry.joined_at || 0) - new Date(right.entry.joined_at || 0));

    const rewards = new Map(entries.map((entry) => [entry.id, { entry, rank: null, reward: 0n }]));
    let index = 0;
    while (index < eligible.length) {
        const groupStart = index;
        const distance = eligible[index].distance;
        while (index < eligible.length && eligible[index].distance === distance) index += 1;
        const group = eligible.slice(groupStart, index);
        const rank = groupStart + 1;
        const groupAmount = group.reduce((sum, _item, offset) => sum + (positionAllocations.get(rank + offset) || 0n), 0n);
        const shares = splitAmount(groupAmount, group.length);
        group.forEach((item, shareIndex) => rewards.set(item.entry.id, { entry: item.entry, rank, reward: shares[shareIndex] }));
    }

    return entries.map((entry) => {
        const result = rewards.get(entry.id);
        return { entry, rank: result.rank, reward: result.reward, isWinner: result.reward > 0n };
    });
}

module.exports = { DEFAULT_PRIZE_DISTRIBUTION, calculateRankRewards, cloneDefaultPrizeDistribution, normalizePrizeDistribution };

// Practice uses exact fixed-point prices and rational rank weights.
function practicePrice(value) {
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) throw operationalError('Price must be an exact decimal string or safe integer');
    const text = String(value).trim();
    if (!/^\d{1,16}(?:\.\d{1,4})?$/.test(text)) throw operationalError('Invalid Practice price');
    const [whole, fraction = ''] = text.split('.');
    const result = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
    if (result <= 0n) throw operationalError('Price must be positive');
    return result;
}
function practiceRules(distribution) {
    const source = distribution == null ? cloneDefaultPrizeDistribution() : distribution;
    if (!Array.isArray(source) || !source.length || source.length > 100) throw operationalError('Invalid Practice prize tiers');
    const rules = source.map(t => {
        if (!t || typeof t.label !== 'string' || !t.label.trim() || !Number.isInteger(t.startRank) || !Number.isInteger(t.endRank) || t.startRank < 1 || t.endRank < t.startRank || t.endRank > 100 || !['number','string'].includes(typeof t.percent) || !/^\d{1,3}(?:\.\d{1,2})?$/.test(String(t.percent))) throw operationalError('Invalid Practice prize tier');
        const [w,f=''] = String(t.percent).split('.');
        const bps = BigInt(w)*100n+BigInt(f.padEnd(2,'0'));
        if (bps <= 0n) throw operationalError('Invalid Practice prize percentage');
        return {...t,bps};
    }).sort((a,b)=>a.startRank-b.startRank);
    let end=0;
    for(const t of rules) { if(t.startRank!==end+1) throw operationalError('Practice prize ranks must be contiguous from rank 1'); end=t.endRank; }
    if(rules.reduce((s,t)=>s+t.bps,0n)!==10000n) throw operationalError('Practice prize percentages must total 100%');
    return rules;
}
function calculatePracticeRankRewards(entries, finalValue, prizePoolAmount, distribution) {
    const final=practicePrice(finalValue);
    if (!(typeof prizePoolAmount==='bigint' || (typeof prizePoolAmount==='string' && /^\d+$/.test(prizePoolAmount)) || Number.isSafeInteger(prizePoolAmount))) throw operationalError('Invalid atomic prize pool');
    const pool=BigInt(prizePoolAmount);
    if(pool<=0n || pool>9223372036854775807n) throw operationalError('Invalid atomic prize pool');
    const rules=practiceRules(distribution);
    const ids=new Set();
    const ranked=entries.map(entry=>{
        if(typeof entry.id!=='string' || !entry.id || ids.has(entry.id)) throw operationalError('Invalid or duplicate entry ID');
        ids.add(entry.id);
        const delta=practicePrice(entry.prediction_value)-final;
        const time=new Date(entry.joined_at).getTime();
        if(entry.joined_at==null || !Number.isFinite(time)) throw operationalError('Invalid entry timestamp');
        return {entry,distance:delta<0n?-delta:delta,time};
    }).sort((a,b)=>a.distance<b.distance?-1:a.distance>b.distance?1:a.time-b.time||(a.entry.id<b.entry.id?-1:a.entry.id>b.entry.id?1:0));
    if(!ranked.length) return [];
    // A common denominator makes every per-slot weight an exact integer.
    const denominator=rules.reduce((s,t)=>s*BigInt(t.endRank-t.startRank+1),1n);
    const weights=[];
    for(const t of rules) for(let i=t.startRank;i<=t.endRank;i++) weights[i-1]=t.bps*denominator/BigInt(t.endRank-t.startRank+1);
    const total=weights.slice(0,ranked.length).reduce((s,w)=>s+w,0n);
    const groups=[];
    for(let i=0;i<ranked.length;) {
        const start=i;
        while(i<ranked.length && ranked[i].distance===ranked[start].distance) i++;
        const weight=weights.slice(start,i).reduce((s,w)=>s+w,0n);
        const numerator=pool*weight;
        groups.push({start,end:i,amount:numerator/total,remainder:numerator%total});
    }
    let remaining=pool-groups.reduce((s,g)=>s+g.amount,0n);
    const order=[...groups].sort((a,b)=>a.remainder>b.remainder?-1:a.remainder<b.remainder?1:a.start-b.start);
    for(const g of order) { if(!remaining) break; g.amount++; remaining--; }
    const results=new Map();
    for(const g of groups) {
        const shares=splitAmount(g.amount,g.end-g.start);
        for(let i=g.start;i<g.end;i++) { const entry=ranked[i].entry; const reward=shares[i-g.start]; results.set(entry.id,{entry,rank:g.start+1,reward,isWinner:reward>0n}); }
    }
    return entries.map(e=>results.get(e.id));
}
module.exports.calculatePracticeRankRewards=calculatePracticeRankRewards;

// Persist only JSON-safe validated fields, never internal BigInt weights.
module.exports.normalizePracticePrizeDistribution = (distribution) => practiceRules(distribution).map(({label,startRank,endRank,bps}) => ({label:label.trim(),startRank,endRank,percent:Number(bps)/100}));
module.exports.normalizePracticeSettlementValue = (value) => {
    const atomic = practicePrice(value);
    return `${atomic / 10000n}.${String(atomic % 10000n).padStart(4, '0')}`;
};
