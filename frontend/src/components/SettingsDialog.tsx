import { lazy, Suspense, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Navigate, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogOverlay, DialogPortal } from "./ui/dialog";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { resolveSettingsTarget } from "../lib/settingsSections";
import {
  isMacPlatform,
  isSettingsShortcut,
  nativeMenuOwnsShortcut,
  onNavigateRequest,
  onSettingsRequest,
  openSettings,
  SETTINGS_FALLBACK_PATH,
  SettingsTargetContext,
  toggleSettings,
} from "../lib/settingsWindow";
import { noteWindowOpen } from "../lib/openWindows";

const loadSettings = () => import("../pages/Settings");
const SettingsWindow = lazy(loadSettings);

/** The window's own search field (pages/Settings.tsx). */
const SEARCH_SELECTOR = 'input[type="search"]';

/** A first open before the chunk has arrived: the search takes the focus once the window has drawn. */
function FocusSearchOnLoad({ contentRef }: { contentRef: RefObject<HTMLDivElement | null> }) {
  useEffect(() => {
    const content = contentRef.current;
    if (content && document.activeElement === content) content.querySelector<HTMLInputElement>(SEARCH_SELECTOR)?.focus();
  }, [contentRef]);
  return null;
}

/**
 * «Ρυθμίσεις» as a modal window over whatever page is showing. Mounted once in AppShell and opened only through
 * lib/settingsWindow.ts (openSettings / toggleSettings, the shortcut, the native menu's event), so opening and closing
 * it navigates nowhere: the page behind keeps its state and scroll, and the decks, the dock and the sidebar never
 * remount. The body (pages/Settings.tsx) mounts only while the window is open. Following a link out of it (a PUSH
 * navigation) closes it; the route redirect of a direct visit to /settings is a REPLACE and leaves it open.
 */
export default function SettingsDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => { noteWindowOpen("settings", open); return () => noteWindowOpen("settings", false); }, [open]);
  const [requested, setRequested] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => onSettingsRequest(({ target, toggle }) => {
    setOpen(was => (toggle ? !was : true));
    // Without a target the window opens on the section it showed last, never back on a group it once landed on.
    setRequested(previous => target ?? resolveSettingsTarget(previous).section);
  }), []);

  // The native menu's screens (Οθόνες) route inside the app instead of reloading it (native/src-tauri/src/lib.rs).
  useEffect(() => onNavigateRequest(path => navigate(path)), [navigate]);

  // Cmd+, (Mac) / Ctrl+, opens or closes the window, in every field too. On the desktop shell's macOS and Linux
  // builds the native menu owns the key and sends the same toggle, so the page leaves it alone there.
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (!isSettingsShortcut(event, mac)) return;
      const root = document.documentElement.dataset;
      if (nativeMenuOwnsShortcut({ desktop: isDesktopRuntime(), nativeTitlebar: root.nativeTitlebar, nativeHost: root.nativeHost })) return;
      event.preventDefault();
      toggleSettings();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // A link out of the window (the Library's «Διπλότυπα» view, Λεξικό όρων) takes the user there: the window closes behind them.
  const seenKey = useRef(location.key);
  useEffect(() => {
    if (seenKey.current === location.key) return;
    seenKey.current = location.key;
    if (navigationType !== "REPLACE") setOpen(false);
  }, [location.key, navigationType]);

  // Fetch the body's code once the app has settled, so the first Cmd+, opens without a loading frame.
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadSettings().catch(() => {}); }, 4000);
    return () => window.clearTimeout(timer);
  }, []);

  const target = useMemo(() => [requested, (next: string) => setRequested(next)] as const, [requested]);

  return (
    <SettingsTargetContext.Provider value={target}>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPortal>
          <DialogOverlay />
          {/* The box spans the window under the top bar and lets clicks through to the backdrop (which closes the window);
              only the panel inside takes the pointer. Radix sets pointer-events itself, hence the inline style. */}
          <DialogPrimitive.Content
            ref={contentRef}
            aria-describedby={undefined}
            style={{ pointerEvents: "none" }}
            onOpenAutoFocus={event => {
              // The search first: Cmd+, then typing finds a setting. Before the body has loaded, the window itself.
              event.preventDefault();
              const active = document.activeElement;
              returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
              const content = contentRef.current;
              (content?.querySelector<HTMLInputElement>(SEARCH_SELECTOR) ?? content)?.focus();
            }}
            onCloseAutoFocus={event => {
              // No trigger (Radix would focus none): back to where the focus was when the window opened, if it is still there.
              event.preventDefault();
              const back = returnFocus.current;
              returnFocus.current = null;
              if (back?.isConnected) back.focus({ preventScroll: true });
            }}
            onInteractOutside={event => {
              // A toast over the window (a scan's or a backup's result) is closed or acted on, never a click outside.
              const at = event.target;
              if (at instanceof Element && at.closest("[data-sonner-toaster]")) event.preventDefault();
              // So is the walk's bubble of «Τι νέο στην 1.0» (components/TourCoach.tsx), docked over the window.
              if (at instanceof Element && at.closest("[data-tour-bubble]")) event.preventDefault();
            }}
            onEscapeKeyDown={event => {
              // Escape in a search that holds text clears it (Settings' own handler) and keeps the window open.
              const field = event.target;
              if (field instanceof HTMLInputElement && field.type === "search" && field.value) event.preventDefault();
            }}
            className="fixed inset-x-0 top-(--cm-titlebar-height) bottom-0 z-50 overflow-clip outline-none ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-200 motion-safe:data-[state=closed]:zoom-out-[0.99] motion-safe:data-[state=open]:zoom-in-[0.98] motion-safe:data-[state=open]:slide-in-from-top-1"
          >
            <Suspense
              // The same box and place as pages/Settings.tsx's outer box, so the panel grows from where it will stay.
              fallback={
                <div className="cm-settings-page flex h-full min-h-0 flex-col items-center px-4 pt-[clamp(8px,4dvh,40px)] pb-[calc(clamp(8px,4dvh,40px)+var(--cm-titlebar-height))]">
                  <div role="status" className="cm-settings-panel glass-strong backdrop-blur-[5px] pointer-events-auto h-40 w-full max-w-[720px] rounded-2xl">
                    <DialogPrimitive.Title className="sr-only">Ρυθμίσεις</DialogPrimitive.Title>
                    <span className="sr-only">Φόρτωση ρυθμίσεων…</span>
                  </div>
                </div>
              }
            >
              <FocusSearchOnLoad contentRef={contentRef} />
              <SettingsWindow />
            </Suspense>
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    </SettingsTargetContext.Provider>
  );
}

/**
 * The old page's route: a direct visit, a bookmark or an old link opens the window on its `?section=` (old ids
 * included) over the Library, so the address bar never stays on a route that draws nothing.
 */
export function SettingsRoute() {
  const [params] = useSearchParams();
  const target = params.get("section");
  useEffect(() => { openSettings(target); }, [target]);
  return <Navigate to={SETTINGS_FALLBACK_PATH} replace />;
}
