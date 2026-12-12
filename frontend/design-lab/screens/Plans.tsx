import { useState } from "react";
import { SetReorderView } from "@/components/SetReorderDialog";
import { Artwork } from "@/components/ui/Artwork";
import { Button } from "@/components/ui/button";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { Input } from "@/components/ui/input";
import { KeyPill } from "@/components/ui/KeyBadge";
import { SpectralOverview } from "@/components/ui/SpectralOverview";
import { Textarea } from "@/components/ui/textarea";
import { isCompatible, toCamelot } from "@/lib/camelot";
import { ArrowRight, CheckCircle2, Copy, ListMusic, Play, Spline } from "@/lib/icons";
import { SET_PLAN_ARC_HINT, SET_PLAN_ARC_LABEL, SET_PLAN_ARCS } from "@/lib/setPlan";
import { formatSetDuration } from "@/lib/setDuration";
import { DEFAULT_REORDER, JUMP_PERCENT, NEW_ORDER_SUFFIX, type OrderProposal, type ReorderOptions } from "@/lib/setReorder";
import { chapterProblems, lengthText } from "@/lib/setVideo";
import type { SetPlanArc, Track } from "@/lib/types";
import { spectrum } from "../fixtures";
import type { StudioProps } from "../studio";

function Playlists(p: StudioProps) {
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{p.lists.length} sets στο δείγμα</h2>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => p.go("import")}>
            Εισαγωγή λίστας
          </Button>
          <Button onClick={() => p.go("autoset")}>
            <Spline />
            Αυτόματο set
          </Button>
        </div>
      </div>
      <GlassPanel className="divide-y divide-cm-border">
        {p.lists.map(({ title, ids }, i) => {
          const list = ids.map((id) => p.tracks.find((t) => t.id === id)!);
          const open = () => {
            p.openSet(i);
            p.go("sets");
          };
          return (
            <div key={i} className="flex items-center gap-4 p-4">
              <div className="flex -space-x-3">
                {list.slice(0, 3).map((t) => (
                  <Artwork key={t.id} seed={t.id} className="size-12 ring-2 ring-cm-panel" />
                ))}
              </div>
              <button onClick={open} className="min-w-0 flex-1 text-left hover:text-cm-cyan">
                <h3 className="truncate font-semibold">{title || "Χωρίς όνομα"}</h3>
                <p className="mt-1 text-xs text-cm-muted">
                  {list.length} κομμάτια · {formatSetDuration(list.reduce((sum, t) => sum + t.duration!, 0))}
                </p>
              </button>
              {p.activeSet === i && <span className="text-xs font-medium text-cm-cyan">Ενεργό set</span>}
              <Button variant="ghost" size="sm" onClick={() => p.createSet(title + " · αντίγραφο", list)}>
                <Copy />
                Αντίγραφο
              </Button>
              <Button variant="outline" size="sm" onClick={open}>
                Άνοιγμα
                <ArrowRight />
              </Button>
            </div>
          );
        })}
      </GlassPanel>
    </section>
  );
}

