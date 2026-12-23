import { lazy, Suspense } from "react";
import { useLocation } from "react-router-dom";
import { setDesign } from "../../lib/design";
import { ChevronLeft, RotateCcw, TriangleAlert } from "../../lib/icons";
import { CopyReport, ErrorBoundary, ReportText } from "../ErrorBoundary";
import { Button } from "../ui/button";
import { LoadingLine } from "../ui/LoadingLine";

// The only file outside src/one/ that names that folder: without this line and the shell's, today's app is whole.
const OneScreen = lazy(() => import("../../one/OneScreen"));

/** «Μία οθόνη» in the shell, beside the hidden grid. If it breaks, or its code does not come, the decks go on in there. */
export default function OneMount() {
  const { pathname, search } = useLocation();
  return (
    <ErrorBoundary scope="page" resetKey={pathname + search} fallback={(report, retry) => <OneBroken report={report} retry={retry} />}>
      <Suspense fallback={<div className="relative z-10 min-h-0 flex-1 bg-cm-bg"><LoadingLine className="justify-start px-6" /></div>}>
        <OneScreen />
      </Suspense>
    </ErrorBoundary>
  );
}

/** The way back works here whatever runs. Laid out from the left in whole pixels: nothing is centred by half. */
export function OneBroken({ report, retry }: { report: string; retry: () => void }) {
  return (
    <div role="alert" className="relative z-10 min-h-0 flex-1 overflow-auto bg-cm-bg px-6 py-20">
      <div className="ml-[max(0px,round(down,(100%_-_640px)_/_2,1px))] flex max-w-160 flex-col gap-3">
        <TriangleAlert className="size-6 text-cm-amber" />
        <h1 className="text-lg font-semibold text-cm-text">Η «Μία οθόνη» σταμάτησε από σφάλμα</h1>
        <p className="text-sm text-cm-muted">Τα decks και ο mixer συνεχίζουν. Στον κλασικό σχεδιασμό τα βρίσκεις όπως ήταν.</p>
        <div className="my-2 flex flex-wrap gap-2">
          <Button variant="soft" size="sm" className="w-46 justify-start" onClick={() => { setDesign("classic", { force: true }); }}><ChevronLeft />Πίσω στον κλασικό</Button>
          <Button variant="outline" size="sm" className="w-40 justify-start" onClick={retry}><RotateCcw />Δοκίμασε ξανά</Button>
          <CopyReport report={report} />
        </div>
        <ReportText report={report} />
      </div>
    </div>
  );
}
