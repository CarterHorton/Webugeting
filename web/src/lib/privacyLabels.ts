import type { PrivacySettings } from "../../../shared/privacy";

/** What each public-profile switch shows, worded for the person choosing. */
export const PRIVACY_LABELS: Record<keyof PrivacySettings, string> = {
  showDisplayName: "Display name",
  showBio: "Bio",
  showTotalEarnings: "Total earnings (and amounts on notes)",
  showCategoryBreakdown: "Earnings-by-category chart",
  showGroups: "Which challenges I'm in",
  showRecentNotes: "My recent \"how I made it\" notes (only notes I chose to share)",
  showSkills: "My skills",
};
