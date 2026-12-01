import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { getContestLeaderboard, getDemoContest, getMyDemoContests, getUserFacingError } from "../../services/api";

const IST_TIME_ZONE = "Asia/Kolkata";

function formatNumber(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function formatDateTime(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date) + " IST";
}

function amountWithCurrency(value, currency) {
  const unit = currency === "DEMO_USDT" ? "Demo USDT" : "Demo Credits";
  return `${formatNumber(value)} ${unit}`;
}

function ResultMetric({ label, value, valueStyle, icon }) {
  return (
    <View style={styles.metric}>
      <View style={styles.metricLabelRow}>
        {icon ? <Ionicons name={icon} size={13} color="#64748B" /> : null}
        <Text style={styles.metricLabel}>{label}</Text>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.76} style={[styles.metricValue, valueStyle]}>{value}</Text>
    </View>
  );
}

export default function ContestResultScreen() {
  const { joinId } = useLocalSearchParams();
  const [entry, setEntry] = useState(null);
  const [contest, setContest] = useState(null);
  const [leaderboard, setLeaderboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadResult = useCallback(async () => {
    if (!joinId) {
      setError("Contest result could not be identified.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const mine = await getMyDemoContests("ALL");
      const nextEntry = (mine.entries || []).find((item) => String(item.id) === String(joinId));
      if (!nextEntry) throw new Error("This contest result is unavailable in your account.");

      const [contestResponse, leaderboardResponse] = await Promise.allSettled([
        getDemoContest(nextEntry.public_id),
        getContestLeaderboard(nextEntry.public_id),
      ]);
      setEntry(nextEntry);
      // Result data remains usable if optional contest metadata or rankings are unavailable.
      setContest(contestResponse.status === "fulfilled" ? contestResponse.value?.contest || null : null);
      setLeaderboard(leaderboardResponse.status === "fulfilled" ? leaderboardResponse.value || null : null);
    } catch (caught) {
      setError(getUserFacingError(caught, "Could not load this contest result right now."));
    } finally {
      setLoading(false);
    }
  }, [joinId]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadResult(); }, 0);
    return () => clearTimeout(timer);
  }, [loadResult]);

  const data = useMemo(() => {
    const isWon = entry?.status === "WON";
    const isLost = entry?.status === "LOST";
    const status = isWon ? "WON" : isLost ? "LOST" : "PENDING";
    const tone = isWon
      ? { accent: "#007B52", soft: "#E7F8F2", border: "#B6E7D7", heroIcon: "trophy-outline", iconAccent: "#F97316", title: "Congratulations!", subtitle: "You won a demo reward" }
      : isLost
        ? { accent: "#C84B51", soft: "#FDF0F0", border: "#F5CACA", heroIcon: "locate-outline", iconAccent: "#C84B51", title: "Contest Completed", subtitle: "No reward earned in this contest" }
        : { accent: "#64748B", soft: "#F8FAFC", border: "#CBD5E1", heroIcon: "time", title: "Result is awaiting declaration", subtitle: "This contest has not been settled yet." };
    const currency = entry?.currency || "DEMO_USDT";
    const reward = currency === "DEMO_USDT" ? Number(entry?.demo_usdt_reward || 0) : Number(entry?.reward_credits || 0);
    const fee = Number(entry?.entry_credits || 0);
    const predicted = Number(entry?.prediction_value);
    const actual = Number(entry?.settlement_value);
    const hasPrediction = Number.isFinite(predicted);
    const hasActual = Number.isFinite(actual);
    const difference = hasPrediction && hasActual ? Math.abs(predicted - actual) : null;
    const currentEntry = (leaderboard?.entries || []).find((item) => String(item.id) === String(entry?.id));
    const accuracy = Number(currentEntry?.accuracy);
    const hasAccuracy = Number.isFinite(accuracy);
    const rank = entry?.settlement_rank ?? currentEntry?.rank ?? null;
    const playerCount = leaderboard?.contest?.playerCount;

    return {
      status, tone, currency, reward, fee, predicted, actual, hasPrediction, hasActual, difference,
      rewardDisplay: currency === "DEMO_USDT" ? `${formatNumber(reward)} USDT` : `${formatNumber(reward)} Credits`,
      accuracy: hasAccuracy ? Math.max(0, Math.min(100, accuracy)) : null,
      rank, playerCount: Number.isFinite(Number(playerCount)) ? Number(playerCount) : null,
      netPnl: reward - fee,
    };
  }, [entry, leaderboard]);

  if (loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.centerState}><ActivityIndicator size="large" color="#00A870" /><Text style={styles.stateText}>Loading contest result…</Text></View></SafeAreaView>;
  }

  if (error || !entry) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.centerState}><Ionicons name="alert-circle-outline" size={35} color="#B45353" /><Text style={styles.stateText}>{error || "Contest result is unavailable."}</Text><TouchableOpacity onPress={() => router.back()} style={styles.returnButton}><Text style={styles.returnButtonText}>BACK TO MY CONTESTS</Text></TouchableOpacity></View></SafeAreaView>;
  }

  const declaredProvider = contest?.settlementSource || "Not recorded";
  const canViewLeaderboard = Boolean(entry.public_id);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to My Contests" onPress={() => router.back()} style={styles.backButton}><Ionicons name="chevron-back" size={22} color="#0F172A" /></TouchableOpacity>
        <View style={styles.headerCopy}><Text style={styles.headerTitle}>Contest Result</Text><Text numberOfLines={1} style={styles.headerSubtitle}>{entry.title || "Market prediction"}</Text></View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.resultHero, { backgroundColor: data.tone.soft, borderColor: data.tone.border }]}>
          <View style={[styles.heroHaloOuter, { backgroundColor: data.status === "WON" ? "#D4F4E9" : "#FBE1E2" }]}>
            <View style={[styles.heroHaloInner, { backgroundColor: data.status === "WON" ? "#C2EEDD" : "#F8D2D4" }]}>
              <Ionicons name={data.tone.heroIcon} size={48} color={data.tone.iconAccent || data.tone.accent} />
            </View>
          </View>
          <Text style={[styles.resultHeroTitle, { color: data.tone.accent }]}>{data.tone.title}</Text>
          <Text style={[styles.resultHeroSubtitle, { color: data.tone.accent }]}>{data.tone.subtitle}</Text>
          <View style={[styles.rewardDivider, { backgroundColor: data.tone.border }]} />
          <Text style={styles.resultHeroLabel}>TOTAL DEMO REWARD</Text>
          <Text style={[styles.resultHeroAmount, { color: data.status === "WON" ? "#F26A19" : "#C84B51" }]}>{data.rewardDisplay}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>PREDICTION RESULT</Text>
          <View style={styles.valueComparison}>
            <View style={styles.valueColumn}><Text style={styles.valueLabel}>YOUR PREDICTION</Text><Text style={styles.marketValue}>{data.hasPrediction ? formatNumber(data.predicted) : "—"}</Text></View>
            <View style={styles.comparisonArrow}><Ionicons name="arrow-forward" size={18} color="#94A3B8" /></View>
            <View style={styles.valueColumn}><Text style={styles.valueLabel}>VERIFIED ACTUAL VALUE</Text><Text style={styles.marketValue}>{data.hasActual ? formatNumber(data.actual) : "—"}</Text></View>
          </View>
          <View style={styles.resultDivider} />
          <View style={styles.accuracyRow}><View><Text style={styles.valueLabel}>PRICE DIFFERENCE</Text><Text style={styles.subValue}>{data.difference === null ? "Not available" : formatNumber(data.difference)}</Text></View><View style={styles.accuracyBlock}><Text style={styles.valueLabel}>ACCURACY</Text><Text style={[styles.accuracyValue, { color: data.accuracy === null ? "#64748B" : data.tone.accent }]}>{data.accuracy === null ? "Not recorded" : `${data.accuracy.toFixed(2)}%`}</Text></View></View>
          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${data.accuracy || 0}%`, backgroundColor: data.tone.accent }]} /></View>
          {data.accuracy === null ? <Text style={styles.missingNote}>Accuracy was not supplied for this settlement.</Text> : null}
        </View>

        <View style={styles.metricsCard}>
          <ResultMetric icon="podium-outline" label="RANK" value={data.rank === null ? "Not recorded" : `#${data.rank}`} valueStyle={{ color: data.tone.accent }} />
          <View style={styles.metricDivider} />
          <ResultMetric icon="people-outline" label="TOTAL PLAYERS" value={data.playerCount === null ? "Not available" : String(data.playerCount)} />
          <View style={styles.metricDivider} />
          <ResultMetric icon="ticket-outline" label="ENTRY FEE" value={amountWithCurrency(data.fee, data.currency)} />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>REWARD SUMMARY</Text>
          <View style={styles.summaryRow}><Text style={styles.summaryLabel}>Reward</Text><Text style={[styles.summaryValue, { color: data.status === "WON" ? "#047857" : "#B45353" }]}>{amountWithCurrency(data.reward, data.currency)}</Text></View>
          <View style={styles.summaryRow}><Text style={styles.summaryLabel}>Entry fee</Text><Text style={styles.summaryValue}>{amountWithCurrency(data.fee, data.currency)}</Text></View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryRow}><Text style={styles.netLabel}>Net P&amp;L</Text><Text style={[styles.netValue, { color: data.netPnl >= 0 ? "#047857" : "#B45353" }]}>{data.netPnl >= 0 ? "+" : ""}{amountWithCurrency(data.netPnl, data.currency)}</Text></View>
        </View>

        <View style={styles.transparencyCard}>
          <View style={styles.transparencyHeader}><Ionicons name="shield-checkmark-outline" size={18} color="#047857" /><Text style={styles.sectionTitle}>RESULT TRANSPARENCY</Text></View>
          <View style={styles.transparencyRow}><Text style={styles.transparencyLabel}>Declared provider / source</Text><Text style={styles.transparencyValue}>{declaredProvider}</Text></View>
          <View style={styles.transparencyRow}><Text style={styles.transparencyLabel}>Target time</Text><Text style={styles.transparencyValue}>{formatDateTime(contest?.closesAt)}</Text></View>
          <View style={styles.transparencyRow}><Text style={styles.transparencyLabel}>Exchange quote timestamp</Text><Text style={styles.transparencyValue}>Not recorded</Text></View>
          <View style={styles.transparencyRow}><Text style={styles.transparencyLabel}>Declaration time</Text><Text style={styles.transparencyValue}>{formatDateTime(entry.settled_at)}</Text></View>
          <Text style={styles.transparencyNote}>The verified actual value above is the declared settlement value, not a live market quote.</Text>
        </View>

        <TouchableOpacity disabled={!canViewLeaderboard} onPress={() => router.push({ pathname: "/event/[id]", params: { id: entry.public_id, tab: "BOARD" } })} style={[styles.leaderboardButton, !canViewLeaderboard && styles.disabledButton]} activeOpacity={0.8}>
          <Ionicons name="podium-outline" size={18} color="#0369A1" /><Text style={styles.leaderboardText}>View Leaderboard</Text><Ionicons name="arrow-forward" size={18} color="#0369A1" />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.replace("/(tabs)/contests")} style={styles.backToContestsButton} activeOpacity={0.8}>
          <Ionicons name="arrow-back" size={18} color="#047857" /><Text style={styles.backToContestsText}>Back to My Contests</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#F8FAFC" },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: "#E8EEF2" },
  backButton: { width: 38, height: 38, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 12, marginRight: 10 },
  headerCopy: { flex: 1, minWidth: 0 }, headerTitle: { fontSize: 17, fontWeight: "900", color: "#0F172A" }, headerSubtitle: { fontSize: 11, color: "#64748B", fontWeight: "700", marginTop: 2 },
  content: { padding: 16, paddingBottom: 38, gap: 12 },
  centerState: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 12 }, stateText: { color: "#64748B", textAlign: "center", fontWeight: "700", fontSize: 14, lineHeight: 20 }, returnButton: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: 11, backgroundColor: "#EAF8F1" }, returnButtonText: { color: "#047857", fontSize: 11, fontWeight: "900" },
  resultHero: { alignItems: "center", borderWidth: 1, borderRadius: 16, overflow: "hidden", paddingTop: 20 }, heroHaloOuter: { width: 92, height: 92, borderRadius: 46, alignItems: "center", justifyContent: "center" }, heroHaloInner: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center" }, resultHeroTitle: { fontSize: 22, fontWeight: "800", textAlign: "center", marginTop: 13 }, resultHeroSubtitle: { fontSize: 13, fontWeight: "500", textAlign: "center", marginTop: 5 }, rewardDivider: { height: 1, alignSelf: "stretch", marginTop: 18 }, resultHeroLabel: { color: "#466E82", fontSize: 10, fontWeight: "500", marginTop: 18 }, resultHeroAmount: { fontSize: 42, fontWeight: "400", letterSpacing: -1.1, marginTop: 7, marginBottom: 23 },
  card: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2EAF0", borderRadius: 18, padding: 14 }, sectionTitle: { color: "#0F172A", fontSize: 10, fontWeight: "900", letterSpacing: 0.8 }, valueComparison: { flexDirection: "row", alignItems: "center", paddingVertical: 14 }, valueColumn: { flex: 1, minWidth: 0 }, comparisonArrow: { width: 28, height: 28, borderRadius: 14, backgroundColor: "#F1F5F9", justifyContent: "center", alignItems: "center", marginHorizontal: 7 }, valueLabel: { color: "#64748B", fontSize: 9, fontWeight: "900", letterSpacing: 0.45 }, marketValue: { color: "#0F172A", fontSize: 16, fontWeight: "900", marginTop: 5 }, resultDivider: { height: 1, backgroundColor: "#E9EFF2" }, accuracyRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingTop: 13, paddingBottom: 8 }, subValue: { color: "#334155", fontSize: 13, fontWeight: "800", marginTop: 4 }, accuracyBlock: { alignItems: "flex-end" }, accuracyValue: { fontSize: 13, fontWeight: "900", marginTop: 4 }, progressTrack: { height: 6, borderRadius: 5, backgroundColor: "#E8EFF2", overflow: "hidden" }, progressFill: { height: "100%", borderRadius: 5 }, missingNote: { color: "#94A3B8", fontSize: 10, fontWeight: "600", marginTop: 7 },
  metricsCard: { flexDirection: "row", backgroundColor: "#F0F8F5", borderRadius: 18, paddingVertical: 13, borderWidth: 1, borderColor: "#DCEBE5" }, metric: { flex: 1, alignItems: "center", minWidth: 0, paddingHorizontal: 4 }, metricLabelRow: { flexDirection: "row", alignItems: "center", gap: 3 }, metricLabel: { color: "#64748B", fontSize: 8.5, fontWeight: "900", letterSpacing: 0.25 }, metricValue: { color: "#0F172A", fontSize: 12, fontWeight: "900", marginTop: 7, textAlign: "center" }, metricDivider: { width: 1, backgroundColor: "#D6E7DF" },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 12 }, summaryLabel: { color: "#64748B", fontSize: 12, fontWeight: "700" }, summaryValue: { color: "#334155", fontSize: 12, fontWeight: "900" }, summaryDivider: { height: 1, backgroundColor: "#E9EFF2", marginTop: 12 }, netLabel: { color: "#0F172A", fontSize: 13, fontWeight: "900" }, netValue: { fontSize: 14, fontWeight: "900" },
  transparencyCard: { backgroundColor: "#FFFFFF", borderRadius: 18, padding: 14, borderWidth: 1, borderColor: "#DCEBE5" }, transparencyHeader: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 7 }, transparencyRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 14, borderTopWidth: 1, borderTopColor: "#EDF3F1", paddingVertical: 9 }, transparencyLabel: { flex: 1, color: "#64748B", fontSize: 10.5, fontWeight: "700" }, transparencyValue: { flex: 1, color: "#334155", fontSize: 10.5, fontWeight: "800", textAlign: "right" }, transparencyNote: { color: "#64748B", fontSize: 10, lineHeight: 15, fontWeight: "600", marginTop: 2 },
  leaderboardButton: { height: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, paddingHorizontal: 15, backgroundColor: "#EFF6FC", borderWidth: 1, borderColor: "#B9DAF2" }, leaderboardText: { color: "#0369A1", fontSize: 14, fontWeight: "900" }, backToContestsButton: { height: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 14, backgroundColor: "#EAF8F1", borderWidth: 1, borderColor: "#B9E6CF" }, backToContestsText: { color: "#047857", fontSize: 14, fontWeight: "900" }, disabledButton: { opacity: 0.55 },
});
