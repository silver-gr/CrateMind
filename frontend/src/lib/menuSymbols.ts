/**
 * The app's icons as the Mac menu bar draws them: each glyph of lib/icons.ts that a menu bar entry can carry, and the SF
 * Symbol that stands for it (the system's own glyphs: they take the menu's ink, its highlight and its size by themselves).
 * An icon left out here shows no icon; `tests/nativeMenu.test.tsx` names any that a menu uses. The names are checked against
 * the system by `mac_menu.rs`, which reads this file: keep one `[Icon, "name"]` pair per line.
 */
import {
  AppWindow, ArrowLeftRight, AudioWaveform, Ban, BookOpen, ChartLine, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, CircleDot, ClipboardCheck,
  CloudDownload, Clusters, Copy, Crosshair, Disc3, DoubleTempo, Eject, FileAudio, Flag, Folder, FolderOpen, Gauge, GitBranch, HalfTempo, Headphones, Heart,
  HistoryIcon, Hourglass, ImageIcon, Info, Keyboard, Layers, LayoutDashboard, LayoutNavbar, Lightbulb, Link2, ListCheck, ListMusic, LiveSignal, Lock,
  MapPin, MessageQuestion, Monitor, Moon, Movie, Music2, PanelLeft, PanelRight, Pause, Piano, Play, Plus, Puzzle, Repeat, Replace, RotateCcw, Scan,
  Search, SettingsIcon, ShieldCheck, SkipBack, SkipForward, SlidersHorizontal, Spiral, SplitView, StopSquare, Sun, Tags, TextSpellcheck, UserRound, X,
  Zap, Zzz,
  type AppIcon,
} from "./icons";

const PAIRS: readonly (readonly [AppIcon, string])[] = [
  [AppWindow, "macwindow.on.rectangle"],
  [ArrowLeftRight, "arrow.left.arrow.right"],
  [AudioWaveform, "waveform"],
  [Ban, "nosign"],
  [BookOpen, "book"],
  [ChartLine, "chart.xyaxis.line"],
  [CheckCircle2, "checkmark.circle"],
  [ChevronLeft, "chevron.left"],
  [ChevronRight, "chevron.right"],
  [CircleDashed, "circle.dashed"],
  [CircleDot, "record.circle"],
  [ClipboardCheck, "checklist"],
  [CloudDownload, "icloud.and.arrow.down"],
  [Clusters, "circle.hexagongrid"],
  [Copy, "doc.on.doc"],
  [Crosshair, "scope"],
  [Disc3, "opticaldisc"],
  [DoubleTempo, "multiply"],
  [Eject, "eject"],
  [FileAudio, "music.quarternote.3"],
  [Flag, "flag"],
  [Folder, "folder"],
  [FolderOpen, "folder.fill"],
  [Gauge, "gauge.with.needle"],
  [GitBranch, "arrow.triangle.branch"],
  [HalfTempo, "divide"],
  [Headphones, "headphones"],
  [Heart, "heart"],
  [HistoryIcon, "clock.arrow.circlepath"],
  [Hourglass, "hourglass"],
  [ImageIcon, "photo"],
  [Info, "info.circle"],
  [Keyboard, "keyboard"],
  [Layers, "square.stack.3d.up"],
  [LayoutDashboard, "square.grid.2x2"],
  [LayoutNavbar, "rectangle.topthird.inset.filled"],
  [Lightbulb, "lightbulb"],
  [Link2, "link"],
  [ListCheck, "checklist.checked"],
  [ListMusic, "music.note.list"],
  [LiveSignal, "dot.radiowaves.left.and.right"],
  [Lock, "lock"],
  [MapPin, "mappin.and.ellipse"],
  [MessageQuestion, "questionmark.bubble"],
  [Monitor, "display"],
  [Moon, "moon"],
  [Movie, "film"],
  [Music2, "music.note"],
  [PanelLeft, "sidebar.left"],
  [PanelRight, "sidebar.right"],
  [Pause, "pause"],
  [Piano, "pianokeys"],
  [Play, "play"],
  [Plus, "plus"],
  [Puzzle, "puzzlepiece"],
  [Repeat, "repeat"],
  [Replace, "arrow.triangle.2.circlepath"],
  [RotateCcw, "arrow.counterclockwise"],
  [Scan, "arrow.clockwise"],
  [Search, "magnifyingglass"],
  [SettingsIcon, "gearshape"],
  [ShieldCheck, "checkmark.shield"],
  [SkipBack, "backward.end"],
  [SkipForward, "forward.end"],
  [SlidersHorizontal, "slider.horizontal.3"],
  [Spiral, "hurricane"],
  [SplitView, "rectangle.split.2x1"],
  [StopSquare, "stop"],
  [Sun, "sun.max"],
  [Tags, "tag"],
  [TextSpellcheck, "textformat.abc.dottedunderline"],
  [UserRound, "person"],
  [X, "xmark"],
  [Zap, "bolt"],
  [Zzz, "zzz"],
];

/** Seconds of a jump and the symbol with its number, for which the app's own pack has no glyph. */
const SEEK_PAIRS: readonly (readonly [number, string])[] = [
  [-30, "gobackward.30"],
  [-5, "gobackward.5"],
  [5, "goforward.5"],
  [30, "goforward.30"],
];

export const seekSymbol = (seconds: number): string | undefined => SEEK_PAIRS.find(([s]) => s === seconds)?.[1];

const SYMBOLS: ReadonlyMap<AppIcon, string> = new Map(PAIRS);

export const menuSymbol = (icon: AppIcon | undefined): string | undefined => (icon ? SYMBOLS.get(icon) : undefined);
