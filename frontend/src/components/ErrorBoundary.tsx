import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { APP_COMMIT, APP_VERSION } from "../lib/appInfo";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { Copy, RotateCcw, TriangleAlert } from "../lib/icons";
import { preferenceStorage } from "../lib/preferenceStorage";
import { getPref, setPref } from "../lib/prefs";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/EmptyState";

/** The text «Αντιγραφή σφάλματος» copies: enough for someone else to find the fault, nothing from the library. */
export function errorReport(error: unknown, componentStack: string | null | undefined, where: string, now = new Date()): string {
  const err = error instanceof Error ? error : new Error(String(error));
  // V8 starts the stack with «Name: message», WebKit does not; the line is printed once either way.
  const frames = (err.stack ?? "").split("\n");
  const stack = frames.slice(frames[0]?.startsWith(`${err.name}:`) ? 1 : 0).slice(0, 25).join("\n");
  const head = [
    `CrateMind ${APP_VERSION || "?"}${APP_COMMIT ? ` (${APP_COMMIT})` : ""}`,
    `Σελίδα: ${where || "?"}`,
    `Ώρα: ${now.toISOString()}`,
    ...(typeof navigator === "undefined" ? [] : [`Περιβάλλον: ${navigator.userAgent}`]),
  ];
  const body = [`${err.name}: ${err.message}`, ...(stack ? [stack] : [])];
  const components = componentStack ? [`Components:${componentStack.split("\n").slice(0, 25).join("\n")}`] : [];
  return [head.join("\n"), body.join("\n"), ...components].join("\n\n");
}

type State = { error: unknown; report: string };
type Props = {
  children: ReactNode;
  /** "page": one routed page; the shell, the decks and the dock keep running. "root": the whole window, last resort. */
  scope: "page" | "root";
  /** A page error clears when this changes (another page, another profile), so navigating away always works. */
  resetKey?: string;
  /** What stands in the place of children that broke, instead of the page's own view: «Μία οθόνη» and its parts. */
  fallback?: (report: string, retry: () => void) => ReactNode;
};

/**
 * One display error must not blank the window. Around the routed page it shows a Greek message with «Δοκίμασε ξανά»;
 * at the root it offers «Επαναφόρτωση». Without an error it renders its children as they are: it is a constant element
 * in the tree, so nothing under it (the dock, the decks) ever remounts because of it.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, report: "" };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error("Άγνωστο σφάλμα") };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    const where = typeof location === "undefined" ? "" : location.pathname;
    this.setState({ report: errorReport(error, info.componentStack, where) });
  }

  componentDidUpdate(previous: Props) {
    // The reset of an error boundary: guarded by the error and a changed key, so it renders once more and stops.
    // oxlint-disable-next-line react/no-did-update-set-state
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null, report: "" });
  }

  retry = () => this.setState({ error: null, report: "" });

  render() {
    if (!this.state.error) return this.props.children;
    const report = this.state.report || errorReport(this.state.error, null, "");
    if (this.props.fallback) return this.props.fallback(report, this.retry);
    return this.props.scope === "root"
      ? <RootErrorView report={report} />
      : <PageErrorView report={report} onRetry={this.retry} />;
  }
}

/** Copies the error text; says so in place, since the root view has no toasts. */
export function CopyReport({ report }: { report: string }) {
  const [copied, setCopied] = useState<"" | "ok" | "failed">("");
  return (
    <Button variant="outline" size="sm" onClick={() => {
      navigator.clipboard.writeText(report).then(() => setCopied("ok"), () => setCopied("failed"));
    }}>
      <Copy />{copied === "ok" ? "Αντιγράφηκε" : copied === "failed" ? "Δεν έγινε αντιγραφή: επίλεξε το κείμενο" : "Αντιγραφή σφάλματος"}
    </Button>
  );
}

/** The error text itself, folded, selectable by hand when the clipboard refuses. */
export function ReportText({ report }: { report: string }) {
  return (
    <details className="w-full max-w-2xl text-left">
      <summary className="cursor-pointer text-xs text-cm-muted">Κείμενο σφάλματος</summary>
      <pre className="mt-2 max-h-60 overflow-auto rounded-lg border border-cm-border bg-cm-bg-2/60 p-3 font-mono text-2xs whitespace-pre-wrap text-cm-muted select-text">{report}</pre>
    </details>
  );
}

export function PageErrorView({ report, onRetry, desktop = isDesktopRuntime() }: {
  report: string; onRetry: () => void;
  /** Only the desktop app has «Άνοιγμα φακέλου logs» (Settings shows it there alone). */
  desktop?: boolean;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col items-center overflow-auto px-6 py-5">
      <EmptyState icon={TriangleAlert} title="Αυτή η σελίδα σταμάτησε από σφάλμα" className="w-full max-w-2xl"
        action={<div className="flex flex-wrap justify-center gap-2">
          <Button variant="soft" size="sm" onClick={onRetry}><RotateCcw />Δοκίμασε ξανά</Button>
          <CopyReport report={report} />
        </div>}>
        <p className="max-w-md text-sm text-cm-muted">
          Τα decks, ο mixer και οι άλλες σελίδες δουλεύουν κανονικά. Αν το σφάλμα επαναλαμβάνεται, αντίγραψε το κείμενό του
          και στείλ' το{desktop ? " μαζί με το αρχείο καταγραφής (Ρυθμίσεις › Γενικά › «Άνοιγμα φακέλου logs»)" : ""}.
        </p>
      </EmptyState>
      <div className="mt-3 flex w-full justify-center"><ReportText report={report} /></div>
    </div>
  );
}

/** Out of a window that breaks again and again under «Μία οθόνη»: the choice is saved before the reload. */
async function reloadClassic() {
  setPref("design", "classic");
  await preferenceStorage.flush().catch(() => { /* the reload is still the best way out */ });
  location.reload();
}

export function RootErrorView({ report }: { report: string }) {
  return (
    <div role="alert" className="flex h-full min-h-screen flex-col items-center justify-center gap-4 bg-cm-bg px-6 py-8 text-center text-cm-text">
      <TriangleAlert className="size-8 text-cm-amber" />
      <h1 className="text-lg font-semibold">Το CrateMind σταμάτησε από σφάλμα</h1>
      <p className="max-w-md text-sm text-cm-muted">
        Η συλλογή σου δεν επηρεάζεται. Με την επαναφόρτωση το παράθυρο ξεκινά από την αρχή· αν τα decks είχαν κομμάτια,
        θα σου προτείνει να τα επαναφέρει. Αν το σφάλμα επαναλαμβάνεται, αντίγραψε το κείμενό του και στείλ' το.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="soft" size="sm" onClick={() => location.reload()}><RotateCcw />Επαναφόρτωση</Button>
        {getPref("design") === "one" && <Button variant="outline" size="sm" onClick={() => void reloadClassic()}><RotateCcw />Επαναφόρτωση με τον κλασικό σχεδιασμό</Button>}
        <CopyReport report={report} />
      </div>
      <ReportText report={report} />
    </div>
  );
}
