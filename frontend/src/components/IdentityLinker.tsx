import { useEffect, useRef, useState } from "react";
import { hasProviderWorkflows, useCapabilities } from "../lib/capabilities";
import { mayChangeIdentity, mayOfferLink } from "../lib/desktopRuntime";
import { API_UNREACHABLE, identityConflictLabel, identityReasonLabel, translateApiError } from "../lib/labels";
import { PROVIDER_LABELS } from "../lib/providers";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";

type Source = {
  id: string;
  service: string;
  title: string;
  artist: string;
  /** The record's own artist (a search row's `artist` is the shown one, which can be empty). */
  source_artist?: string | null;
  recording_id: string;
  duration_ms: number | null;
  path?: string;
  isrc?: string | null;
  versions: string[];
  asset?: { playable: boolean; audio_url: string };
};
type MetadataChoice = {
  recording_id: string;
  title: string;
  artist: string;
  state: string;
  version?: string;
  release?: string;
  credits?: { name: string; role: string }[];
};
type Comparison = {
  left_id: string;
  right_id: string;
  token: string;
  groups: Source[][];
  hard_blocks: string[];
  hard_block_details?: { conflict: string; left_id?: string; right_id?: string }[];
  automatic_reasons: string[];
  metadata_choices: MetadataChoice[];
  recommended_metadata_id?: string | null;
  isrc_override?: { allowed: boolean };
};
type Suggestion = { other_id: string; other_title: string; other_artist: string; other_service: string; score: number };
const sources: Record<string, string> = { local: "Τοπικό αρχείο", ...PROVIDER_LABELS };
/** How many of the record's own candidates the dialog offers before a search. */
const SUGGESTIONS = 8;
const named = (artist: string | null | undefined, title: string) => `${artist && artist !== "null" ? artist : "Άγνωστος καλλιτέχνης"} — ${title}`;

async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/identity/" + path, {
      signal,
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    throw (error as Error).name === "AbortError" ? error : new Error(API_UNREACHABLE);
  }
  const data = await response.json().catch(() => ({}));
  // The backend's refusals are partly English: known ones map to Greek, Greek ones pass through.
  if (!response.ok) throw new Error(translateApiError(response.status, typeof data.detail === "string" ? data.detail : ""));
  return data;
}

