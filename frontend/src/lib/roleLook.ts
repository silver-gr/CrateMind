import type { ComponentType } from "react";
import { Ban, CheckCircle2, CircleDashed, CircleDot, Crosshair, GitBranch, Headphones, LogIn, LogOut, Zzz } from "./icons";
import type { ChipTone } from "./queryChips";
import type { RoleValue, VoiceValue } from "./tasteProfile";

/** A set role's colour and icon, one copy for every place that shows a role: «Χαρακτηρισμός tracks», the inspector, the set rows. */
export const ROLE_LOOK: Record<RoleValue, { tone: ChipTone; icon: ComponentType<{ className?: string }> }> = {
  opener: { tone: "cyan", icon: LogIn },
  bridge: { tone: "blue", icon: GitBranch },
  reset: { tone: "muted", icon: CircleDot },
  closer: { tone: "amber", icon: LogOut },
};

/** The status tones and the rating page's icons, including looks for older stored values. */
export const STATUS_LOOK: Record<"unknown" | "testing" | "approved" | "weapon" | "retired" | "avoid", { tone: ChipTone; icon: typeof Ban }> = {
  unknown: { tone: "muted", icon: CircleDashed },
  testing: { tone: "blue", icon: Headphones },
  approved: { tone: "cyan", icon: CheckCircle2 },
  weapon: { tone: "chartreuse", icon: Crosshair },
  retired: { tone: "muted", icon: Zzz },
  avoid: { tone: "rose", icon: Ban },
};

/** One hue per «Φωνή» value, so the three chips are told apart at a glance. */
export const VOICE_TONE: Record<VoiceValue, ChipTone> = { none: "cyan", samples: "violet", vocal: "magenta" };
