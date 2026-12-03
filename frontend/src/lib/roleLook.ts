import type { ComponentType } from "react";
import { Ban, CheckCircle2, CircleDot, Flame, GitBranch, LogIn, LogOut } from "./icons";
import type { ChipTone } from "./queryChips";
import type { RoleValue, VoiceValue } from "./tasteProfile";

/** A set role's colour and icon, one copy for every place that shows a role: «Χαρακτηρισμός tracks», the inspector, the set rows. */
export const ROLE_LOOK: Record<RoleValue, { tone: ChipTone; icon: ComponentType<{ className?: string }> }> = {
  opener: { tone: "cyan", icon: LogIn },
  bridge: { tone: "blue", icon: GitBranch },
  reset: { tone: "muted", icon: CircleDot },
  closer: { tone: "amber", icon: LogOut },
};

/**
 * The three statuses a pad or key writes, with `StatusBadge`'s tones and an icon each (since 2026-12-03, first on the
 * pad banks): «εγκεκριμένο» a check, «BANGER» a flame, «απόφυγε» a ban sign.
 */
export const STATUS_LOOK: Record<"approved" | "weapon" | "avoid", { tone: ChipTone; icon: ComponentType<{ className?: string }> }> = {
  approved: { tone: "cyan", icon: CheckCircle2 },
  weapon: { tone: "chartreuse", icon: Flame },
  avoid: { tone: "rose", icon: Ban },
};

/** One hue per «Φωνή» value, so the three chips are told apart at a glance. */
export const VOICE_TONE: Record<VoiceValue, ChipTone> = { none: "cyan", samples: "violet", vocal: "magenta" };
