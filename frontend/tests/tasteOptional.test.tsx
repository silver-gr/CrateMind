import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { FloorRiskSwitch, VoiceChips, VoiceTag, voicePress } from "../src/components/TasteOptional";
import { floorRiskAction, voiceAction } from "../src/lib/fastRating";
import { FLOOR_RISK_MEANING, VOICE_MEANING } from "../src/lib/tasteProfile";

const noop = () => {};
const chip = (html: string, label: string) => html.match(new RegExp(`<button[^>]*>(?:<!-- -->)?${label}(?:<!-- -->)?</button>`))?.[0] ?? "";

describe("«Φωνή»", () => {
  test("three chips with their meanings, the stored one pressed", () => {
    const html = renderToString(<VoiceChips value="vocal" onWrite={noop} />);
    for (const [voice, label] of [["none", "χωρίς φωνή"], ["samples", "ομιλία / samples"], ["vocal", "φωνητικό"]] as const) {
      const button = chip(html, label);
      expect(button).toContain(`data-tip="${VOICE_MEANING[voice]}"`);
      expect(button).toContain(`aria-pressed="${voice === "vocal"}"`);
    }
    const empty = renderToString(<VoiceChips value={null} onWrite={noop} />);
    expect(empty.match(/aria-pressed="false"/g)).toHaveLength(3);
    // An older word lights nothing (it is listed among the old fields).
    expect(renderToString(<VoiceChips value="loud" onWrite={noop} />).match(/aria-pressed="true"/g)).toBeNull();
  });

  test("a press writes the value; a press on the lit chip takes it away", () => {
    expect(voicePress(null, "vocal")).toEqual({ patch: { vocal_density: "vocal" }, label: "φωνή: φωνητικό", optimistic: false });
    expect(voicePress("vocal", "samples")).toEqual(voiceAction("samples"));
    expect(voicePress("vocal", "vocal")).toEqual({ patch: { vocal_density: null }, label: "φωνή χωρίς τιμή", optimistic: false });
    expect(voiceAction("none").label).toBe("φωνή: χωρίς φωνή");
  });

  test("the row chip shows only «φωνητικό» and «ομιλία»", () => {
    expect(renderToString(<VoiceTag voice="vocal" />)).toContain("φωνητικό");
    expect(renderToString(<VoiceTag voice="vocal" />)).toContain(`data-tip="${VOICE_MEANING.vocal}"`);
    expect(renderToString(<VoiceTag voice="samples" />)).toContain("ομιλία");
    for (const voice of ["none", null, undefined, "loud"]) expect(renderToString(<VoiceTag voice={voice} />)).toBe("");
  });
});

describe("«Ρίσκο για το floor»", () => {
  const checked = (html: string) => html.match(/role="switch"[^>]*aria-checked="(true|false)"|aria-checked="(true|false)"[^>]*role="switch"/)?.slice(1).find(Boolean);

  test("on for a set switch, and for an old «Ιδιορρυθμία» of 7 or more while the switch was never set", () => {
    const risky = renderToString(<FloorRiskSwitch profile={{ crowd_risk: "risky" }} onWrite={noop} />);
    expect(checked(risky)).toBe("true");
    expect(risky).not.toContain("παλιά «Ιδιορρυθμία»");
    const inherited = renderToString(<FloorRiskSwitch profile={{ weirdness: 8 }} onWrite={noop} />);
    expect(checked(inherited)).toBe("true");
    expect(inherited).toMatch(/Μετρά ως ρίσκο από την παλιά «Ιδιορρυθμία» \((<!-- -->)?8(<!-- -->)?\), μέχρι να διαλέξεις\./);
  });

  test("off for «ok» whatever the old value, and for a track never judged, which never reads «όχι»", () => {
    const ok = renderToString(<FloorRiskSwitch profile={{ crowd_risk: "ok", weirdness: 9 }} onWrite={noop} />);
    expect(checked(ok)).toBe("false");
    expect(ok).not.toContain("παλιά «Ιδιορρυθμία»");
    for (const profile of [null, {}, { weirdness: 6 }]) {
      const html = renderToString(<FloorRiskSwitch profile={profile} onWrite={noop} />);
      expect(checked(html)).toBe("false");
      expect(html).toContain(FLOOR_RISK_MEANING);
      expect(html).not.toContain("όχι");
      expect(html).not.toContain("παλιά «Ιδιορρυθμία»");
    }
  });

  test("on stores «risky», off stores «ok», never empty", () => {
    expect(floorRiskAction(true)).toEqual({ patch: { crowd_risk: "risky" }, label: "ρίσκο για το floor", optimistic: false });
    expect(floorRiskAction(false)).toEqual({ patch: { crowd_risk: "ok" }, label: "χωρίς ρίσκο για το floor", optimistic: false });
  });
});
