import React from "react";
import {
  ActivityIndicator,
  Linking,
  ScrollView,
  StyleSheet,
  Share,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReferAndEarn } from "../hooks/useReferAndEarn";
import ReferralCodeCard from "../components/ReferralCodeCard";
import ReferralStepsCard from "../components/ReferralStepsCard";

const REFERRAL_STEPS = [
  { step: 1, title: "Share your invite code", desc: "Share your unique code with friends and trading groups.", icon: "share-social-outline" },
  { step: 2, title: "Friend joins MarketPe", desc: "Their invitation is recorded once they complete account setup.", icon: "person-add-outline" },
  { step: 3, title: "Track referral status", desc: "Qualified and rewarded referrals will appear here when the program is active.", icon: "gift-outline" },
];

export default function ReferEarnScreen() {
  const router = useRouter();
  const { data, isLoading, error } = useReferAndEarn();

  const shareMessage = `Join me on MarketPe using my invite code: ${data.referralCode}${data.inviteUrl ? `\n${data.inviteUrl}` : ""}`;
  const share = async () => {
    if (!data.referralCode) return;
    await Share.share({ message: shareMessage });
  };
  const shareTo = async (channel) => {
    if (!data.referralCode) return;
    const url = channel === "whatsapp"
      ? `https://wa.me/?text=${encodeURIComponent(shareMessage)}`
      : `https://t.me/share/url?url=${encodeURIComponent(data.inviteUrl || "https://marketpe.app")}&text=${encodeURIComponent(`Join MarketPe with my invite code: ${data.referralCode}`)}`;
    await Linking.openURL(url);
  };

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.safeArea}>
      <View style={styles.screen}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backBtn}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={22} color="#0F172A" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Refer & Earn</Text>
          <View style={{ width: 34 }} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {isLoading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color="#00C987" />
            </View>
          ) : (
            <>
              {/* Main Code & Share Card */}
              <ReferralCodeCard
                referralCode={data.referralCode}
                onShare={share}
                onShareWhatsApp={() => shareTo("whatsapp")}
                onShareTelegram={() => shareTo("telegram")}
                programActive={data.programActive}
                programMessage={data.programMessage}
              />

              {/* Earnings Counter 2x2 Grid */}
              <View style={styles.statsCard}>
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>TOTAL EARNED</Text>
                  <Text style={[styles.statVal, { color: "#00C987" }]}>
                    ₹{(Number(data.totalRewardedPaise || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>FRIENDS INVITED</Text>
                  <Text style={styles.statVal}>{data.totalReferralsCount}</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>QUALIFIED FRIENDS</Text>
                  <Text style={[styles.statVal, { color: "#6366F1" }]}>
                    {data.qualifiedReferralsCount}
                  </Text>
                </View>
              </View>

              {/* Step By Step Instructions */}
              <ReferralStepsCard steps={REFERRAL_STEPS} />

              {/* Friends Activity List */}
              <Text style={styles.sectionHeader}>INVITED FRIENDS</Text>

              {error ? <Text style={styles.errorText}>{error}</Text> : null}

              {data.friends.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons name="people-outline" size={24} color="#94A3B8" />
                  <Text style={styles.emptyTitle}>No invited friends yet</Text>
                  <Text style={styles.emptyText}>Share your code to invite your first friend.</Text>
                </View>
              ) : data.friends.map((friend) => (
                <View key={friend.id} style={styles.friendCard}>
                  <View style={styles.friendLeft}>
                    <View style={styles.avatarCircle}>
                      <Text style={styles.avatarText}>{friend.avatar}</Text>
                    </View>
                    <View>
                      <Text style={styles.friendName}>{friend.displayName}</Text>
                      <Text style={styles.friendDate}>Joined {new Date(friend.joinedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</Text>
                    </View>
                  </View>

                  <View style={styles.friendRight}>
                    {Number(friend.rewardAmountPaise || 0) > 0 ? <Text style={styles.bonusText}>+₹{(Number(friend.rewardAmountPaise) / 100).toFixed(2)}</Text> : null}
                    <View
                      style={[
                        styles.statusBadge,
                        friend.status === "REWARDED"
                          ? styles.statusCompleted
                          : styles.statusPending,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusText,
                          friend.status === "REWARDED"
                            ? styles.statusCompletedText
                            : styles.statusPendingText,
                        ]}
                      >
                        {friend.status === "REWARDED" ? "REWARDED" : friend.status === "QUALIFIED" ? "QUALIFIED" : "PENDING"}
                      </Text>
                    </View>
                  </View>
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  screen: {
    flex: 1,
    backgroundColor: "#F8FAFC",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#EDF2F7",
  },
  backBtn: {
    padding: 6,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0F172A",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 30,
  },
  loadingBox: {
    padding: 40,
    alignItems: "center",
  },
  statsCard: {
    flexDirection: "row",
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 10,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#EDF2F7",
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
    justifyContent: "space-around",
    alignItems: "center",
  },
  statCol: {
    alignItems: "center",
    flex: 1,
  },
  statLabel: {
    fontSize: 9,
    fontWeight: "800",
    color: "#94A3B8",
    letterSpacing: 0.5,
  },
  statVal: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0F172A",
    marginTop: 4,
  },
  statDivider: {
    width: 1,
    height: 28,
    backgroundColor: "#EDF2F7",
  },
  sectionHeader: {
    fontSize: 11,
    fontWeight: "800",
    color: "#64748B",
    letterSpacing: 0.8,
    marginBottom: 12,
    marginTop: 8,
  },
  friendCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#EDF2F7",
  },
  emptyCard: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#EDF2F7",
    borderRadius: 16,
    borderWidth: 1,
    padding: 24,
  },
  emptyTitle: {
    color: "#0F172A",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 8,
  },
  emptyText: {
    color: "#64748B",
    fontSize: 12,
    marginTop: 4,
    textAlign: "center",
  },
  errorText: {
    color: "#B91C1C",
    fontSize: 12,
    marginBottom: 10,
  },
  friendLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#EEF2FF",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 13,
    fontWeight: "900",
    color: "#6366F1",
  },
  friendName: {
    fontSize: 13.5,
    fontWeight: "800",
    color: "#0F172A",
  },
  friendDate: {
    fontSize: 11,
    color: "#94A3B8",
    marginTop: 2,
  },
  friendRight: {
    alignItems: "flex-end",
  },
  bonusText: {
    fontSize: 13.5,
    fontWeight: "900",
    color: "#00C987",
  },
  statusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    marginTop: 2,
  },
  statusCompleted: {
    backgroundColor: "#E6FBF3",
  },
  statusPending: {
    backgroundColor: "#FEF3C7",
  },
  statusText: {
    fontSize: 8.5,
    fontWeight: "900",
  },
  statusCompletedText: {
    color: "#00C987",
  },
  statusPendingText: {
    color: "#D97706",
  },
});
