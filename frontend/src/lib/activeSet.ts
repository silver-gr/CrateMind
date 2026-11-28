// The Library's «Ενεργό set», mirrored for code outside that page (the controller's set pad). The Library writes it
// while it is mounted; its last choice stays after it unmounts.
export type ActiveSet = { id: number; title: string };
let active: ActiveSet | null = null;
export const getActiveSet = (): ActiveSet | null => active;
export const setActiveSet = (next: ActiveSet | null) => { active = next; };
