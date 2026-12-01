import type { ComponentType } from "react";
import { CircleDot, GitBranch, LogIn, LogOut } from "./icons";
import type { ChipTone } from "./queryChips";
import type { RoleValue, VoiceValue } from "./tasteProfile";

/** A set role's colour and icon, one copy for every place that shows a role: «Χαρακτηρισμός tracks», the inspector, the set rows. */
export const ROLE_LOOK: Record<RoleValue, { tone: ChipTone; icon: ComponentType<{ className?: string }> }> = {
  opener: { tone: "cyan", icon: LogIn },
  bridge: { tone: "blue", icon: GitBranch },
  reset: { tone: "muted", icon: CircleDot },
  closer: { tone: "amber", icon: LogOut },
};

/** One hue per «Φωνή» value, so the three chips are told apart at a glance. */
export const VOICE_TONE: Record<VoiceValue, ChipTone> = { none: "cyan", samples: "violet", vocal: "magenta" };
