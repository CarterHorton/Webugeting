import type { Audience, PrivacyItem } from "../../../shared/privacy";

/** What each profile item shows, worded for the person choosing. */
export const PRIVACY_LABELS: Record<PrivacyItem, string> = {
  showDisplayName: "Display name",
  showBio: "Bio",
  showTotalEarnings: "Total earnings (and amounts on notes)",
  showCategoryBreakdown: "Earnings-by-category chart",
  showGroups: "Which challenges I'm in",
  showRecentNotes: "My recent \"how I made it\" notes (only notes I chose to share)",
  showSkills: "My skills",
  showBudgetStandings: "Budget challenge standings",
  showSpendingTotals: "Spending totals per category",
  showNoSpendStreak: "No-spend streak",
  showSavingsRate: "Savings rate",
};

export const AUDIENCE_LABELS: Record<Audience, string> = {
  members: "Group members",
  friends: "Friends",
  public: "Public profile",
};
