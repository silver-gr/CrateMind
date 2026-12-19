import { Link } from "react-router-dom";
import { availabilityLabels } from "./CompletenessControls";
import { serviceLabel } from "./collections/kit";
import type { SoundCloudConfirmedMetadata } from "../lib/types";
import { InspectorSection } from "./InspectorSection";
import { FileFact } from "./TrackFileFacts";
import { NumberCount } from "./ui/NumberCount";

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

export default function CanonicalTrackCard({ value, soundcloud }: {
  value: Canonical;
  soundcloud?: SoundCloudConfirmedMetadata | null;
}) {
  const collectionCount = new Set(value.collection_memberships?.map((collection) => collection.id)).size;
  const otherProviders = value.providers.filter((provider) => (
    provider.service !== "local" && !(provider.service === "soundcloud" && (
      provider.id === soundcloud?.counter_source_id || provider.id === soundcloud?.track.urn
    ))
  ));
  return (
    <div className="border-t border-cm-border pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-ui font-medium">
        {value.availability && <p className="text-cm-text">{availabilityLabels[value.availability.state]}</p>}
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <Link className="text-cm-cyan underline underline-offset-2" to={`/canonical?id=${encodeURIComponent(value.recording_id)}`}>
            Λίστες (<NumberCount value={collectionCount} />)
          </Link>
          <Link className="text-cm-cyan underline underline-offset-2" to={`/provenance?recording=${encodeURIComponent(value.recording_id)}`}>
            Προέλευση
          </Link>
        </div>
      </div>
      {otherProviders.length > 0 && (
        <div className="-mx-3 -mb-3 mt-1">
          <InspectorSection title="Άλλες πηγές">
            <div className="divide-y divide-cm-border">
              {otherProviders.map((provider) => {
                const popularity = Array.isArray(provider.popularity) ? null : provider.popularity;
                return (
                  <div key={provider.id} className="space-y-1.5 py-2 first:pt-0 last:pb-0">
                    {provider.url ? (
                      <a href={provider.url} target="_blank" rel="noreferrer" className="text-cm-cyan underline underline-offset-2">
                        {serviceLabel(provider.service)}
                      </a>
                    ) : <span>{serviceLabel(provider.service)}</span>}
                    {provider.liked_in.length > 0 && <p className="text-xs text-cm-muted">Αποθηκευμένο στα αγαπημένα</p>}
                    {provider.service === "soundcloud" && popularity && (
                      <dl className="space-y-1.5">
                        <FileFact label="Ακροάσεις">{popularity.playback_count == null ? "—" : <NumberCount value={popularity.playback_count} />}</FileFact>
                        <FileFact label="Μου αρέσει">{popularity.likes_count == null ? "—" : <NumberCount value={popularity.likes_count} />}</FileFact>
                        <FileFact label="Κοινοποιήσεις">{popularity.reposts_count == null ? "—" : <NumberCount value={popularity.reposts_count} />}</FileFact>
                      </dl>
                    )}
                  </div>
                );
              })}
            </div>
          </InspectorSection>
        </div>
      )}
    </div>
  );
}
