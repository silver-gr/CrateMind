import { PROVIDER_LABELS } from "./providers";

/** Display aliases only; provider IDs and grouping keys remain source evidence. */
export function collectionAccountLabel(service: string, account?: string | number | null, fallback = "Προσωπική λίστα") {
  return account == null || account === "" ? fallback : String(account);
}

/** Provider relationship keys from a collection's provenance; unknown keys are left out rather than shown raw. */
const RELATIONSHIPS: Record<string, string> = {
  owned: "Δική σου",
  private: "Ιδιωτική",
  public: "Δημόσια",
  saved: "Αποθηκευμένη",
  liked_tracks: "Likes",
  "liked/saved": "Αγαπημένη ή αποθηκευμένη",
  saved_playlist_ownership_unknown: "Αποθηκευμένη, άγνωστος ιδιοκτήτης",
  reposted: "Αναδημοσιευμένη",
  reposts: "Αναδημοσιεύσεις",
  system: "Λίστα της υπηρεσίας",
  // The songs saved to a YouTube Music library: no like, so they never make a track «liked».
  library_songs: "Βιβλιοθήκη YouTube Music",
};
export function relationshipLabels(keys?: string[] | null) {
  return (keys || []).map((key) => RELATIONSHIPS[key]).filter(Boolean).join(" · ");
}

export function collectionOriginLabel(collection: {service:string; source_services?:string[]; source_accounts?:string[]; provenance?:{account?:string}}) {
  const names:Record<string,string>={...PROVIDER_LABELS,cratemind:'CrateMind'};
  const services=collection.source_services?.length?collection.source_services:[collection.service];
  const original=services.filter(service=>service!=='cratemind');
  const visible=original.length?original:services;
  const accounts=collection.source_accounts?.length?collection.source_accounts:collection.provenance?.account?[collection.provenance.account]:[];
  return [visible.map(service=>names[service]||service).join(' + '),...accounts.map(account=>collectionAccountLabel(visible.includes('soundcloud')?'soundcloud':visible[0],account,''))].join(' · ');
}
