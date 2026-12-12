import { libraryPresets } from "@/lib/profileCopy";
import { boundsFromQuery, foldText, tokenizeQuery, type QueryToken } from "@/lib/queryGrammar";
import type { Track } from "@/lib/types";
import { tracks } from "./fixtures";

// Only predicates backed by fixture fields. In particular there is no play-history database.
export const presets = libraryPresets("dj").filter(p => !/recent|risky|sort:/.test(p.q));

function matches(track: Track, { field, value, quoted }: QueryToken) {
  const text = foldText(value);
  const key = field?.toLowerCase();
  switch (key) {
    case "role": return track.set_role === text;
    case "status": return text.split(",").includes(track.personal_status ?? "unknown");
    case "key": return text.split(",").includes(foldText(track.key_text ?? ""));
    case "artist": case "title": case "substyle":
      return foldText((key === "artist" ? track.artist : key === "title" ? track.title : track.psy_substyle) ?? "").includes(text);
    case "bpm": case "energy": case "darkness": case "melody": {
      const range = boundsFromQuery(key + ":" + value, key, 0, key === "bpm" ? 300 : 10);
      const n = track[key];
      return !!range && n != null && n >= range[0] && n <= range[1];
    }
    default:
      if (!quoted) {
        if (text === "weapons") return track.personal_status === "weapon";
        if (text === "approved") return track.personal_status === "approved";
        if (text === "untagged") return track.personal_status === "unknown";
        if (text === "never_played") return track.play_count === 0;
      }
      return foldText([track.title, track.artist, track.psy_substyle, track.bpm, track.key_text].join(" ")).includes(text);
  }
}

// The filters emit runs like “role:opener OR role:bridge”, combined with other fields by AND.
export function results(query: string) {
  const groups: QueryToken[][] = [];
  let join = false;
  for (const token of tokenizeQuery(query)) {
    if (!token.quoted && !token.field && token.value === "OR") { join = true; continue; }
    if (!join || !groups.length) groups.push([]);
    groups[groups.length - 1].push(token);
    join = false;
  }
  return tracks.filter(t => groups.every(group => group.some(token => token.neg !== matches(t, token))));
}

export const crates = [
  { name: "Ζέσταμα", query: "bpm:135-142" },
  { name: "Αιχμή", query: "energy:9-10" },
  { name: "Μετά τα μεσάνυχτα", query: "darkness:8-10" },
].map((c, i) => ({ ...c, id: i + 1, pinned: true, sort_order: i, count: results(c.query).length }));
