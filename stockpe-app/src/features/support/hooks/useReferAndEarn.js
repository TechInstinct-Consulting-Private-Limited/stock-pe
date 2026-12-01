import { useState, useEffect } from "react";
import { fetchReferralSummary } from "../services/supportService";

const EMPTY_REFERRAL_DATA = {
  referralCode: "",
  inviteUrl: null,
  programActive: false,
  programMessage: "Loading referral program details…",
  totalReferralsCount: 0,
  qualifiedReferralsCount: 0,
  totalRewardedPaise: 0,
  pendingRewardPaise: 0,
  friends: [],
};

export function useReferAndEarn() {
  const [data, setData] = useState(EMPTY_REFERRAL_DATA);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    fetchReferralSummary().then((res) => {
      if (!active) return;
      setIsLoading(false);
      if (res.success) setData(res.data);
      else setError(res.error);
    });
    return () => { active = false; };
  }, []);

  return {
    data,
    isLoading,
    error,
  };
}
