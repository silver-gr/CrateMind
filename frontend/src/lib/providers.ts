/** The music services the identity library knows, in the order the pages list them: the twin of `PROVIDERS` in
 *  backend/app/services/identity_library.py (its name and the hosts of its record links), compared by
 *  tests/providerTwin.test.ts through backend/tests/fixtures/twins/provider_vectors.json. */
export const PROVIDERS: Record<string, { label: string; hosts: readonly string[] }> = {
  spotify: { label: "Spotify", hosts: ["open.spotify.com"] },
  soundcloud: { label: "SoundCloud", hosts: ["soundcloud.com"] },
  youtube: { label: "YouTube", hosts: ["music.youtube.com", "www.youtube.com"] },
};

export const PROVIDER_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(PROVIDERS).map(([service, { label }]) => [service, label]),
);

const HOSTS = new Set(Object.values(PROVIDERS).flatMap(({ hosts }) => hosts));

/** A record link the pages open: https on one of the services' own hosts. */
export function isProviderLink(url: string | null | undefined): url is string {
  const match = /^https:\/\/([^/?#]+)\//.exec(url || "");
  return !!match && HOSTS.has(match[1]);
}
