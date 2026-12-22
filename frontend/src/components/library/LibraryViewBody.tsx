import { Suspense, lazy, type ComponentType, type LazyExoticComponent } from "react";
import { ErrorBoundary } from "../ErrorBoundary";
import { LoadingLine } from "../ui/LoadingLine";
import type { LibraryViewId, LibraryViewProps } from "../../lib/libraryViews";

/** Each view's body is its page file, downloaded when the view is first shown. */
const BODY: Record<LibraryViewId, LazyExoticComponent<ComponentType<LibraryViewProps>>> = {
  lists: lazy(() => import("../../pages/ImportedLists")),
  energy: lazy(() => import("../../pages/EnergyMaps")),
  key: lazy(() => import("../../pages/KeyHarmony")),
  gaps: lazy(() => import("../../pages/CollectionGaps")),
  tags: lazy(() => import("../../pages/TagCloud")),
  phrases: lazy(() => import("../../pages/PhraseFinder")),
  families: lazy(() => import("../../pages/SoundFamilies")),
  stats: lazy(() => import("../../pages/DjStats")),
  names: lazy(() => import("../../pages/Names")),
  duplicates: lazy(() => import("../../pages/Duplicates")),
  replace: lazy(() => import("../../pages/ReplaceList")),
};

/** The view drawn in the table's place. An error in one view leaves the Library standing, and another view starts clean. */
export function LibraryViewBody({ view, ...props }: LibraryViewProps & { view: LibraryViewId }) {
  const Body = BODY[view];
  return (
    <ErrorBoundary scope="page" resetKey={view}>
      <Suspense fallback={<LoadingLine label="Φόρτωση προβολής…" className="px-6 py-5" />}>
        <Body {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
