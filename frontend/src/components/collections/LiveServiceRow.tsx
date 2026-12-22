import { useState } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { Dots, Loader2 } from "../../lib/icons";
import {
  LIVE_SERVICES, stateButton, stateSentence, whatGoes, type LiveRun, type LiveList, type LiveStatus, type ServiceStatus,
} from "../../lib/liveLists";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { ConnectDialog, OutLink, SETUP, WorkButton } from "./ConnectDialog";
import { fmt } from "./kit";

/** What a disconnect takes and what it leaves, before it is asked for. */
function DisconnectDialog({ row, lists, open, onOpenChange, reload }: {
  row: ServiceStatus; lists: LiveList[] | null; open: boolean; onOpenChange: (open: boolean) => void; reload: () => Promise<LiveStatus | null>;
}) {
  const [working, setWorking] = useState(false);
  const name = LIVE_SERVICES[row.service];
  async function disconnect() {
    setWorking(true);
    try {
      await api.liveDisconnect(row.service);
      onOpenChange(false);
      void reload();
    } catch (cause) {
      toast.error((cause as Error).message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={next => { if (!working) onOpenChange(next); }}>
      <DialogContent className="p-5" showCloseButton={!working} data-live-disconnect>
        <DialogHeader>
          <DialogTitle className="leading-7">Αποσύνδεση από το {name};</DialogTitle>
          <DialogDescription className="leading-5">{whatGoes(lists, row.service, fmt)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm leading-5">
          <p>Τα αρχεία σου, οι λίστες που έχεις εισαγάγει και όσα έχεις στο {name} δεν αλλάζουν.</p>
          {/* Spotify has no call that takes the permission back, so only he can. */}
          <p>{row.service === "spotify" ? "Για να αφαιρέσεις και την άδεια, άνοιξε τις συνδεδεμένες εφαρμογές σου:" : "Τις άδειες που έχεις δώσει τις βλέπεις εδώ:"}</p>
          <OutLink to={SETUP[row.service].permissions} />
        </div>
        <DialogFooter className="flex-row justify-end border-t border-cm-border pt-4">
          <Button type="button" variant="outline" className="w-36" disabled={working} onClick={() => onOpenChange(false)}>Άκυρο</Button>
          <WorkButton type="button" variant="destructive" working={working} onClick={() => void disconnect()}>Αποσύνδεση</WorkButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One service of «Ζωντανές λίστες»: its name, one sentence, one button and «⋯» (plan §2.1). The button does what the
 * state asks for, and a press that needs more than itself opens the dialog. `lists` are the service's lists, null
 * until they are read, for the words of the disconnect.
 */
export function LiveServiceRow({ row, run, lists, reload }: {
  row: ServiceStatus; run: LiveRun | null; lists: LiveList[] | null; reload: () => Promise<LiveStatus | null>;
}) {
  const { service, state } = row;
  const [dialog, setDialog] = useState<{ start: "form" | "pull"; key: number; open: boolean }>({ start: "form", key: 0, open: false });
  const [leaving, setLeaving] = useState(false);
  const [working, setWorking] = useState(false);
  const [stopped, setStopped] = useState("");         // the part of a run that he has already stopped: no second press
  const part = run ? `${run.id} ${run.phase}` : "";
  const button = stateButton(row);
  const moves = state === "running" || (state === "disconnecting" && !button);

  const open = (start: "form" | "pull") => setDialog(({ key }) => ({ start, key: key + 1, open: true }));
  async function send(work: () => Promise<unknown>) {
    setWorking(true);
    try {
      await work();
      await reload();
    } catch (cause) {
      toast.error((cause as Error).message);
    } finally {
      setWorking(false);
    }
  }
  function press() {
    if (state === "disconnecting") void send(() => api.liveDisconnect(service));
    else if (state === "running" && run) void send(async () => { await api.stopLiveRun(run.id); setStopped(part); });
    else if (state === "paused") void send(() => api.livePull(service));
    // A password store that was not there is simply asked again, without a new sign-in.
    else open(state === "ready" || row.reason === "store_unavailable" ? "pull" : "form");
  }

  return (
    <li data-live-service={service} data-live-state={state} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <h2 className="w-20 shrink-0 text-ui leading-5 font-medium text-cm-text">{LIVE_SERVICES[service]}</h2>
      <div className="flex min-w-64 flex-1 items-start gap-2">
        {moves && <Loader2 aria-hidden="true" className="mt-[3px] size-3.5 shrink-0 text-cm-muted motion-safe:animate-spin" />}
        <p role="status" className="min-w-0 flex-1 text-ui leading-5 text-cm-muted" data-live-sentence>{stateSentence(row, run, fmt)}</p>
      </div>
      <div className="ml-auto flex h-8 shrink-0 gap-2">
        {button && (
          <WorkButton type="button" size="sm" variant="outline" className="w-44" working={working} onClick={press} data-live-button
            disabled={state === "paused" ? row.until !== null : state === "running" && stopped === part}>{button}</WorkButton>
        )}
        {state !== "not_connected" && state !== "disconnecting" && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" className="text-cm-muted" aria-label={`Περισσότερα για το ${LIVE_SERVICES[service]}`}>
                <Dots aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuEntries entries={[
                // The backend refuses a sign-in while this service's lists are read.
                { type: "item", label: "Στοιχεία σύνδεσης…", disabled: state === "running", onSelect: () => open("form") },
                { type: "item", label: "Αποσύνδεση…", danger: true, onSelect: () => setLeaving(true) },
              ]} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <ConnectDialog key={dialog.key} row={row} start={dialog.start} open={dialog.open} reload={reload}
        onOpenChange={next => setDialog(current => ({ ...current, open: next }))} />
      <DisconnectDialog row={row} lists={lists} open={leaving} onOpenChange={setLeaving} reload={reload} />
    </li>
  );
}