function AutoSet(p: StudioProps) {
  const [arc, choose] = useState<SetPlanArc>("journey");
  const [length, resize] = useState("6");
  const [title, rename] = useState("Sunrise Session");
  // A deterministic illustration of the curve, without the backend planner or confidence scores.
  const pool = p.tracks.filter((t) => t.energy != null && !["avoid", "retired"].includes(t.personal_status ?? ""));
  const plan = Array.from({ length: Math.min(+length, pool.length) }, (_, i) => {
    const x = i / (+length - 1);
    const target =
      arc === "journey" ? 4 + 6 * Math.sin(x * Math.PI) : arc === "rising" ? 4 + 6 * x : arc === "steady" ? 7 : 10 - 5 * x;
    pool.sort((a, b) => Math.abs(a.energy! - target) - Math.abs(b.energy! - target));
    return pool.shift()!;
  });
  return (
    <div className="grid grid-cols-[minmax(245px,1fr)_1.6fr] items-start gap-5">
      <GlassPanel className="space-y-5 p-4">
        <label className="block space-y-2">
          <span className="micro-label">Όνομα set</span>
          <Input value={title} onChange={(e) => rename(e.target.value)} />
        </label>
        <ChoiceSwitch
          ariaLabel="Αριθμός κομματιών"
          value={length}
          onChange={resize}
          options={["4", "6", "8"].map((value) => ({ value, label: value + " tracks" }))}
        />
        <div>
          <h2 className="micro-label mb-2">Καμπύλη ενέργειας</h2>
          {SET_PLAN_ARCS.map((a) => (
            <button
              key={a}
              onClick={() => choose(a)}
              aria-pressed={a === arc}
              className="block w-full rounded-lg px-3 py-2 text-left text-ui hover:bg-cm-contrast/5 aria-pressed:bg-cm-cyan/10 aria-pressed:text-cm-cyan"
            >
              {SET_PLAN_ARC_LABEL[a]}
            </button>
          ))}
        </div>
        <p className="text-ui text-cm-muted">{SET_PLAN_ARC_HINT[arc]} Η πρόταση δείγματος βασίζεται μόνο στην ενέργεια.</p>
        <Button disabled={!title.trim() || !plan.length} onClick={() => p.createSet(title, plan)}>
          <ListMusic />
          Δημιουργία set
        </Button>
      </GlassPanel>
      <GlassPanel className="divide-y divide-cm-border px-4">
        <h2 className="py-3 font-semibold">
          Προτεινόμενη σειρά · {formatSetDuration(plan.reduce((s, t) => s + t.duration!, 0))}
        </h2>
        {plan.map((t, i) => (
          <div key={t.id} className="flex items-center gap-2 py-3">
            <span className="w-5 text-xs text-cm-faint">{i + 1}</span>
            <Artwork seed={t.id} className="size-9" />
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-ui font-medium">{t.title}</h3>
              <span className="text-xs text-cm-muted">{t.artist}</span>
            </div>
            <KeyPill track={t} />
            <div className="w-20 rounded-full bg-cm-track">
              <div className="h-1.5 rounded-full bg-cm-chartreuse" style={{ width: t.energy! * 10 + "%" }} />
            </div>
            <span className="w-4 text-xs">{t.energy}</span>
            <Button size="icon-sm" variant="ghost" aria-label={"Ακρόαση " + t.title} onClick={() => p.play(t)}>
              <Play />
            </Button>
          </div>
        ))}
      </GlassPanel>
    </div>
  );
}

// Compare single swaps on the fixture set. Only report transitions the sample can measure.
export function previewOrder(tracks: Track[], options: ReorderOptions): OrderProposal {
  const rows = tracks.map((t, i) => ({
    row: i,
    position: i,
    track_id: t.id,
    artist: t.artist ?? null,
    title: t.title ?? null,
    file_name: t.file_name,
    bpm: t.bpm ?? null,
    key: t.key_text ?? null,
    energy: t.energy ?? null,
  }));
  const initial = rows.map((r) => r.row);
  const available = initial.filter(
    (i) => !options.pinned.includes(i) && !(options.keepEnds && (i === 0 || i === rows.length - 1)),
  );
  function measure(order: number[]) {
    const steps = order.slice(1).map((next, i) => {
      const prev = order[i],
        a = rows[prev],
        b = rows[next];
      const bpm = a.bpm && b.bpm ? Math.round((b.bpm / a.bpm - 1) * 1000) / 10 : null;
      const compatible = a.key && b.key ? isCompatible(toCamelot(a.key), toCamelot(b.key)) : null;
      const jump = bpm != null && Math.abs(bpm) > JUMP_PERCENT;
      return {
        from_row: prev,
        to_row: next,
        compatible,
        match: null,
        bpm_step_pct: bpm,
        jump,
        same: false,
        score: Number(compatible) - Number(jump),
      };
    });
    const shifts = order.map((v, i) => Math.abs(v - i));
    const known = steps.filter((s) => s.compatible != null).length,
      fit = steps.filter((s) => s.compatible).length;
    const jumps = steps.filter((s) => s.jump).length;
    const summary = {
      transitions: steps.length,
      key_known: known,
      key_compatible: fit,
      key_share: known ? fit / known : null,
      jumps,
      mean_match: null,
      score: fit - jumps,
      moved: shifts.filter(Boolean).length,
      max_shift: Math.max(0, ...shifts),
      mean_shift: shifts.reduce((a, b) => a + b, 0) / Math.max(1, shifts.length),
      arc_off: 0,
      arc_rated: 0,
    };
    return { steps, summary, order };
  }
  const before = measure(initial);
  let best = before;
  for (const i of available)
    for (const j of available) {
      if (j <= i || (options.shift !== "free" && j - i > Number(options.shift))) continue;
      const trial = [...initial];
      [trial[i], trial[j]] = [trial[j], trial[i]];
      const next = measure(trial);
      if (next.summary.score > best.summary.score) best = next;
    }
  return {
    set_id: 1,
    rows,
    keep_ends: options.keepEnds,
    free_rows: available.length,
    order: best.order,
    before: before.summary,
    after: best.summary,
    transitions_before: before.steps,
    transitions_after: best.steps,
    pinned: [...options.pinned],
    elapsed_ms: 0,
  };
}

