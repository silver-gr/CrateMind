import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { DjOptionalPanel, DjRatingPanel, restorable, rolePress, shownValues } from "../src/components/DjRatingPanel";
import * as choicePill from "../src/components/ui/ChoicePill";
import * as fastRating from "../src/lib/fastRating";
import { floorRiskAction, voiceAction } from "../src/lib/fastRating";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { bandAction, roleAction } from "../src/lib/tagKeys";
import { ROLE_FIELD_MEANING, SCALE_MEANING, STATUS_FIELD_MEANING, STATUS_MEANING, VOICE_FIELD_MEANING } from "../src/lib/tasteProfile";
import type { Profile, SoundCloudTrackDetail } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

function detail(profile: Partial<Profile> | null, track: Record<string, unknown> = {}): SoundCloudTrackDetail {
  return {
    track: {
      id: 7, file_name: "song.mp3", absolute_path: "/fixture/song.mp3", extension: ".mp3", title: "Song",
      play_count: 0, missing: false, bpm: 145, key_text: "8A", ...track,
    },
    profile: profile ? { track_id: 7, ...profile } : null,
    tags: [],
  } as unknown as SoundCloudTrackDetail;
}

const render = (profile: Partial<Profile> | null, track?: Record<string, unknown>, substyleInfo?: { goa: { bpm: string; description: string } }) => renderToString(
  <MemoryRouter>
    <TooltipProvider>
      {/* In the inspector's order: the rating card, then the optional card. */}
      <DjRatingPanel detail={detail(profile, track)} substyles={["goa", "forest"]} substyleInfo={substyleInfo} />
      <DjOptionalPanel detail={detail(profile, track)} />
    </TooltipProvider>
  </MemoryRouter>,
);

const chip = (html: string, label: string) => html.match(new RegExp(`<button[^>]*>(?:<svg[^>]*>(?:(?!</svg>).)*</svg>)?(?:<!-- -->)?${label}(?:<!-- -->)?</button>`))?.[0] ?? "";

