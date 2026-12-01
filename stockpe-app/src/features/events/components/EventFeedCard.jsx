import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { usePriceMovement } from "../../../services/liveMarketStream";

function hasNumericChange(change) { return Number.isFinite(Number.parseFloat(change)); }
function instrumentTitle(item) { const name = String(item?.instrumentName || "").trim(); return name || String(item?.title || "Market prediction").replace(/\s+(day open|midday|10\s*am|closing|next-day close)\s+prediction\s*$/i, "").trim(); }
function statusPresentation(rawStatus) {
  const status = String(rawStatus || "OPEN").toUpperCase();
  if (status === "SOON") return { accent: "#D97706", soft: "#FFF7E8", label: "SOON", action: "View Details", icon: "calendar-outline" };
  if (status === "LIVE") return { accent: "#2563EB", soft: "#EAF1FF", label: "LIVE", action: "Track Contest", icon: "pulse-outline" };
  if (status === "COMPLETED" || status === "SETTLED") return { accent: "#475569", soft: "#EEF2F6", label: "COMPLETED", action: "View Results", icon: "trophy-outline" };
  return { accent: "#00B981", soft: "#E7FAF2", label: "OPEN", action: "View Contest", icon: "ticket-outline" };
}

export default function EventFeedCard({ item }) {
  const priceMovementColor = usePriceMovement(item.currentPrice, item.instrumentCode);
  const fill = Math.max(0, Math.min(100, Number(item.fillPercent) || 0));
  const hasPrice = Number.isFinite(Number(String(item.currentPrice || "").replace(/,/g, "")));
  const hasChange = hasNumericChange(item.change);
  const isPositive = item.isPositive !== false;
  const presentation = statusPresentation(item.status);
  const flashStyle = priceMovementColor === "#16A34A" ? styles.priceUpFlash : priceMovementColor === "#DC2626" ? styles.priceDownFlash : null;
  const target = item.scheduleLabel || "Target scheduled";
  const playerCapacity = Number(item.playerCapacity || 0);
  const playerText = playerCapacity > 0 ? `${Number(item.players || 0).toLocaleString("en-IN")} / ${playerCapacity.toLocaleString("en-IN")}` : Number(item.players || 0).toLocaleString("en-IN");

  return <TouchableOpacity activeOpacity={0.9} onPress={() => router.push(`/event/${item.id}`)} style={styles.cardWrapper}>
    <View style={[styles.card, { borderTopColor: presentation.accent }]}>
      <View style={styles.headerRow}>
        <View style={[styles.instrumentIcon, { backgroundColor: presentation.soft }]}><Ionicons name="analytics-outline" size={20} color={presentation.accent} /></View>
        <View style={styles.titleCopy}><Text numberOfLines={1} style={styles.title}>{instrumentTitle(item)}</Text><Text numberOfLines={1} style={styles.subtitle}>{item.contestTypeLabel || "Prediction"}</Text></View>
        <View style={[styles.statusBadge, { backgroundColor: presentation.soft }]}><Ionicons name={presentation.icon} size={12} color={presentation.accent} /><Text style={[styles.statusText, { color: presentation.accent }]}>{item.stateLabel || presentation.label}</Text></View>
      </View>

      <View style={styles.pricePrizePanel}>
        <View style={styles.priceColumn}>
          <Text style={styles.sectionLabel}>CURRENT MARKET PRICE</Text>
          <View style={styles.priceRow}><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72} style={[styles.price, flashStyle, !hasPrice && styles.priceLoading]}>{hasPrice ? item.currentPrice : "Market data loading…"}</Text>{hasChange && <View style={[styles.changePill, isPositive ? styles.changeUp : styles.changeDown]}><Ionicons name={isPositive ? "trending-up" : "trending-down"} size={12} color={isPositive ? "#059669" : "#DC2626"} /><Text style={[styles.changeText, isPositive ? styles.changeTextUp : styles.changeTextDown]}>{String(item.change).replace(/[+-]/g, "")}</Text></View>}</View>
        </View>
        <View style={styles.pricePrizeDivider} />
        <View style={styles.prizeColumn}><View style={styles.prizeLabelRow}><Ionicons name="trophy-outline" size={14} color="#C88711" /><Text style={styles.sectionLabel}>PRIZE POOL</Text></View><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.prize}>{item.prizePool || "0 USDT"}</Text><Text style={styles.prizeSub}>Demo prize pool</Text></View>
      </View>

      <View style={styles.targetRow}><View style={styles.targetIcon}><Ionicons name="calendar-outline" size={14} color="#64748B" /></View><View style={styles.targetCopy}><Text style={styles.targetLabel}>TARGET VALUE IN</Text><Text numberOfLines={1} style={styles.targetValue}>{target}</Text></View><Text style={styles.istLabel}>IST</Text></View>

      <View style={styles.statsRow}><View style={styles.stat}><Text style={styles.statLabel}>ENTRY FEE</Text><Text numberOfLines={1} style={styles.statValue}>{item.entry || "0 USDT"}</Text></View><View style={styles.statDivider} /><View style={styles.stat}><Text style={styles.statLabel}>PLAYERS</Text><Text numberOfLines={1} style={styles.statValue}>{playerText}</Text></View><View style={styles.statDivider} /><View style={[styles.stat, styles.statLast]}><Text style={styles.statLabel}>{item.timeLabel || "CLOSES IN"}</Text><Text numberOfLines={1} style={[styles.statValue, { color: presentation.accent }]}>{item.closesIn || "00:00:00"}</Text></View></View>

      <View style={styles.capacityRow}><Text style={styles.capacityLabel}>Contest capacity</Text><Text style={[styles.filled, { color: presentation.accent }]}>{fill.toFixed(0)}% filled</Text></View><View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${fill}%`, backgroundColor: presentation.accent }]} /></View>
      <View style={[styles.actionButton, { backgroundColor: presentation.soft, borderColor: presentation.accent }]}><Ionicons name={presentation.icon} size={17} color={presentation.accent} /><Text style={[styles.actionText, { color: presentation.accent }]}>{presentation.action}</Text><Ionicons name="arrow-forward" size={17} color={presentation.accent} /></View>
    </View>
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  cardWrapper: { marginBottom: 16 }, card: { overflow: "hidden", backgroundColor: "#FFFFFF", borderRadius: 21, padding: 15, borderTopWidth: 4, borderWidth: 1, borderColor: "#E0E8EF", shadowColor: "#0F172A", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.06, shadowRadius: 10, elevation: 3 },
  headerRow: { flexDirection: "row", alignItems: "center" }, instrumentIcon: { width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", marginRight: 10 }, titleCopy: { flex: 1, minWidth: 0 }, title: { color: "#0F172A", fontSize: 18, fontWeight: "900", letterSpacing: -0.3 }, subtitle: { color: "#64748B", fontSize: 11, fontWeight: "700", marginTop: 3 }, statusBadge: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 11, paddingHorizontal: 8, paddingVertical: 5, marginLeft: 8 }, statusText: { fontSize: 9.5, fontWeight: "900", letterSpacing: 0.35 },
  pricePrizePanel: { flexDirection: "row", alignItems: "stretch", backgroundColor: "#F0F8F5", borderWidth: 1, borderColor: "#DCEBE5", borderRadius: 15, paddingVertical: 9, paddingHorizontal: 10, marginTop: 14 }, priceColumn: { flex: 1.08, minWidth: 0 }, prizeColumn: { flex: 0.92, minWidth: 0, paddingLeft: 10 }, sectionLabel: { color: "#64748B", fontSize: 9.5, fontWeight: "900", letterSpacing: 0.55 }, priceRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 4, minHeight: 32 }, price: { maxWidth: "65%", color: "#0F172A", fontSize: 23, fontWeight: "900", letterSpacing: -0.45, paddingHorizontal: 2, borderRadius: 5 }, priceLoading: { color: "#64748B", fontSize: 12, fontWeight: "700" }, priceUpFlash: { backgroundColor: "#DDF7E9" }, priceDownFlash: { backgroundColor: "#FFE5E8" }, changePill: { flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 7, paddingHorizontal: 5, paddingVertical: 4 }, changeUp: { backgroundColor: "#D9F7E7" }, changeDown: { backgroundColor: "#FFE6E9" }, changeText: { fontSize: 10.5, fontWeight: "900" }, changeTextUp: { color: "#059669" }, changeTextDown: { color: "#DC2626" }, pricePrizeDivider: { width: 1, backgroundColor: "#D6E7DF", marginVertical: 1 }, prizeLabelRow: { flexDirection: "row", alignItems: "center", gap: 4 }, prize: { color: "#C88711", fontSize: 21, fontWeight: "900", letterSpacing: -0.35, marginTop: 5 }, prizeSub: { color: "#718096", fontSize: 9.5, fontWeight: "700", marginTop: 1 },
  targetRow: { flexDirection: "row", alignItems: "center", marginTop: 13 }, targetIcon: { width: 26, height: 26, borderRadius: 8, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center", marginRight: 7 }, targetCopy: { flex: 1, minWidth: 0 }, targetLabel: { color: "#64748B", fontSize: 9, fontWeight: "900", letterSpacing: 0.55 }, targetValue: { color: "#475569", fontSize: 11, fontWeight: "700", marginTop: 2 }, istLabel: { color: "#64748B", fontSize: 9.5, fontWeight: "900", borderRadius: 6, backgroundColor: "#F1F5F9", paddingHorizontal: 6, paddingVertical: 3 },
  statsRow: { flexDirection: "row", alignItems: "center", marginTop: 13, paddingVertical: 11, borderTopWidth: 1, borderBottomWidth: 1, borderColor: "#EDF2F7" }, stat: { flex: 1, minWidth: 0 }, statLast: { alignItems: "flex-end" }, statDivider: { width: 1, height: 26, backgroundColor: "#E5EDF3", marginHorizontal: 7 }, statLabel: { color: "#7A8A9C", fontSize: 8.8, fontWeight: "900", letterSpacing: 0.45 }, statValue: { color: "#0F172A", fontSize: 12.5, fontWeight: "900", marginTop: 5 },
  capacityRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 12, marginBottom: 7 }, capacityLabel: { color: "#64748B", fontSize: 10, fontWeight: "600" }, filled: { fontSize: 10, fontWeight: "900" }, progressTrack: { height: 5, borderRadius: 4, overflow: "hidden", backgroundColor: "#E8EFF2" }, progressFill: { height: "100%", borderRadius: 4 }, actionButton: { height: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, marginTop: 14 }, actionText: { fontSize: 13.5, fontWeight: "900" },
});
