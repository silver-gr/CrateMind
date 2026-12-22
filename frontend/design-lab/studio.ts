import type { Track } from "@/lib/types";
import { libraryViews } from "@/lib/libraryViews";
import {
  Activity,
  ArrowUpDown,
  ListNumbers,
  Movie,
  Spline,
  ArrowLeftRight,
  AudioWaveform,
  BookOpen,
  Boxes,
  Checklist,
  ClipboardCheck,
  Compass,
  Database,
  Disc3,
  Download,
  FolderOpen,
  HardDrive,
  HistoryIcon,
  Info,
  Keyboard,
  Layers,
  LibraryIcon,
  Link2,
  ListCheck,
  ListMusic,
  LiveSignal,
  MapPin,
  Radio,
  Restore,
  Scan,
  SettingsIcon,
  ShieldCheck,
  Signpost,
  Spiral,
  Upload,
  UserRound,
  Waypoints,
  type AppIcon,
} from "@/lib/icons";

export type StudioProps = {
  screen: string;
  tracks: Track[];
  selected: Track;
  current: Track;
  playing: boolean;
  time: number;
  select: (track: Track) => void;
  play: (track: Track, seconds?: number) => void;
  seek: (seconds: number) => void;
  toggle: () => void;
  go: (screen: string) => void;
  browse: (query: string) => void;
  add: (track: Track) => void;
  setTracks: Track[];
  setTitle: string;
  renameSet: (name: string) => void;
  lists: { title: string; ids: number[] }[];
  activeSet: number;
  prepared: number[];
  markReady: (id: number) => void;
  openSet: (index: number) => void;
  createSet: (title: string, tracks: Track[]) => void;
  arrange: (tracks: Track[]) => void;
  update: (track: Track) => void;
};

type Area = "plans" | "library" | "performance" | "discovery" | "collection" | "system";
function page(id: string, title: string, icon: AppIcon, area: Area, short = title) {
  return { id, title, icon, area, short };
}
const views = [...libraryViews("dj"), ...libraryViews("therapy").filter((view) => view.id === "tags")];
const libraryPages = (ids: string[]) =>
  ids.map((id) => {
    const view = views.find((v) => v.id === id)!;
    return page(id, view.label, view.icon, "discovery", view.short);
  });

// Aliases and drawers have a single destination. Capability-specific pages can be previewed side by side.
export const sections = [
  {
    title: "Συλλογή",
    pages: [
      page("library", "Αρχεία", LibraryIcon, "library"),
      page("artists", "Καλλιτέχνες", UserRound, "collection"),
      page("crates", "Crates", Boxes, "library"),
      page("history", "Ιστορικό ακρόασης", HistoryIcon, "collection", "Ιστορικό"),
      page("continue", "Συνέχεια", Disc3, "collection"),
      page("status", "Κατάσταση συλλογής", Activity, "collection", "Κατάσταση"),
      page("playlists", "Διαχείριση sets", ListNumbers, "plans", "Τα sets μου"),
      page("import", "Εισαγωγή λίστας", Upload, "library"),
    ],
  },
  {
    title: "Προετοιμασία",
    pages: [
      page("tag", "Αξιολόγηση", ClipboardCheck, "performance"),
      page("prep", "Γρήγορη προετοιμασία", ListCheck, "performance", "Γρήγορος έλεγχος"),
      page("flow", "Επόμενο κομμάτι", Compass, "library"),
      page("sets", "Χτίσιμο set", ListMusic, "performance"),
      page("autoset", "Αυτόματο set", Spline, "plans"),
      page("order", "Βελτίωση σειράς", ArrowUpDown, "plans"),
      page("transition", "Επεξεργασία μετάβασης", ArrowLeftRight, "performance", "Μετάβαση"),
      page("gig", "Προετοιμασία gig", Checklist, "performance"),
      page("export", "Εξαγωγή set", Download, "library"),
    ],
  },
  { title: "Ανακάλυψη", pages: libraryPages(["lists", "energy", "key", "phrases", "families", "tags", "stats", "gaps"]) },
  {
    title: "Ζωντανή μίξη",
    pages: [
      page("decks", "Decks και mixer", AudioWaveform, "performance"),
      page("automix", "Αυτόματη μίξη", Waypoints, "performance"),
      page("recording", "Εγγραφή set", Radio, "performance"),
      page("video", "Πακέτο για YouTube", Movie, "plans", "Βίντεο set"),
      page("visuals", "Οπτικά", Spiral, "performance"),
    ],
  },
  {
    title: "Οργάνωση",
    pages: [
      ...libraryPages(["names", "duplicates", "replace"]),
      page("analysis", "Ανάλυση κομματιών", Scan, "system", "Ανάλυση"),
      page("collections", "Πηγές", Database, "collection"),
      page("where", "Πού το έχω", MapPin, "collection", "Πού"),
      page("live", "Ζωντανές λίστες", LiveSignal, "collection", "Ζωντανές"),
      page("unified", "Ενιαία συλλογή", Layers, "collection"),
      page("canonical", "Ενιαία metadata", Link2, "collection"),
      page("provenance", "Προέλευση", ShieldCheck, "collection"),
      page("recovery", "Ανάκτηση", Restore, "collection"),
    ],
  },
  {
    title: "Εφαρμογή",
    pages: [
      page("settings", "Ρυθμίσεις", SettingsIcon, "system"),
      page("backups", "Αντίγραφα ασφαλείας", HardDrive, "system", "Αντίγραφα"),
      page("profile", "Προφίλ χρήσης", UserRound, "system"),
      page("first-run", "Πρόσθεσε μουσική", FolderOpen, "system"),
      page("guide", "Πρώτα βήματα", Signpost, "system"),
      page("shortcuts", "Συντομεύσεις", Keyboard, "system"),
      page("glossary", "Λεξικό όρων", BookOpen, "system"),
      page("changelog", "Ιστορικό εκδόσεων", HistoryIcon, "system"),
      page("about", "Σχετικά με το CrateMind", Info, "system", "Σχετικά"),
    ],
  },
];

export const screens = sections.flatMap((section) => section.pages);
export const screenById = (id: string) => screens.find((s) => s.id === id);
