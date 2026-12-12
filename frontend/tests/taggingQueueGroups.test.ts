import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The TaggingQueue page module does not load under bun test, so its layout is checked in the source.
const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");

/** The DJ branch of the left column: between `</> : <>` and its closing `</>}`. */
function djColumn(): string {
  const start = page.indexOf("{/* The DJ profile's fast path");
  const end = page.indexOf("</>}", start);
  if (start < 0 || end < 0) throw new Error("UNKNOWN: the DJ branch of TaggingQueue.tsx was not found");
  return page.slice(start, end);
}

/** Therapy's branch of the left column. */
function therapyColumn(): string {
  const start = page.indexOf("{therapy ? <>");
  const end = page.indexOf("</> : <>", start);
  if (start < 0 || end < 0) throw new Error("UNKNOWN: the therapy branch of TaggingQueue.tsx was not found");
  return page.slice(start, end);
}

describe("«Χαρακτηρισμός tracks» in the DJ profile", () => {
  test("the fast path: status, three band meters, then the four roles", () => {
    const dj = djColumn();
    expect(dj).toContain("{GROUP_LABEL.fast}");
    expect(dj).toContain("profileActions(false, shownStatus).map(actionButton)");
    expect(dj.match(/bandPanel\("(energy|darkness|melody)"/g)).toEqual(['bandPanel("energy"', 'bandPanel("darkness"', 'bandPanel("melody"']);
    expect(dj).toContain("roleActions(");
    expect(dj).toContain("Παλιός ρόλος:");
    expect(dj).not.toContain("<Segmented");
    expect(page.match(/<BandMeter /g)).toHaveLength(1); // one panel, rendered for the three scales
    expect(page).toContain('const action = bandAction(scale, band, "dj"); rate(action.patch, action.label);');
  });

  test("status cards use the shared looks and clear only through their displayed action", () => {
    expect(page).toContain('import { STATUS_LOOK } from "../lib/roleLook";');
    const statuses = page.slice(page.indexOf("const STATUS_ACTIONS"), page.indexOf("const ROLE_ACTIONS"));
    for (const status of ["testing", "approved", "weapon", "avoid"]) {
      expect(statuses).toContain(`...STATUS_LOOK.${status}, patch: { personal_status: "${status}" }`);
    }
    expect(statuses).not.toContain("tone:");
    expect(statuses).not.toContain("icon:");
    const actions = page.slice(page.indexOf("function profileActions"), page.indexOf("const ACTION_TONE"));
    expect(actions).toContain('const libraryProfile = therapy ? "therapy" : "dj";');
    expect(actions).toContain('const offered = statusValues(libraryProfile);');
    expect(actions).toContain('offered.some(status => status === a.patch.personal_status)');
    expect(actions).toContain('const selected = editorStatus(stored, libraryProfile);');
    expect(actions).toContain('const cleared = statusAction("unknown", libraryProfile);');
    expect(actions).toContain("const on = selected === a.patch.personal_status;");
    expect(actions).toContain('on, patch: on ? cleared.patch : a.patch, flash: on ? cleared.label : a.flash');
    expect(page).toContain("const shownStatus = current && profile?.track_id === current.id ? profile.personal_status : current?.personal_status;");
    expect(page).toContain("const selected = a.on === true && (a.patch.personal_status !== undefined || profile?.track_id === current.id);");
    expect(page).toContain('aria-pressed={selected}');
    expect(page).toContain('onClick={() => rate(a.patch, a.flash)}');
    expect(page).toContain('blue: "border-cm-blue/25 text-cm-blue');
    // Shortcut actions keep their own patch: the toggle is built only for the cards.
    const keys = page.slice(page.indexOf("function onKey("), page.indexOf('// The hero\'s menu:'));
    expect(keys).toContain("if (tag.optimistic) rate(tag.patch, tag.label);");
    expect(keys).not.toContain("profileActions(");
    expect(keys).not.toContain('personal_status: "unknown"');
  });

  test("the role buttons are the four offered roles, and a lit one takes the role away", () => {
    const roles = page.slice(page.indexOf("const ROLE_ACTIONS"), page.indexOf("const capital"));
    expect(roles.match(/code: "(\w+)"/g)).toEqual(['code: "opener"', 'code: "bridge"', 'code: "reset"', 'code: "closer"']);
    expect(page).toContain("const action = roleAction(on ? null : code);");
    expect(page).toContain("label: capital(ROLE_LABEL[code])");
    // Greek upper-casing by locale drops the accent («Ανοιγμα»); the plain one keeps it.
    expect(page).toContain("const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);");
  });

  test("the inspector's group heads: role and sub-genre together on the left, the right column is «Προαιρετικά»", () => {
    const dj = djColumn();
    const at = [dj.indexOf("{GROUP_LABEL.fast}"), dj.indexOf("profileActions(false, shownStatus)"), dj.indexOf('bandPanel("melody"'), dj.indexOf("{GROUP_LABEL.role}"), dj.indexOf("roleActions("), dj.indexOf('<ProfileSelect label="Υποείδος"')];
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(dj).not.toContain('label="Όλες οι καταστάσεις"');
    expect(dj).not.toContain('label="Κατάσταση"');
    // The right column: therapy's status panel, or for a DJ the head of the optional group over voice, vocabularies, tags, notes and old fields.
    const right = page.slice(page.indexOf("{therapy ? <GlassPanel"), page.indexOf("<OldProfileFields"));
    expect(right).toContain('</GlassPanel> : <h2 className="micro-label text-cm-faint">{GROUP_LABEL.optional}</h2>}');
    expect(["Φωνή και ρίσκο", "Λεξιλόγια", "Tags", "Σημειώσεις"].every(head => right.includes(head))).toBe(true);
    expect(page.match(/<ProfileSelect label="Υποείδος"/g)).toHaveLength(1);
    // The facts rail lists tags, plays, status and role beside BPM and key, so it is not headed «Μετρημένα».
    expect(page).not.toContain("GROUP_LABEL.measured");
  });

  test("the measured facts stand in «Στοιχεία κομματιού» right after the key, for the DJ profile only", () => {
    expect(page).toContain("const measuredFacts = useMeasuredFacts(therapy ? null : current ?? null);");
    expect(page).toContain("const measuredRows = therapy ? [] : measuredRailRows(measuredFacts.readiness, measuredFacts.longest);");
    expect(page).toContain("trackFacts(current, profile, keyFormat, therapy, measuredRows)");
    const facts = page.slice(page.indexOf("function trackFacts"), page.indexOf("export default function TaggingQueue"));
    const at = [facts.indexOf('label: "Key"'), facts.indexOf("rows.push(...extra)"), facts.indexOf('label: "Είδος"')];
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // A row with a hint says it in the app's bubble.
    expect(page).toContain('<Tip key={f.key ?? f.label} text={f.hint} side="left">');
  });

  test("the retired controls are gone from the DJ page", () => {
    for (const gone of ["Κορύφωση", "Δραματικό", "Μεγάλο blend", "Προφίλ μετάβασης", "Ανοχή σε άλμα BPM", "Διάλειμμα", "BOOL_FIELDS", "SET_ROLES", "bpm_jump_tolerance", "dramatic_transition_candidate"]) {
      expect(page).not.toContain(gone);
    }
    // «Σιγουριά» and the other ten-step meters are therapy's only.
    expect(djColumn()).not.toContain("Σιγουριά");
    expect(djColumn()).not.toContain("numFields()");
    expect(page.split("Σιγουριά").length - 1).toBe(1);
    expect(page).not.toContain("Υποείδος και κατάσταση");
  });

  test("therapy keeps its three status actions and its ten-step meters", () => {
    const therapy = therapyColumn();
    expect(therapy).toContain("profileActions(true, shownStatus).map(actionButton)");
    expect(therapy).toContain('grid grid-cols-2 gap-2.5 @[22rem]:grid-cols-3');
    expect(therapy.match(/<Segmented/g)).toHaveLength(4); // arousal, valence, confidence, and the loop over the rest
    expect(therapy).toContain("Σιγουριά");
    expect(therapy).toContain("numFields().filter(");
    expect(therapy).not.toContain("BandMeter");
    expect(therapy).not.toContain("bandPanel");
    expect(page).not.toContain('THERAPY_ACTION_STATUSES');
    // A stored unknown/retired has no offered selection, and can still be replaced through the select.
    expect(page).toContain('const therapyStatuses = statusValues("therapy");');
    expect(page).toContain('const therapyStatus = editorStatus(shownStatus, "therapy");');
    expect(page).toContain('<ProfileSelect label="Κατάσταση" value={therapyStatuses.some(status => status === therapyStatus) ? therapyStatus : ""} options={therapyStatuses}');
    expect(page).toContain('onChange={v=>rate({personal_status:v},statusLabel(v))}');
  });

  test("the role fact row names every stored role in Greek", () => {
    expect(page).toContain('if (role && !therapy) rows.push({ label: "Ρόλος", value: roleParts(role).map(valueLabel).join(", "), tone: "blue" });');
  });
});
