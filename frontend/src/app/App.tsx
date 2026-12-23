import { lazy, Suspense, useEffect } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { CapabilitiesProvider, canAccessRoute, useCapabilities, viewAliasHref } from "../lib/capabilities";
import AppShell from "../components/layout/AppShell";
import { PageTransition } from "../components/ui/PageTransition";
import { FirstRun } from "../components/FirstRun";
import { ProfileChooser } from "../components/ProfileChooser";
import { SettingsRoute } from "../components/SettingsDialog";
import GlossaryRoute from "../pages/Glossary";
import ReleaseHistoryRoute from "../pages/Changelog";
import { useClassicReturn, useDesign } from "../lib/design";
import { useFirstRunOpen } from "../lib/firstRun";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { usePref } from "../lib/prefs";
import { CHANGELOG_PATH } from "../lib/appInfo";
import type { LibraryViewId } from "../lib/libraryViews";
import { parsePrepSource, PREP_PATH } from "../lib/prepQueue";
import { openPrep } from "../lib/prepWindow";

const CollectionProvenance = lazy(() => import("../pages/CollectionProvenance"));
const Recovery = lazy(() => import("../pages/Recovery"));
const Collections = lazy(() => import("../pages/Collections"));
const CanonicalMetadata = lazy(() => import("../pages/CanonicalMetadata"));
const UnifiedLibrary = lazy(() => import("../pages/UnifiedLibrary"));
const WherePlaces = lazy(() => import("../pages/WherePlaces"));
const LiveLists = lazy(() => import("../pages/LiveLists"));
const Library = lazy(() => import("../pages/Library"));
const SetBuilder = lazy(() => import("../pages/SetBuilder"));
const TaggingQueue = lazy(() => import("../pages/TaggingQueue"));
const Artists = lazy(() => import("../pages/Artists"));
const PlayHistory = lazy(() => import("../pages/PlayHistory"));

/**
 * The old address of a screen that is now a view of «Αρχεία» redirects to the view (`viewAliasHref`), still behind
 * `canAccessRoute` on the old path. The command palette and the Mac «Οθόνες» menu still point at these addresses.
 */
function ViewAlias({ id }: { id: LibraryViewId }) {
  return <Navigate to={viewAliasHref(id, useLocation().search)} replace />;
}

function PrepRoute() {
  const { search } = useLocation();
  useEffect(() => { openPrep(parsePrepSource(search)); }, [search]);
  return <Navigate to="/library" replace />;
}

function AppContent() {
  const location = useLocation();
  const capabilities = useCapabilities();
  const [profile] = usePref("libraryProfile");
  const [profileChosen] = usePref("profileChosen");
  // The first-run step («Πρόσθεσε τη μουσική σου») takes the pages' place while it is open (lib/firstRun.ts).
  const firstRun = useFirstRunOpen();
  // «Μία οθόνη» has no routed page; on the way back the page mounts once its own address stands again (lib/design.ts).
  const one = useDesign() === "one";
  const returning = useClassicReturn(one);
  // The routed subtree remounts on a profile switch (label helpers read the pref per call).
  // AppShell is never keyed: it holds the deck dock and its players, so playback survives the switch.
  return (
    <AppShell>
      {/* A display error inside the page stays inside it: the shell, the dock and its decks keep running and playing. */}
      <ErrorBoundary scope="page" resetKey={`${profile}:${location.pathname}`}>
      {!profileChosen ? <ProfileChooser /> : firstRun ? <FirstRun /> : one || returning ? null : <PageTransition key={`${profile}:${location.pathname}`}>
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Φόρτωση...</div>}>
          {canAccessRoute(capabilities, location.pathname, profile) ? <Routes location={location}>
            <Route path="/" element={<Navigate to="/library" replace />} />
            <Route path="/dashboard" element={<Navigate to="/library?drawer=status" replace />} />
            <Route path="/provenance" element={<CollectionProvenance />} />
            <Route path="/recovery" element={<Recovery />} />
            <Route path="/collections" element={<Collections />} />
            <Route path="/canonical" element={<CanonicalMetadata />} />
            <Route path="/unified" element={<UnifiedLibrary />} />
            <Route path="/where" element={<WherePlaces />} />
            <Route path="/live" element={<LiveLists />} />
            <Route path="/library" element={<Library />} />
            <Route path="/artists" element={<Artists />} />
            <Route path="/crates" element={<Navigate to="/library?tab=crates" replace />} />
            <Route path="/playlists" element={<Navigate to="/library?tab=sets" replace />} />
            <Route path="/smart-folders" element={<Navigate to="/library" replace />} />
            <Route path="/tag" element={<TaggingQueue />} />
            <Route path="/sets" element={<SetBuilder />} />
            <Route path="/history" element={<PlayHistory />} />
            <Route path="/flow" element={<Navigate to="/library" replace />} />
            <Route path="/energy-maps" element={<ViewAlias id="energy" />} />
            <Route path="/key-harmony" element={<ViewAlias id="key" />} />
            <Route path="/collection-gaps" element={<ViewAlias id="gaps" />} />
            <Route path="/tag-cloud" element={<ViewAlias id="tags" />} />
            <Route path="/phrase-finder" element={<ViewAlias id="phrases" />} />
            <Route path="/duplicates" element={<ViewAlias id="duplicates" />} />
            <Route path="/lists" element={<ViewAlias id="lists" />} />
            <Route path="/replace-list" element={<ViewAlias id="replace" />} />
            <Route path="/sound-families" element={<ViewAlias id="families" />} />
            <Route path="/dj-stats" element={<ViewAlias id="stats" />} />
            <Route path="/settings" element={<SettingsRoute />} />
            <Route path="/glossary" element={<GlossaryRoute />} />
            <Route path={CHANGELOG_PATH} element={<ReleaseHistoryRoute />} />
            <Route path={PREP_PATH} element={<PrepRoute />} />
            <Route path="/names" element={<ViewAlias id="names" />} />
          </Routes> : (
            <div className="p-6 text-sm text-cm-text">
              <p>Αυτή η σελίδα δεν είναι διαθέσιμη σε αυτό το προφίλ ή σε αυτή την εγκατάσταση.</p>
              <Link to="/library" className="mt-3 inline-block text-cm-cyan">Άνοιγμα των Αρχείων</Link>
            </div>
          )}
        </Suspense>
      </PageTransition>}
      </ErrorBoundary>
    </AppShell>
  );
}

export default function App() {
  return <CapabilitiesProvider><AppContent /></CapabilitiesProvider>;
}
