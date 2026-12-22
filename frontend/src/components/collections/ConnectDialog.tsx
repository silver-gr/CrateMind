import { useEffect, useId, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { api } from "../../lib/api";
import { REPOSITORY } from "../../lib/appInfo";
import { cn } from "../../lib/cn";
import { copyText } from "../../lib/clipboard";
import { nativeAction } from "../../lib/desktopRuntime";
import { ChevronDown, ChevronRight, Loader2 } from "../../lib/icons";
import {
  ATTEMPT_STATES, LIVE_SERVICES, POLL_MS, attemptEnd, attentionHelp, type AttemptState, type ConnectStarted, type LiveService,
  type LiveStatus, type ServiceStatus,
} from "../../lib/liveLists";
import { formatClock } from "../../lib/trackStructure";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";

/** Spotify takes one registered address only; the backend listens there (services/streaming_sync/oauth.py, loopback.py). */
export const SPOTIFY_REDIRECT = "http://127.0.0.1:43117/callback";
/** This many answers in a row that never came end the wait: the backend is gone. */
const MISSES = 15;

type LinkTo = { label: string; url: string };
type SetupStep = { text: string; link?: LinkTo; copy?: string };
type Setup = {
  about: string; steps: SetupStep[]; otherWay?: { title: string; steps: SetupStep[] }; clientSecret: boolean; gives: string; permissions: LinkTo; terms: LinkTo[];
};

const PRIVACY: LinkTo = { label: "Πολιτική απορρήτου του CrateMind", url: `${REPOSITORY}/blob/main/docs/PRIVACY.md` };

/** What he sets up at each service (plan §11), in his language; the services' own words stay as their pages have them. */
export const SETUP: Record<LiveService, Setup> = {
  youtube: {
    about: "Το CrateMind διαβάζει τις λίστες σου μέσα από μια δική σου εφαρμογή στη Google. Δεν μπορεί να αλλάξει τίποτα στο YouTube.",
    steps: [
      { text: "Μπες στη Google με τον λογαριασμό που έχει τις λίστες σου στο YouTube: στο Personal mode συνδέεται μόνο όποιος έφτιαξε την εφαρμογή." },
      { text: "Άνοιξε το Personal mode και διάλεξε «Create a new project». Η επιλογή δεν αλλάζει μετά. Κάρτα ή δοκιμαστική περίοδος δεν χρειάζεται: προσπέρασέ τες.",
        link: { label: "Google Cloud · Personal mode", url: "https://console.cloud.google.com/auth/overview/personal" } },
      { text: "Διάλεξε τύπο «Desktop app», αποδέξου τους όρους και πάτησε «Continue». Αντίγραψε αμέσως εδώ κάτω το Client ID και το Client secret: η Google δείχνει το secret μία φορά." },
      { text: "Στο ίδιο project βρες το «YouTube Data API v3» και πάτησε «Enable».",
        link: { label: "Google Cloud · API Library", url: "https://console.cloud.google.com/apis/library" } },
      { text: "Πάτησε «Σύνδεση» και δώσε στον browser την άδεια ανάγνωσης. Αν η Google δείξει πολλά κανάλια, διάλεξε αυτό με τις λίστες σου." },
    ],
    otherWay: {
      title: "Αν το Personal mode δεν δέχεται την άδεια του YouTube",
      steps: [
        { text: "Φτιάξε ένα κανονικό project και ενεργοποίησε εκεί το «YouTube Data API v3», όπως στο βήμα 4." },
        { text: "Στο «Branding» βάλε ένα όνομα εφαρμογής και το email σου. Στο «Audience» διάλεξε «External». Στο «Data Access» πάτησε «Add or remove scopes» και πρόσθεσε:",
          copy: "https://www.googleapis.com/auth/youtube.readonly" },
        { text: "Στο «Audience» πάτησε «Publish app», ώστε να γράφει «In production». Όσο γράφει «Testing», η σύνδεση λήγει κάθε 7 ημέρες και το email σου πρέπει να είναι στα «Test users»." },
        { text: "Στο «Clients» πάτησε «Create client», διάλεξε «Desktop app» και αντίγραψε εδώ τις δύο τιμές. Αν δεις «Google hasn't verified this app», είναι η δική σου εφαρμογή: πάτησε «Advanced» και μετά «Go to …»." },
      ],
    },
    clientSecret: true,
    gives: "Το YouTube δίνει μόνο τις δικές σου λίστες και τα Likes.",
    permissions: { label: "Συνδεδεμένες εφαρμογές της Google", url: "https://security.google.com/settings/security/permissions" },
    terms: [
      { label: "Όροι χρήσης του YouTube", url: "https://www.youtube.com/t/terms" },
      { label: "Πολιτική απορρήτου της Google", url: "https://policies.google.com/privacy" },
    ],
  },
  spotify: {
    about: "Το CrateMind διαβάζει τις λίστες σου μέσα από μια δική σου εφαρμογή στο Spotify. Δεν μπορεί να αλλάξει τίποτα στο Spotify.",
    steps: [
      { text: "Χρειάζεται λογαριασμός Spotify Premium, με σύνδεση δύο βημάτων." },
      { text: "Στο Developer Dashboard πάτησε «Create app» και βάλε όποιο όνομα και περιγραφή θέλεις. Αν ρωτήσει για API, διάλεξε «Web API».",
        link: { label: "Spotify · Developer Dashboard", url: "https://developer.spotify.com/dashboard" } },
      { text: "Στο «Redirect URI» βάλε ακριβώς αυτή τη διεύθυνση· το «localhost» δεν γίνεται δεκτό.", copy: SPOTIFY_REDIRECT },
      { text: "Αποδέξου τους όρους, πάτησε «Save» και αντίγραψε εδώ κάτω το Client ID. Το secret δεν χρειάζεται: άφησέ το εκεί." },
      { text: "Για λογαριασμό άλλον από αυτόν που έφτιαξε την εφαρμογή, πρόσθεσέ τον πρώτα στο «User Management»." },
      { text: "Κάθε 180 ημέρες το Spotify ζητά νέα σύνδεση." },
    ],
    clientSecret: false,
    gives: "Το Spotify δίνει τις λίστες που έφτιαξες ή ακολουθείς και τα Likes· όχι τις λίστες που φτιάχνει το ίδιο.",
    permissions: { label: "Συνδεδεμένες εφαρμογές του Spotify", url: "https://www.spotify.com/account/apps/" },
    terms: [{ label: "Όροι του Spotify για εφαρμογές", url: "https://developer.spotify.com/terms" }],
  },
};

const LABEL = "block text-xs leading-4 font-medium text-cm-muted";
// The scrolling body: no visible scrollbar (the app's rule for lists), a fade where more follows, room for focus rings.
const BODY = "cm-no-scrollbar scroll-fade-y -mx-1 min-h-0 space-y-4 overflow-y-auto overscroll-contain px-1 py-1 text-sm leading-5";
const STEP = "flex min-h-0 flex-col gap-4";
const FOOTER = "shrink-0 flex-row justify-end border-t border-cm-border pt-4";
const BOX = "rounded-lg border p-3 text-sm leading-5";

/** An external page: the desktop shell opens it in the browser (interceptExternalLinks). It fills its box. */
export function OutLink({ to, className }: { to: LinkTo; className?: string }) {
  return (
    <a href={to.url} target="_blank" rel="noreferrer"
      className={cn("block truncate text-cm-cyan underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none", className)}>
      {to.label}
    </a>
  );
}

/** A button of a fixed width that shows a spinner at its left while its request is out, its label and colour kept. */
export function WorkButton({ working, className, children, ...props }: { working: boolean } & ComponentProps<typeof Button>) {
  return (
    <Button {...props} aria-busy={working || undefined} disabled={working || props.disabled} className={cn("relative w-36", working && "disabled:opacity-100", className)}>
      {working && <Loader2 aria-hidden="true" className="absolute inset-y-0 left-3 my-auto motion-safe:animate-spin" />}
      {children}
    </Button>
  );
}

function Steps({ steps }: { steps: SetupStep[] }) {
  return (
    <ol className="space-y-3">
      {steps.map((step, index) => (
        <li key={index} className="grid grid-cols-[20px_minmax(0,1fr)]">
          <span className="text-cm-faint tabular-nums">{index + 1}.</span>
          <div className="space-y-1">
            <p>{step.text}</p>
            {step.link && <OutLink to={step.link} />}
            {step.copy && (
              <div className="flex gap-2">
                <p className="h-8 min-w-0 flex-1 truncate rounded-md border px-3 text-xs leading-[30px] surface-field select-text" title={step.copy}>{step.copy}</p>
                <Button type="button" variant="outline" size="sm" className="w-28" onClick={() => void copyText(step.copy!)}>Αντιγραφή</Button>
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The first step: what to set up, the app's two values and the tick. The secret is only written, never shown. */
export function ConnectForm({ row, help, clientId, secret, agreed, busy, error, onClientId, onSecret, onAgreed }: {
  row: ServiceStatus; help: string; clientId: string; secret: string; agreed: boolean; busy: boolean; error: string;
  onClientId: (value: string) => void; onSecret: (value: string) => void; onAgreed: (value: boolean) => void;
}) {
  const id = useId();
  const setup = SETUP[row.service];
  const [other, setOther] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const Chevron = other ? ChevronDown : ChevronRight;
  // A refusal shows at the end of the form, by the button: brought into view when the form scrolls.
  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: "nearest" }); }, [error]);
  return (
    <>
      {help && <p className={cn(BOX, "border-cm-amber/25 bg-cm-amber/10")} data-live-help>{help}</p>}
      <Steps steps={setup.steps} />
      {setup.otherWay && (
        <div className="overflow-hidden rounded-lg border border-cm-border">
          <button type="button" aria-expanded={other} onClick={() => setOther(value => !value)}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-cm-muted transition-colors hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:bg-cm-contrast/8 focus-visible:text-cm-text focus-visible:outline-none">
            <Chevron aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{setup.otherWay.title}</span>
          </button>
          {other && <div className="border-t border-cm-border p-3"><Steps steps={setup.otherWay.steps} /></div>}
        </div>
      )}
      <div className="space-y-2">
        <label className={LABEL} htmlFor={`${id}-client`}>Client ID</label>
        <Input id={`${id}-client`} value={clientId} disabled={busy} maxLength={1000} autoComplete="off" autoCorrect="off" spellCheck={false}
          onChange={event => onClientId(event.target.value)} />
      </div>
      {setup.clientSecret && (
        <div className="space-y-2">
          <label className={LABEL} htmlFor={`${id}-secret`}>Client secret</label>
          <Input id={`${id}-secret`} type="password" value={secret} disabled={busy} maxLength={1000} autoComplete="off"
            placeholder={secretStored(row, clientId) ? "Αποθηκευμένο" : undefined} onChange={event => onSecret(event.target.value)} />
        </div>
      )}
      <p>Κράτα αυτό το παράθυρο ανοιχτό μέχρι να ολοκληρωθεί η σύνδεση.</p>
      <div className="space-y-2">
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-cm-border p-3">
          <input type="checkbox" className="m-0 mt-0.5 size-4 shrink-0 accent-cm-cyan" checked={agreed} disabled={busy}
            onChange={event => onAgreed(event.target.checked)} />
          <span className="min-w-0 flex-1">Διάβασα την πολιτική απορρήτου και συμφωνώ να συγκρίνει το CrateMind τις λίστες μου με τα αρχεία μου.</span>
        </label>
        <ul className="space-y-1 text-xs leading-4 text-cm-muted">
          <li>Κάθε λίστα μένει μόνο σε αυτόν τον υπολογιστή και σβήνεται 30 ημέρες μετά την τελευταία ενημέρωσή της. Την προστατεύει η κρυπτογράφηση του δίσκου σου.</li>
          <li>Τα «Ναι» και «Όχι» σου μένουν μέχρι να αποσυνδεθείς.</li>
          <li>Από τη συλλογή σου δεν στέλνεται τίποτα.</li>
        </ul>
      </div>
      <div className="grid gap-x-3 gap-y-1 text-xs leading-4 sm:grid-cols-[repeat(2,round(down,calc((100%_-_12px)/2),1px))]">
        {[PRIVACY, ...setup.terms, setup.permissions].map(link => <OutLink key={link.url} to={link} />)}
      </div>
      {error && <p ref={alert} role="alert" className={cn(BOX, "border-destructive/25 bg-destructive/5 text-destructive")} data-live-refusal>{error}</p>}
    </>
  );
}

/** A stored secret goes only with the client id it was saved with. */
const secretStored = (row: ServiceStatus, clientId: string) => row.has_secret && clientId.trim() === row.client_id;

export function canConnect(row: ServiceStatus, clientId: string, secret: string, agreed: boolean): boolean {
  return agreed && !!clientId.trim() && (!SETUP[row.service].clientSecret || !!secret.trim() || secretStored(row, clientId));
}

/** The time left of a wait, as m:ss; only this line redraws. */
function TimeLeft({ ends }: { ends: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return <>Απομένουν {formatClock((ends - now) / 1000)}</>;
}

/** The second step: he answers in the browser, and the dialog asks the backend how it goes. */
export function WaitingStep({ service, state, ends, redirect, error }: { service: LiveService; state: AttemptState; ends: number; redirect: string; error: string }) {
  return (
    <div className="space-y-3 px-2 py-8 text-center" data-live-waiting={state}>
      {/* Centred with rounding: a box on half a pixel draws soft in WebKit. */}
      {state !== "other_account" && <Loader2 aria-hidden="true" className="ml-[round(down,calc(50%_-_10px),1px)] block size-5 text-cm-muted motion-safe:animate-spin" />}
      <p role="status" className="font-medium text-balance">{ATTEMPT_STATES[state] || ATTEMPT_STATES.checking}</p>
      {(state === "waiting" || state === "other_account") && <p aria-hidden="true" className="text-cm-muted tabular-nums" data-live-left><TimeLeft ends={ends} /></p>}
      {state === "waiting" && service === "spotify" && (
        <div className="space-y-1 text-xs leading-4 text-cm-muted">
          <p className="text-balance">Αν ο browser δείχνει σφάλμα, έλεγξε ότι έχεις δηλώσει αυτή τη διεύθυνση:</p>
          <p className="select-text">{redirect}</p>
        </div>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  );
}

/** The third step, and the whole dialog of «Ενημέρωση…»: what to read. */
export function PullStep({ want, busy, help, error, onWant }: {
  want: { likes: boolean; lists: boolean }; busy: boolean; help: string; error: string; onWant: (name: "likes" | "lists", on: boolean) => void;
}) {
  const choice = (name: "likes" | "lists", label: string): ReactNode => (
    <label className="flex w-28 cursor-pointer items-center gap-2">
      <Switch size="sm" checked={want[name]} disabled={busy} onCheckedChange={on => onWant(name, on)} />
      <span className="min-w-0 flex-1">{label}</span>
    </label>
  );
  return (
    <>
      {help && <p className={cn(BOX, "border-cm-amber/25 bg-cm-amber/10")} data-live-help>{help}</p>}
      <div role="group" aria-label="Τι θα ενημερωθεί" className="flex flex-wrap gap-x-5 gap-y-2">
        {choice("likes", "Likes")}
        {choice("lists", "Λίστες")}
      </div>
      {error && <p role="alert" className={cn(BOX, "border-destructive/25 bg-destructive/5 text-destructive")} data-live-refusal>{error}</p>}
    </>
  );
}

type Attempt = ConnectStarted & { state: AttemptState; ends: number };

/**
 * Signing in to a service with his own developer app, and what to read from it (plan §2.2): the form, the wait for the
 * browser, then «Likes» and «Λίστες», in one dialog. `start` "pull" opens the last step alone. A refusal or an end
 * without a connection returns to the form, its values kept. The secret lives in this component until it closes.
 * The caller gives a new `key` each time it opens the dialog, so every opening starts afresh.
 */
export function ConnectDialog({ row, start, open, onOpenChange, reload }: {
  row: ServiceStatus; start: "form" | "pull"; open: boolean; onOpenChange: (open: boolean) => void; reload: () => Promise<LiveStatus | null>;
}) {
  const { service } = row;
  const name = LIVE_SERVICES[service], setup = SETUP[service];
  const [step, setStep] = useState<"form" | "waiting" | "pull">(start);
  const [clientId, setClientId] = useState(row.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [want, setWant] = useState(row.want);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [asked, setAsked] = useState(0);             // another number asks for the attempt's state at once
  const [pending, setPending] = useState<"" | "connect" | "open" | "cancel" | "replace" | "pull">("");
  const [error, setError] = useState("");
  const [help] = useState(row.state === "needs_attention" ? attentionHelp(row.reason, service) : "");   // as it was when it opened
  const busy = pending !== "";
  const locked = busy || step === "waiting";

  async function run(what: typeof pending, work: () => Promise<void>) {
    if (busy) return;
    setPending(what);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setPending("");
    }
  }

  const close = () => { setSecret(""); onOpenChange(false); };
  const openBrowser = async (url: string) => { await nativeAction("open_external", { url }); };
  const connect = (event: FormEvent) => {
    event.preventDefault();
    if (!canConnect(row, clientId, secret, agreed)) return;
    void run("connect", async () => {
      const started = await api.liveConnect(service, clientId.trim(), setup.clientSecret ? secret.trim() : "");
      setAttempt({ ...started, state: "waiting", ends: Date.now() + started.expires_in * 1000 });
      setStep("waiting");
      await openBrowser(started.authorize_url);
    });
  };
  const answer = (what: "cancel" | "replace") => void run(what, async () => {
    await api.answerLiveAttempt(attempt!.attempt, what);
    setAsked(count => count + 1);
  });
  const pull = () => void run("pull", async () => {
    await api.livePull(service, want);
    close();
    void reload();
  });

  const id = step === "waiting" ? attempt?.attempt : undefined;
  useEffect(() => {
    if (!id) return;
    let live = true, misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const back = (message: string) => { setAttempt(null); setStep("form"); setError(message); };
    const ask = async () => {
      try {
        const now = await api.liveAttempt(id);
        if (!live) return;
        misses = 0;
        if (now.state === "done") {
          setAttempt(current => current && { ...current, state: "done" });
          // Asked for here and not through the page, whose own read may be overtaken: his ticks of the last time.
          const fresh = (await api.liveStatus()).services.find(other => other.service === service);
          if (!live) return;
          setWant(fresh?.want ?? { likes: false, lists: false });
          void reload();
          setSecret("");
          setError("");
          setStep("pull");
          return;
        }
        if (now.state === "cancelled" || now.state === "expired" || now.state === "failed") {
          back(attemptEnd(now, service));
          void reload();   // the row knows whether the stored secret was there
          return;
        }
        setAttempt(current => current && (current.state === now.state ? current : { ...current, state: now.state, ends: Date.now() + now.expires_in * 1000 }));
      } catch (cause) {
        if (!live) return;
        if (++misses >= MISSES) { back((cause as Error).message); return; }
      }
      timer = setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => { live = false; clearTimeout(timer); };
  }, [id, asked, service, reload]);

  // Back from the browser: the answer is probably there.
  useEffect(() => {
    const focus = () => setAsked(count => count + 1);
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);

  const state = attempt?.state ?? "checking";
  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !locked) close(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-hidden p-5 sm:max-w-xl" showCloseButton={!locked}
        onEscapeKeyDown={event => { if (locked) event.preventDefault(); }}
        onInteractOutside={event => { if (locked) event.preventDefault(); }} data-live-connect={step}>
        <DialogHeader>
          <DialogTitle className="leading-7">{step === "pull" ? `Ενημέρωση από το ${name}` : `Σύνδεση με το ${name}`}</DialogTitle>
          <DialogDescription className="leading-5">{step === "pull" ? setup.gives : setup.about}</DialogDescription>
        </DialogHeader>
        {step === "form" ? (
          <form onSubmit={connect} className={STEP}>
            <div className={BODY}>
              <ConnectForm row={row} help={help} clientId={clientId} secret={secret} agreed={agreed} busy={busy} error={error}
                onClientId={setClientId} onSecret={setSecret} onAgreed={setAgreed} />
            </div>
            <DialogFooter className={FOOTER}>
              <WorkButton type="submit" working={pending === "connect"} disabled={busy || !canConnect(row, clientId, secret, agreed)}>Σύνδεση</WorkButton>
            </DialogFooter>
          </form>
        ) : step === "waiting" ? (
          <div className={STEP}>
            <div className={BODY}><WaitingStep service={service} state={state} ends={attempt?.ends ?? 0} redirect={attempt?.redirect_uri ?? ""} error={error} /></div>
            <DialogFooter className={FOOTER}>
              <WorkButton type="button" variant="outline" working={pending === "cancel"} disabled={busy || state === "done"} onClick={() => answer("cancel")}>Άκυρο</WorkButton>
              {state === "waiting" && (
                <WorkButton type="button" variant="outline" working={pending === "open"} disabled={busy}
                  onClick={() => void run("open", () => openBrowser(attempt!.authorize_url))}>Άνοιγμα ξανά</WorkButton>
              )}
              {state === "other_account" && (
                <WorkButton type="button" working={pending === "replace"} disabled={busy} onClick={() => answer("replace")}>Συνέχεια</WorkButton>
              )}
            </DialogFooter>
          </div>
        ) : (
          <div className={STEP}>
            <div className={BODY}>
              <PullStep want={want} busy={busy} help={help && row.reason === "store_unavailable" ? help : ""} error={error}
              onWant={(name, on) => setWant(current => ({ ...current, [name]: on }))} />
            </div>
            <DialogFooter className={FOOTER}>
              <WorkButton type="button" working={pending === "pull"} disabled={busy || (!want.likes && !want.lists)} onClick={pull}>Ενημέρωση</WorkButton>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