export function IdentityLinker({
  entityId,
  entityService,
  targetId,
  targetService,
  onChanged,
}: {
  entityId: string;
  entityService?: string;
  targetId?: string;
  targetService?: string;
  onChanged: () => void;
}) {
  const providerWorkflows = hasProviderWorkflows(useCapabilities());
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Source[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [preferred, setPreferred] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [comparing, setComparing] = useState(false);
  const comparisonRequest = useRef(0);

  useEffect(() => {
    if (!open || comparison || comparing || targetId) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      request<{ items: Source[] }>(
        "items?" +
          new URLSearchParams({ q: query, mode: "recordings", service: "", limit: "30" }),
        undefined,
        abort.signal,
      )
        .then((result) => setRows(result.items))
        .catch((e) => {
          if (e.name !== "AbortError") setError(e.message);
        });
    }, 200);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [query, open, comparison, comparing, targetId]);

  // The record's own candidates, best first: what the dialog offers before anything is typed.
  useEffect(() => {
    if (!open || targetId) return;
    const abort = new AbortController();
    request<{ candidates: Suggestion[]; representations: { id: string }[] }>("item?" + new URLSearchParams({ id: entityId }), undefined, abort.signal)
      .then((detail) => {
        const linked = new Set(detail.representations.map((r) => r.id));
        setSuggestions(detail.candidates.filter((c) => !linked.has(c.other_id)));
      })
      .catch(() => setSuggestions([])); // the search below still works without them
    return () => abort.abort();
  }, [open, targetId, entityId]);

  async function compare(id: string) {
    const sequence = ++comparisonRequest.current;
    setError("");
    setComparison(null);
    setOverrideReason("");
    setComparing(true);
    try {
      const result = await request<Comparison>("compare-identity?" + new URLSearchParams({ left_id: entityId, right_id: id }));
      if (sequence !== comparisonRequest.current) return;
      setComparison(result);
      setPreferred(result.recommended_metadata_id || "");
    } catch (e) {
      if (sequence === comparisonRequest.current) setError((e as Error).message);
    } finally {
      if (sequence === comparisonRequest.current) setComparing(false);
    }
  }

  function changeOpen(next: boolean) {
    if (!next) {
      comparisonRequest.current++;
      setComparing(false);
    }
    setOpen(next);
  }

  async function decide(accept: boolean) {
    if (!comparison || !comparisonAllowed) return;
    setBusy(true);
    setError("");
    try {
      await request(accept ? "confirm-identity" : "reject-identity", {
        left_id: entityId,
        right_id: comparison.right_id,
        token: comparison.token,
        metadata_from: preferred,
        ...(accept && comparison.isrc_override?.allowed ? { isrc_override_reason: overrideReason.trim() } : {}),
      });
      changeOpen(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const override = Boolean(comparison?.isrc_override?.allowed);
  const blocked = Boolean(comparison?.hard_blocks.length) && (!override || !overrideReason.trim());
  const selectedMetadata = comparison?.metadata_choices.find((choice) => choice.recording_id === preferred);
  const selectedSources = comparison
    ? [comparison.left_id, comparison.right_id].flatMap((id) => {
        const source = comparison.groups.flat().find((item) => item.id === id);
        return source ? [source] : [];
      })
    : [];
  const comparisonAllowed = mayChangeIdentity(providerWorkflows, selectedSources);

  if (!mayOfferLink(providerWorkflows, entityService, targetId ? targetService : undefined)) return null;
  const linkable = (service: string) => mayChangeIdentity(providerWorkflows, [{ service: entityService ?? "" }, { service }]);
  const offered = query.trim() ? [] : suggestions.filter((c) => linkable(c.other_service)).slice(0, SUGGESTIONS);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true);
          setError("");
          setComparison(null);
          setRows([]);
          setSuggestions([]);
          setOverrideReason("");
          if (targetId) void compare(targetId);
        }}
      >
        {targetId ? "Σύγκριση & σύνδεση" : "Σύνδεση με άλλη πηγή"}
      </Button>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Είναι η ίδια ηχογράφηση;</DialogTitle>
            <DialogDescription>Σύγκρινε έκδοση, διάρκεια και πηγές. Η σύνδεση μπορεί να αναιρεθεί από το ιστορικό.</DialogDescription>
          </DialogHeader>
          {error && (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-cm-rose">
                {error}
              </p>
              {comparison && (
                <Button variant="outline" size="sm" disabled={busy || comparing} onClick={() => void compare(comparison.right_id)}>
                  Ανανέωση σύγκρισης
                </Button>
              )}
            </div>
          )}
          {comparing ? (
            <p role="status" className="py-6 text-sm text-cm-muted">
              Φόρτωση σύγκρισης…
            </p>
          ) : !comparison ? (
            <>
              {targetId ? (
                <Button onClick={() => void compare(targetId)}>Επανάληψη σύγκρισης</Button>
              ) : (
                <>
                  <Input
                    aria-label="Αναζήτηση ηχογράφησης"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Τίτλος ή καλλιτέχνης…"
                  />
                  {offered.length > 0 && <p className="micro-caption text-cm-faint">Προτάσεις</p>}
                  {offered.map((c) => (
                    <Button
                      key={c.other_id}
                      className="h-auto justify-start whitespace-normal text-left"
                      variant="outline"
                      onClick={() => void compare(c.other_id)}
                    >
                      <span className="min-w-0 flex-1">
                        {sources[c.other_service] || c.other_service} · {named(c.other_artist, c.other_title || c.other_id)}
                      </span>
                      <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-muted">{Math.round(c.score)}/100</span>
                    </Button>
                  ))}
                  {offered.length === 0 &&
                    rows
                      .filter((row) => row.id !== entityId && linkable(row.service))
                      .map((row) => (
                        <Button
                          key={row.id}
                          className="h-auto justify-start whitespace-normal text-left"
                          variant="outline"
                          onClick={() => void compare(row.id)}
                        >
                          {sources[row.service] || row.service} · {named(row.artist || row.source_artist, row.title)}
                        </Button>
                      ))}
                </>
              )}
            </>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {comparison.groups.map((group, i) => (
                  <section key={i} className="space-y-4 rounded-lg border border-cm-border p-4">
                    {group.map((source) => (
                      <div key={source.id} className="space-y-2 text-sm">
                        <p className="text-xs font-medium text-cm-muted">{sources[source.service] || source.service}</p>
                        <strong className="block">{named(source.artist, source.title)}</strong>
                        <p>
                          {source.duration_ms == null ? "Άγνωστη διάρκεια" : `${(source.duration_ms / 1000).toFixed(2)} s`} ·{" "}
                          {source.versions.join(", ") || "Χωρίς ένδειξη διαφορετικής έκδοσης"}
                        </p>
                        {override && source.isrc && <p className="font-mono text-xs">ISRC: {source.isrc}</p>}
                        {source.asset?.playable && (
                          <audio
                            controls
                            preload="none"
                            className="w-full"
                            src={source.asset.audio_url}
                            aria-label={`Ακρόαση ${source.title}`}
                          />
                        )}
                      </div>
                    ))}
                  </section>
                ))}
              </div>
              {override ? (
                <div className="space-y-2 rounded-lg border border-cm-amber/30 p-3">
                  <p className="text-sm">
                    Οι πηγές έχουν διαφορετικό ISRC. Αν επαλήθευσες ότι είναι η ίδια έκδοση, γράψε την αιτία της σύνδεσης.
                  </p>
                  <Textarea
                    aria-label="Τεκμηρίωση σύνδεσης παρά τη διαφορά ISRC"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Π.χ. σύγκρινα την ηχογράφηση και επιβεβαίωσα την ίδια έκδοση…"
                  />
                </div>
              ) : comparison.hard_blocks.length > 0 ? (
                <p role="alert" className="text-sm text-cm-rose">
                  Υπάρχει σύγκρουση έκδοσης, προηγούμενη απόρριψη ή παλιά τοπική εγγραφή. Διάλεξε τη σωστή πηγή πριν από τη σύνδεση.
                </p>
              ) : null}
              {comparison.recommended_metadata_id && selectedMetadata ? (
                <p className="text-sm text-cm-muted">
                  Εμφάνιση ως{" "}
                  <strong className="text-cm-text">{named(selectedMetadata.artist, selectedMetadata.title)}</strong>
                </p>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-medium">Ποια στοιχεία να εμφανίζονται στη συλλογή;</legend>
                  {comparison.metadata_choices.map((choice, i) => (
                    <label key={choice.recording_id} className="flex items-start gap-2 text-sm">
                      <input
                        className="mt-1"
                        type="radio"
                        name={`metadata-${entityId}`}
                        value={choice.recording_id}
                        checked={preferred === choice.recording_id}
                        onChange={() => setPreferred(choice.recording_id)}
                      />
                      <span>
                        {/* Which side's name this is: two choices can read alike once an artist is missing. */}
                        <span className="text-cm-muted">{sources[comparison.groups[i]?.[0]?.service ?? ""] ?? "Πηγή"} · </span>
                        {named(choice.artist, choice.title)}
                        {choice.release && <span className="block text-xs text-cm-muted">{choice.release}</span>}
                        {choice.version && <span className="block text-xs text-cm-muted">{choice.version}</span>}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              <details className="text-xs text-cm-muted">
                <summary className="cursor-pointer">Στοιχεία πηγών και ελέγχου</summary>
                <div className="mt-2 space-y-2 break-all">
                  {comparison.groups.flat().map((source) => (
                    <p key={source.id}>
                      {source.id}
                      {source.path ? ` · ${source.path}` : ""}
                    </p>
                  ))}
                  {[
                    ...new Set([
                      ...comparison.automatic_reasons.map(identityReasonLabel),
                      ...(comparison.hard_block_details ?? []).map(
                        (block) => (block.left_id && block.right_id ? `${block.left_id} ↔ ${block.right_id}: ` : "") + identityConflictLabel(block.conflict),
                      ),
                    ]),
                  ].map((reason) => (
                    <p key={reason}>{reason}</p>
                  ))}
                </div>
              </details>
              {comparisonAllowed ? (
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy || blocked || !preferred} onClick={() => void decide(true)}>
                    Ίδια ηχογράφηση · Σύνδεση
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => void decide(false)}>
                    Διαφορετική ηχογράφηση
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-cm-muted">Η σύνδεση δύο εγγραφών παρόχων γίνεται στη web εφαρμογή.</p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function UndoIdentity({
  leftId,
  rightId,
  leftService,
  rightService,
  automatic = false,
  onChanged,
}: {
  leftId: string;
  rightId: string;
  leftService?: string;
  rightService?: string;
  /** A link an automatic rule wrote (auto_v1): undone through its own route, which the desktop allows for any pair. */
  automatic?: boolean;
  onChanged: () => void;
}) {
  const providerWorkflows = hasProviderWorkflows(useCapabilities());
  const [message, setMessage] = useState("");
  if (!automatic && !mayChangeIdentity(providerWorkflows, [{ service: leftService ?? "" }, { service: rightService ?? "" }])) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          try {
            const result = await request<{ still_connected: boolean }>(automatic ? "automatic-links/undo" : "undo-identity", { left_id: leftId, right_id: rightId });
            setMessage(result.still_connected ? "Άλλη αποδεκτή σύνδεση κρατά τις πηγές μαζί." : "Η σύνδεση αναιρέθηκε.");
            onChanged();
          } catch (e) {
            setMessage((e as Error).message);
          }
        }}
      >
        Αναίρεση σύνδεσης
      </Button>
      {message && <p className="text-xs">{message}</p>}
    </>
  );
}
