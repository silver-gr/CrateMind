import { Link } from "react-router-dom";
import { availabilityLabels } from "./CompletenessControls";
import { LINK, fmt, serviceLabel } from "./collections/kit";
import { cn } from "../lib/cn";
import { cardLine, useCardLines, type LiveCardLine } from "../lib/liveLists";
import { isProviderLink } from "../lib/providers";
import type { SoundCloudConfirmedMetadata } from "../lib/types";
import { InspectorSection } from "./InspectorSection";
import { FileFact } from "./TrackFileFacts";

export type Canonical = {
  collection_memberships?: { id: string }[];
  availability?: { state: string };
  artist: string;
  title: string;
  recording_id: string;
  credits: { name: string; role: string }[];
  providers: {
    id: string;
    service: string;
    url: string | null;
    popularity: Record<string, number> | unknown[] | null;
    liked_in: { provenance: { account?: string } }[];
  }[];
};

/** «Ζωντανές λίστες»: where a service has the track now, whole in one block link. */
function LiveLine({ line }: { line: LiveCardLine }) {
  const box = "block leading-5 wrap-anywhere";
  return (
    <div className="py-2 first:pt-0 last:pb-0" data-live-line={line.service}>
      {isProviderLink(line.url)
        ? <a href={line.url} target="_blank" rel="noreferrer" className={cn(LINK, box)}>{cardLine(line)}</a>
        : <span className={box}>{cardLine(line)}</span>}
    </div>
  );
}

export default function CanonicalTrackCard({ value, soundcloud, live }: {
  value: Canonical;
  soundcloud?: SoundCloudConfirmedMetadata | null;
  live?: LiveCardLine[];
}) {
  const liveLines = useCardLines(live);
  const collectionCount = new Set(value.collection_memberships?.map((collection) => collection.id)).size;
  const otherProviders = value.providers.filter((provider) => (
    provider.service !== "local" && !(provider.service === "soundcloud" && (
      provider.id === soundcloud?.counter_source_id || provider.id === soundcloud?.track.urn
    ))
  ));
  return (
    <div className="border-t border-cm-border pt-3">
      {/* Whole pixels: boxes of fixed or filled width, never as wide as their text. */}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-ui font-medium">
        {value.availability && <p className="min-w-0 flex-[1_1_190px] text-cm-text">{availabilityLabels[value.availability.state]}</p>}
        <div className="flex w-40 gap-x-3">
          <Link className="w-20 text-cm-cyan tabular-nums underline underline-offset-2" to={`/canonical?id=${encodeURIComponent(value.recording_id)}`}>
            Λίστες ({fmt(collectionCount)})
          </Link>
          <Link className="w-[68px] text-cm-cyan underline underline-offset-2" to={`/provenance?recording=${encodeURIComponent(value.recording_id)}`}>
            Προέλευση
          </Link>
        </div>
      </div>
      {otherProviders.length + liveLines.length > 0 && (
        <div className="-mx-3 -mb-3 mt-1">
          <InspectorSection title="Άλλες πηγές">
            <div className="divide-y divide-cm-border">
              {otherProviders.map((provider) => {
                const popularity = Array.isArray(provider.popularity) ? null : provider.popularity;
                return (
                  <div key={provider.id} className="space-y-1.5 py-2 first:pt-0 last:pb-0">
                    {provider.url ? (
                      <a href={provider.url} target="_blank" rel="noreferrer" className="block text-cm-cyan underline underline-offset-2">
                        {serviceLabel(provider.service)}
                      </a>
                    ) : <span className="block">{serviceLabel(provider.service)}</span>}
                    {provider.liked_in.length > 0 && <p className="text-xs text-cm-muted">Αποθηκευμένο στα αγαπημένα</p>}
                    {provider.service === "soundcloud" && popularity && (
                      <dl className="space-y-1.5 tabular-nums">
                        <FileFact label="Ακροάσεις">{popularity.playback_count == null ? "—" : fmt(popularity.playback_count)}</FileFact>
                        <FileFact label="Μου αρέσει">{popularity.likes_count == null ? "—" : fmt(popularity.likes_count)}</FileFact>
                        <FileFact label="Κοινοποιήσεις">{popularity.reposts_count == null ? "—" : fmt(popularity.reposts_count)}</FileFact>
                      </dl>
                    )}
                  </div>
                );
              })}
              {liveLines.map(line => <LiveLine key={line.service} line={line} />)}
            </div>
          </InspectorSection>
        </div>
      )}
    </div>
  );
}
