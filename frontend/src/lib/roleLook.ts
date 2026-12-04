import type { ComponentType } from "react";
import { Ban, CheckCircle2, CircleDashed, CircleDot, Flame, Flask, GitBranch, LogIn, LogOut, Zzz } from "./icons";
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
 * Every status with `StatusBadge`'s tone and an icon. The three a pad or key writes are the design canvas's (since
 * 2026-12-03, first on the pad banks): «εγκεκριμένο» a check, «BANGER» a flame, «απόφυγε» a ban sign. The other three
 * joined for the track menu's «Κατάσταση» list (2026-12-04; my picks, not the canvas's): «άγνωστο» a dashed circle (not
 * judged yet), «δοκιμή» a flask, «αποσυρμένο» a «zzz» (resting for now).
 */
export const STATUS_LOOK: Record<"unknown" | "testing" | "approved" | "weapon" | "retired" | "avoid", { tone: ChipTone; icon: typeof Ban }> = {
  unknown: { tone: "muted", icon: CircleDashed },
  testing: { tone: "blue", icon: Flask },
  approved: { tone: "cyan", icon: CheckCircle2 },
  weapon: { tone: "chartreuse", icon: Flame },
  retired: { tone: "muted", icon: Zzz },
  avoid: { tone: "rose", icon: Ban },
};

/** One hue per «Φωνή» value, so the three chips are told apart at a glance. */
export const VOICE_TONE: Record<VoiceValue, ChipTone> = { none: "cyan", samples: "violet", vocal: "magenta" };
