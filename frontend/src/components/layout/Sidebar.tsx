import { useEffect, useLayoutEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { isMacPlatform } from "../../lib/settingsWindow";
import { isNavBarShortcut, toggleNavBar, useNavBarHidden } from "../../lib/navBarState";
import { NAV_BAR_BOTTOM_CLEARANCE, navPlacement, type NavPlacement } from "../../lib/navBar";
import NavBar from "./NavBar";
import { useCapabilities, visibleNavGroups } from "../../lib/capabilities";
import { usePref } from "../../lib/prefs";
import { menuScreens, useNativeMenuScreens } from "../../lib/nativeMenu";
import { toolsHeading } from "../../lib/profileCopy";
import { energyMapTitle } from "../../lib/energyMapAxes";
import { cn } from "../../lib/cn";
import MetallicPaint from "../ui/MetallicPaint";
import { useTheme } from "../../lib/theme";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import {
  AudioWaveform,
  BarChart3,
  Boxes,
  CloudDownload,
  FileAudio,
  GitBranch,
  Hash,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListMusic,
  SettingsIcon,
  ShieldCheck,
  SlidersHorizontal,
  Tags,
  Pencil,
} from "../../lib/icons";

type SubItem = { to: string; label: string; short: string; icon: typeof LayoutDashboard };
type Item = {
  to: string;
  label: string;
  short: string; // the one-word caption under the icon in the bar (NavBar)
  icon: typeof LayoutDashboard;
  subItems?: SubItem[];
};
type Group = { heading?: string; tools?: boolean; items: Item[] }; // `tools`: heading follows the profile

const GROUPS: Group[] = [
  { items: [{ to: "/dashboard", label: "Πίνακας", short: "Πίνακας", icon: LayoutDashboard }] },
  {
    heading: "Συλλογή",
    items: [
      { to: "/library", label: "Αρχεία", short: "Αρχεία", icon: FileAudio },
      {
        to: "/collections",
        label: "Πηγές",
        short: "Πηγές",
        icon: CloudDownload,
        subItems: [
          { to: "/provenance", label: "Προέλευση λιστών", short: "Προέλευση", icon: GitBranch },
          { to: "/recovery", label: "Πληρότητα & ανάκτηση", short: "Ανάκτηση", icon: ShieldCheck },
          { to: "/canonical", label: "Μεταδεδομένα & καλλιτέχνες", short: "Metadata", icon: SlidersHorizontal },
          { to: "/unified", label: "Ενοποιημένη συλλογή", short: "Ενοποίηση", icon: Layers },
        ],
      },
    ],
  },
  {
    heading: "Εργαλεία DJ",
    tools: true,
    items: [
      { to: "/tag", label: "Χαρακτηρισμός tracks", short: "Tagging", icon: Tags },
      { to: "/sets", label: "Χτίσιμο set", short: "Sets", icon: ListMusic },
      { to: "/energy-maps", label: "Energy Maps", short: "Energy", icon: BarChart3 },
      { to: "/key-harmony", label: "Key & Harmony", short: "Key", icon: KeyRound },
      { to: "/tag-cloud", label: "Tag Cloud", short: "Tags", icon: Hash },
      { to: "/phrase-finder", label: "Phrase Finder", short: "Phrases", icon: AudioWaveform },
    ],
  },
  {
    heading: "Διαχείριση",
    items: [
      { to: "/duplicates", label: "Διπλότυπα", short: "Διπλότυπα", icon: Boxes },
      { to: "/names", label: "Καθαρισμός ονομάτων", short: "Ονόματα", icon: Pencil },
      { to: "/settings", label: "Ρυθμίσεις", short: "Ρυθμίσεις", icon: SettingsIcon },
    ],
  },
];

const openPalette = () => window.dispatchEvent(new Event("cm:palette"));

/** The logo symbol. Swap the file at this path for a new export; no other change is needed. */
// Vector symbol (hand-redrawn ink paths); "/logo-mark.png" is the earlier raster silhouette.
const LOGO_MARK_SRC = "/logo-mark.svg";

/** Full-colour art, framed to the SVG's 1000x1000 viewBox (see public/logo-color.png). */
const LOGO_COLOR_SRC = "/logo-color.png";

/**
 * Logo symbol: the full-colour art underneath, the Metallic Paint mark (React Bits "prism"
 * preset) blended on top. MetallicPaint fits the square image to the box height and scales it
 * by `scale`, so the colour layer is a centred square of height 92% to coincide with the metal.
 * Dark: `screen` (the shader's dark-blue stripes leave the colour alone, its near-white stripes
 * add highlights). Light: `multiply` (white stripes keep the colour, dark stripes shade it).
 * `dpr` caps the metal canvas's pixel ratio (MetallicPaint's default 1.5); the About window's large mark asks for 2.
 */
export function BrandMark({ dpr }: { dpr?: number } = {}) {
  const [theme] = useTheme();
  const light = theme === "light";
  const layer = "pointer-events-none absolute left-1/2 top-1/2 aspect-square h-[92%] max-w-none -translate-x-1/2 -translate-y-1/2 select-none";
  return (
    <div className="relative isolate h-full w-full">
      {/* The glow: a blurred copy in a box 15% larger on every side, faded to nothing at that box's edge, so it never ends in a
          straight line, neither at the mark's own box nor at a sidebar edge (in the 232 px sidebar the 160 px mark's glow box
          stays 12 px inside). */}
      <div aria-hidden="true" className="pointer-events-none absolute -inset-[15%] [mask-image:radial-gradient(closest-side,black_62%,transparent)]">
        <img src={LOGO_COLOR_SRC} alt="" draggable={false} className="absolute left-1/2 top-1/2 aspect-square h-[71%] max-w-none -translate-x-1/2 -translate-y-1/2 select-none opacity-40 blur-md" />
      </div>
      <img src={LOGO_COLOR_SRC} alt="" draggable={false} aria-hidden="true" className={cn(layer, light ? "opacity-75" : "opacity-70")} />
      <div className={cn("absolute inset-0", light ? "opacity-90 mix-blend-multiply" : "opacity-90 mix-blend-screen")}>
        <MetallicPaint
          imageSrc={LOGO_MARK_SRC}
          color="#9cc4ff"
          dispersion={1}
          density={6}
          softness={0.8}
          distortion={0.4}
          edgeBend={0.4}
          angle={0}
          scale={0.92} // 92% of the box height, like the colour layers' h-[92%]
          lightMode={light}
          dpr={dpr}
        />
      </div>
    </div>
  );
}

/** «Πηγές» and its four pages: while one of them is open, the four stand after «Πηγές» in the bar. */
const COLLECTION_ROUTES = ["/collections", "/provenance", "/recovery", "/canonical", "/unified"];

/**
 * The app's navigation: the bar of icons with captions (NavBar), where Settings › «Εμφάνιση» puts it. The file keeps
 * its name from the full sidebar it replaced on 2026-12-03 (the owner's choice: only the bar remains). `onPlacement`
 * hears where the bar stands (lib/navBar.ts): whether it leaves the left column to a page's left panel, and the room
 * the shell keeps for a pinned bar.
 */
export default function Sidebar({ onPlacement }: { onPlacement?: (placement: NavPlacement) => void } = {}) {
  const location = useLocation();
  const capabilities = useCapabilities();
  const [profile] = usePref("libraryProfile");
  const groups = visibleNavGroups(GROUPS, capabilities, profile).map(group =>
    group.tools ? {
      ...group,
      heading: toolsHeading(profile),
      items: group.items.map(item => item.to === "/energy-maps" ? { ...item, label: energyMapTitle(profile), short: profile === "therapy" ? "Συναίσθημα" : item.short } : item),
    } : group);
  // The macOS «Οθόνες» menu offers the same pages, under the same names (lib/nativeMenu.ts).
  useNativeMenuScreens(menuScreens(groups));

  // One flag shows and hides the bar (lib/navBarState.ts): the top bar's button, Cmd+B and Set Builder's «Εστίαση στο set».
  const hidden = useNavBarHidden();
  const mac = isMacPlatform();

  // Cmd+B (Mac) / Ctrl+B shows and hides it, in text fields too: the app has no rich text, so no field wants the key for
  // bold. No native menu item owns it (native/src-tauri/src/lib.rs), so the page handles it in every host. Not while a dialog
  // or menu is open (Settings included): a floating bar would paint over the modal's backdrop and take its clicks.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isNavBarShortcut(event, mac) || hasOpenSurface()) return;
      event.preventDefault();
      toggleNavBar();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mac]);

  const [navPosition] = usePref("navBarPosition");
  const [navAutoHide] = usePref("navBarAutoHide");
  const placement = useMemo(() => navPlacement(hidden, navPosition, navAutoHide), [hidden, navPosition, navAutoHide]);
  // Before the first paint, so a page's left panel never starts in the wrong column and the shell's room is right at once.
  useLayoutEffect(() => { onPlacement?.(placement); }, [placement, onPlacement]);
  // The pinned bottom bar covers the bottom of the page: scroll lists that run under it pad by this much.
  const island = placement.kind === "island";
  useEffect(() => {
    if (!island) return;
    const root = document.documentElement.style;
    root.setProperty("--cm-dock-clearance", NAV_BAR_BOTTOM_CLEARANCE);
    return () => { root.removeProperty("--cm-dock-clearance"); };
  }, [island]);
  if (hidden) return null;

  const inCollections = COLLECTION_ROUTES.some(route => location.pathname === route || location.pathname.startsWith(`${route}/`));
  const barGroups = groups.map(group => ({ items: group.items.flatMap(item => (inCollections && item.subItems ? [item, ...item.subItems] : [item])) }));
  return <NavBar groups={barGroups} position={navPosition} autoHide={navAutoHide} onSearch={openPalette} logo={<BrandMark />} />;
}