describe("the DJ inspector's rating panel", () => {
  test("the rating card and the optional card, with no save button and none of the retired controls", () => {
    const html = render({ personal_status: "approved", energy: 7, darkness: 4, melody: 2 });
    // Status, role, sub-genre and the meters, followed by the optional controls.
    const order = ["Αξιολόγηση track", 'aria-label="Κατάσταση"', 'aria-label="Ρόλος στο set"', ">Υποείδος<",
      'aria-label="Ενέργεια: ', 'aria-label="Σκοτεινότητα: ', 'aria-label="Μελωδία: ',
      ">Προαιρετικά<", "Φωνή", "Ρίσκο για το floor", "Προσωπικές σημειώσεις"].map(part => html.indexOf(part));
    expect(order.every(at => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const head of ["Γρήγορη βαθμολογία", "Ρόλος και υποείδος", "Μετρημένα"]) expect(html).not.toContain(head);
    for (const gone of ["Αποθήκευση προφίλ", "Ιδιορρυθμία", "Ανοχή σε άλμα BPM", "Προφίλ μετάβασης", "Διάλειμμα", "Σιγουριά", "Mixability", "Χάος", "Ένταση"]) {
      expect(html).not.toContain(gone);
    }
    expect(html).toContain("Τι σημαίνει;");
    expect(html.match(/Τι σημαίνει;/g)).toHaveLength(1);
  });

  test("an info button precedes each caption with help and keeps its existing explanation", () => {
    const html = render(null);
    const fields = [
      ["Κατάσταση", STATUS_FIELD_MEANING], ["Ρόλος στο set", ROLE_FIELD_MEANING],
      ["Ενέργεια", SCALE_MEANING.energy], ["Σκοτεινότητα", SCALE_MEANING.darkness],
      ["Μελωδία", SCALE_MEANING.melody], ["Φωνή", VOICE_FIELD_MEANING],
    ];
    for (const [label, help] of fields) {
      const button = html.match(new RegExp(`<button[^>]*aria-label="Πληροφορίες για «${label}»"[^>]*>.*?</button>`))?.[0] ?? "";
      expect(button).toContain('type="button"');
      expect(button).toContain('aria-haspopup="dialog"');
      expect(button).toContain('aria-expanded="false"');
      expect(button).toContain('data-local-space="true"');
      expect(button).toContain(`data-tip="${help}"`);
      expect(button).toMatch(new RegExp(`<svg[^>]*tabler-icon-info-circle.*?</svg><span[^>]*>${label}</span>`));
    }
    expect(html.match(/aria-label="Πληροφορίες για «/g)).toHaveLength(fields.length);
  });

  test("sub-genre help is a separate button before the combobox's label", () => {
    const html = render(null, undefined, { goa: { bpm: "135–150", description: "Δοκιμαστική περιγραφή." } });
    const helpAndLabel = html.match(/<button[^>]*aria-label="Πληροφορίες για «Υποείδος»"[^>]*>.*?<\/button><label for="([^"]+)"[^>]*>Υποείδος<\/label>/);
    expect(helpAndLabel).not.toBeNull();
    const combobox = html.match(/<button[^>]*role="combobox"[^>]*>/)?.[0];
    expect(combobox).toContain(`id="${helpAndLabel?.[1]}"`);
  });

  test("four status pills with their meanings, and a stored offered status is pressed", () => {
    const html = render({ personal_status: "approved" });
    for (const [status, label] of [["testing", "Δοκιμή"], ["approved", "Εγκεκριμένο"], ["weapon", "BANGER"], ["avoid", "Απόφυγε"]]) {
      const button = chip(html, label);
      expect(button).toContain(`data-tip="${STATUS_MEANING[status]}"`);
      expect(button).toContain(`aria-pressed="${status === "approved"}"`);
    }
    for (const stored of [null, { personal_status: "unknown" }, { personal_status: "retired" }]) {
      const row = render(stored).match(/aria-label="Κατάσταση"[^>]*>(.*?)<\/div>/)?.[1] ?? "";
      expect(row.match(/aria-pressed="false"/g)).toHaveLength(4);
      expect(row).not.toMatch(/άγνωστο|αποσυρμένο/i);
    }
  });

  test("pressing the lit status clears it and preserves the previous value for undo", () => {
    const renderPill = choicePill.ChoicePill;
    const presses = new Map<string, () => void>();
    const pills = spyOn(choicePill, "ChoicePill").mockImplementation(props => {
      presses.set(String(props.children), props.onClick);
      return renderPill(props);
    });
    const write = spyOn(fastRating, "writeRating").mockResolvedValue(true);
    try {
      render({ personal_status: "approved" });
      presses.get("Εγκεκριμένο")!();
      expect(write).toHaveBeenNthCalledWith(1,
        { patch: { personal_status: "unknown" }, label: "καμία κατάσταση", optimistic: true },
        { id: 7, title: "Song" }, { personal_status: "approved" }, "dj");
      presses.get("BANGER")!();
      expect(write).toHaveBeenNthCalledWith(2, fastRating.statusAction("weapon", "dj"),
        { id: 7, title: "Song" }, { personal_status: "approved" }, "dj");
    } finally {
      pills.mockRestore();
      write.mockRestore();
    }
  });

  test("three labelled band meters; an older value reads in its band with the stored number", () => {
    const html = render({ energy: 7, darkness: 0, melody: 8 });
    expect(html).toContain("ώθηση · αποθηκευμένη τιμή 7");
    expect(html).toContain('aria-label="Ενέργεια: ώθηση" aria-pressed="true"');
    expect(html).toContain("καθόλου · αποθηκευμένη τιμή 0");
    expect(html).toContain('aria-label="Σκοτεινότητα: καθόλου" aria-pressed="true"');
    expect(html).toContain('aria-label="Μελωδία: μελωδικό" aria-pressed="true"');
    expect(html.match(/aria-label="Ενέργεια: [^"]+" aria-pressed/g)).toHaveLength(5);
    expect(html.match(/aria-label="Σκοτεινότητα: [^"]+" aria-pressed/g)).toHaveLength(5);
    expect(html.match(/aria-label="Μελωδία: [^"]+" aria-pressed/g)).toHaveLength(3);
  });

  test("four role chips; an older stored role lights none and is printed as «Παλιός ρόλος»", () => {
    const reset = render({ set_role: "reset" });
    for (const label of ["Άνοιγμα", "Γέφυρα", "Ανάσα", "Κλείσιμο"]) {
      expect(chip(reset, label)).toContain(`aria-pressed="${label === "Ανάσα"}"`);
    }
    expect(reset).not.toContain("Παλιός ρόλος");
    const peak = render({ set_role: "peak" });
    expect(["Άνοιγμα", "Γέφυρα", "Ανάσα", "Κλείσιμο"].every(label => chip(peak, label).includes('aria-pressed="false"'))).toBe(true);
    expect(peak).toMatch(/Παλιός ρόλος: (<!-- -->)?κορύφωση/);
    expect(peak).not.toContain(">κορύφωση</button>");
    const both = render({ set_role: "bridge,peak" });
    expect(chip(both, "Γέφυρα")).toContain('aria-pressed="true"');
    expect(both).toMatch(/Παλιός ρόλος: (<!-- -->)?κορύφωση/);
  });

  test("a role press: the lit role is taken away, another replaces the whole stored value", () => {
    expect(rolePress("bridge", "bridge")).toEqual(roleAction(null));
    expect(rolePress("bridge,peak", "bridge").patch).toEqual({ set_role: null });
    expect(rolePress("bridge,peak", "closer")).toEqual({ patch: { set_role: "closer" }, label: "ρόλος κλείσιμο", optimistic: true });
    expect(rolePress(null, "reset").label).toBe("ρόλος ανάσα");
    expect(rolePress("peak", "opener").label).toBe("ρόλος άνοιγμα");
    expect(roleAction(null).label).toBe("ρόλος χωρίς τιμή");
  });

  test("the undo values are the pressed fields as shown, empty when the track has none", () => {
    expect(shownValues({ energy: 7, darkness: 3 }, bandAction("energy", 3, "dj"))).toEqual({ energy: 7 });
    expect(shownValues(null, bandAction("energy", 3, "dj"))).toEqual({ energy: null });
    expect(shownValues({ set_role: "peak" }, roleAction("opener"))).toEqual({ set_role: "peak" });
  });

  test("replacing an older word gets no «Αναίρεση»: the server would refuse to write it back", () => {
    expect(restorable({ set_role: "peak" }, roleAction("opener"))).toBe(false);
    expect(restorable({ set_role: "bridge,peak" }, roleAction(null))).toBe(false);
    expect(restorable({ set_role: "bridge" }, roleAction("closer"))).toBe(true);
    expect(restorable(null, roleAction("closer"))).toBe(true);
    expect(restorable({ vocal_density: "loud" }, voiceAction("vocal"))).toBe(false);
    expect(restorable({ vocal_density: "samples" }, voiceAction(null))).toBe(true);
    expect(restorable({ crowd_risk: "maybe" }, floorRiskAction(true))).toBe(false);
    expect(restorable({ crowd_risk: "ok" }, floorRiskAction(true))).toBe(true);
    // An older role on the track does not take the undo from another field's write.
    expect(restorable({ set_role: "peak", energy: 7 }, bandAction("energy", 3, "dj"))).toBe(true);
  });

  test("the measured facts left the panel for the track card's chips; the tags and vocabularies stand in «Προαιρετικά»", () => {
    const panel = source("components/DjRatingPanel.tsx");
    expect(panel).not.toContain('from "./MeasuredFacts"');
    expect(source("components/ProfileEditor.tsx")).toContain("{!therapy && <MeasuredFactChips track={detail.track} />}");
    // The inspector hands its tags block to the optional card, which draws it between the floor risk and the notes.
    const html = renderToString(<MemoryRouter><TooltipProvider><DjOptionalPanel detail={detail({})}><span>ΤΑ-TAGS</span></DjOptionalPanel></TooltipProvider></MemoryRouter>);
    const at = ["Ρίσκο για το floor", "Tags και λεξιλόγια", "ΤΑ-TAGS", "Προσωπικές σημειώσεις"].map(part => html.indexOf(part));
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(source("components/ProfileEditor.tsx")).toMatch(/hidden=\{!detailsOpen\}[\s\S]*?<DjOptionalPanel detail=\{detail\}>\{tagsBlock\}<\/DjOptionalPanel>/);
  });

  test("the sub-genre shows the artist's confirmed genre as a placeholder, never as the track's value", () => {
    expect(render({}, { artist_substyle: "forest" })).toContain("Forest · από καλλιτέχνη");
  });
});

describe("source contracts", () => {
  const editor = source("components/ProfileEditor.tsx");
  const panel = source("components/DjRatingPanel.tsx");

  test("the DJ panel writes through writeRating and never reloads the list", () => {
    expect(panel).toContain("void writeRating(action, target, restorable(profile, action) ? shownValues(profile, action) : undefined, \"dj\");");
    expect(panel).not.toContain("onSaved");
    expect(panel).not.toContain("api.updateProfile");
  });

  test("therapy keeps its sliders, «Λεπτομέρειες αξιολόγησης» and the save button; the DJ profile has neither", () => {
    expect(editor).toMatch(/\{therapy \? \([\s\S]*?Αξιολόγηση track[\s\S]*?\) : \(\s*<DjRatingPanel /);
    expect(editor).toContain('{secondaryAxes.length > 0 && (');
    expect(editor).toContain('<InspectorSection title="Λεπτομέρειες αξιολόγησης"');
    expect(editor).toContain("{therapy && (footerTarget ? createPortal(saveBlock, footerTarget)");
    expect(editor).toMatch(/const saveBlock = \([\s\S]*?\{saveAction\}/);
    expect(editor).not.toContain("Προφίλ μετάβασης");
    // The DJ rating card takes the sub-genre choices and their descriptions.
    expect(editor).toContain("<DjRatingPanel detail={detail} substyles={SUBSTYLES} substyleInfo={SUBSTYLE_INFO} />");
    expect(editor).toContain('if (therapy) return <div className="mt-3 flex items-center justify-center gap-1.5">{playButton}{soundButton}{deckButton("A")}{deckButton("B")}</div>;');
    // The play-history section and its «Καταγραφή αναπαραγωγής» button are gone; therapy alone keeps the folding panel.
    expect(editor).not.toContain("Καταγράφηκε η αναπαραγωγή");
    expect(editor).not.toContain('title="Ιστορικό αναπαραγωγής"');
    expect(editor).not.toContain("api.logPlay");
    const library = source("pages/Library.tsx");
    expect(library).toContain("hidden={!selected || isDj}");
    expect(library).toContain("footerTarget={isDj ? null : profileFooter}");
  });
});