function Reorder(p: StudioProps) {
  const [options, change] = useState(DEFAULT_REORDER);
  const proposal = previewOrder(p.setTracks, options);
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold">{p.setTitle}</h2>
          <p className="mt-1 text-xs text-cm-muted">
            Στο δείγμα δοκιμάζουμε μία ανταλλαγή για πιο συμβατά keys και λιγότερα άλματα BPM.
          </p>
        </div>
        <Button
          disabled={!proposal.after.moved}
          onClick={() =>
            p.createSet(
              p.setTitle + NEW_ORDER_SUFFIX,
              proposal.order.map((i) => p.setTracks[i]),
            )
          }
        >
          Κράτα αντίγραφο
        </Button>
      </div>
      <SetReorderView options={options} onOptions={change} proposal={proposal} loading={false} error={null} />
    </section>
  );
}

function Video(p: StudioProps) {
  const [title, rename] = useState(p.setTitle);
  let seconds = 0;
  const lines = p.setTracks
    .map((t) => {
      const at = lengthText(seconds);
      seconds += t.duration!;
      return at + " " + t.artist + " – " + t.title;
    })
    .join("\n");
  const [text, edit] = useState(lines);
  const issues = chapterProblems(text, seconds);
  return (
    <section className="grid grid-cols-2 gap-5">
      <div>
        <div className="flex aspect-video flex-col justify-between rounded-xl border border-cm-border bg-cm-bg-2 p-6">
          <span className="text-xs font-semibold text-cm-cyan">CrateMind · {lengthText(seconds)}</span>
          <h2 className="title-display truncate text-2xl">{title}</h2>
          <div className="flex h-16">
            {p.setTracks.map((t) => (
              <div key={t.id} className="flex-1">
                <SpectralOverview data={spectrum(t)} />
              </div>
            ))}
          </div>
        </div>
        <label className="mt-4 block space-y-2">
          <span className="micro-label">Τίτλος στην εικόνα</span>
          <Input value={title} onChange={(e) => rename(e.target.value)} />
        </label>
        <p className="mt-3 text-xs text-cm-muted">Ενδεικτικοί χρόνοι από το set. Δεν δημιουργείται ούτε ανεβαίνει βίντεο.</p>
      </div>
      <GlassPanel className="space-y-3 p-4">
        <h2 className="font-semibold">Κεφάλαια περιγραφής</h2>
        <Textarea
          aria-label="Λίστα με χρόνους"
          value={text}
          onChange={(e) => edit(e.target.value)}
          className="min-h-52 font-mono text-xs"
        />
        <div role="status">
          {issues.length ? (
            issues.map((problem) => (
              <p className="text-ui text-cm-amber" key={problem}>
                {problem}
              </p>
            ))
          ) : (
            <span className="inline-flex items-center gap-2 text-ui text-cm-chartreuse">
              <CheckCircle2 className="size-4" />
              Έγκυροι χρόνοι
            </span>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={() => edit(lines)}>
          Αρχικοί χρόνοι
        </Button>
      </GlassPanel>
    </section>
  );
}

export default function Plans(p: StudioProps) {
  if (p.screen === "autoset") return <AutoSet {...p} />;
  if (p.screen === "playlists") return <Playlists {...p} />;
  if (!p.setTracks.length)
    return <EmptyState title="Το set είναι άδειο" action={<Button onClick={() => p.go("sets")}>Προσθήκη κομματιών</Button>} />;
  return p.screen === "video" ? <Video {...p} /> : <Reorder {...p} />;
}
