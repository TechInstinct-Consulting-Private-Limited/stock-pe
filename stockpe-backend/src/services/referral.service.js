const crypto = require("crypto");
const pool = require("../config/database");

function createReferralCode() {
    return `MP${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
}

function maskMobile(mobile) {
    const value = String(mobile || "");
    return value.length === 10 ? `${value.slice(0, 2)}••••••${value.slice(-2)}` : "Invited user";
}

function initials(mobile) {
    const value = String(mobile || "");
    return value.length >= 2 ? `${value.slice(0, 1)}${value.slice(-1)}` : "MP";
}

async function getOrCreateProfile(userId) {
    const existing = await pool.query(
        "SELECT referral_code FROM user_referral_profiles WHERE user_id=$1",
        [userId],
    );
    if (existing.rowCount) return existing.rows[0];

    // A random code collision is extremely unlikely, but retrying keeps the
    // unique database invariant authoritative under concurrent requests.
    for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
            const created = await pool.query(
                `INSERT INTO user_referral_profiles (user_id, referral_code)
                 VALUES ($1, $2)
                 ON CONFLICT (user_id) DO UPDATE SET user_id=EXCLUDED.user_id
                 RETURNING referral_code`,
                [userId, createReferralCode()],
            );
            return created.rows[0];
        } catch (error) {
            if (error?.code !== "23505") throw error;
        }
    }

    throw Object.assign(new Error("Could not create a referral code. Please try again."), {
        statusCode: 503,
        isOperational: true,
    });
}

async function getReferralSummary(userId) {
    const profile = await getOrCreateProfile(userId);
    const [statsResult, friendsResult] = await Promise.all([
        pool.query(
            `SELECT
                COUNT(*)::int AS total_referrals_count,
                COUNT(*) FILTER (WHERE status IN ('QUALIFIED', 'REWARDED'))::int AS qualified_referrals_count,
                COALESCE(SUM(reward_amount_paise) FILTER (WHERE status='REWARDED'), 0)::bigint AS total_rewarded_paise,
                COALESCE(SUM(reward_amount_paise) FILTER (WHERE status='QUALIFIED'), 0)::bigint AS pending_reward_paise
             FROM user_referrals
             WHERE referrer_user_id=$1`,
            [userId],
        ),
        pool.query(
            `SELECT referral.id, referred.mobile, referral.status, referral.reward_amount_paise,
                    referral.created_at, referral.qualified_at, referral.rewarded_at
             FROM user_referrals referral
             JOIN users referred ON referred.id=referral.referred_user_id
             WHERE referral.referrer_user_id=$1
             ORDER BY referral.created_at DESC
             LIMIT 50`,
            [userId],
        ),
    ]);
    const stats = statsResult.rows[0];
    const inviteBaseUrl = String(process.env.REFERRAL_INVITE_BASE_URL || "").replace(/\/$/, "");

    return {
        referralCode: profile.referral_code,
        inviteUrl: inviteBaseUrl ? `${inviteBaseUrl}/${profile.referral_code}` : null,
        programActive: false,
        programMessage: "Referral rewards will be enabled after the program terms are published.",
        totalReferralsCount: Number(stats.total_referrals_count || 0),
        qualifiedReferralsCount: Number(stats.qualified_referrals_count || 0),
        totalRewardedPaise: Number(stats.total_rewarded_paise || 0),
        pendingRewardPaise: Number(stats.pending_reward_paise || 0),
        friends: friendsResult.rows.map((friend) => ({
            id: friend.id,
            displayName: maskMobile(friend.mobile),
            avatar: initials(friend.mobile),
            status: friend.status,
            rewardAmountPaise: Number(friend.reward_amount_paise || 0),
            joinedAt: friend.created_at,
            qualifiedAt: friend.qualified_at,
            rewardedAt: friend.rewarded_at,
        })),
    };
}

module.exports = { getReferralSummary };
