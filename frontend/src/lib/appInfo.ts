/** What the «Σχετικά με το CrateMind» window says about this build and where it runs. */

/** The app version, from frontend/package.json at build time ("" outside a Vite build, e.g. unit tests). */
export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" && __APP_VERSION__ ? __APP_VERSION__ : "";
export const CHANGELOG_PATH = "/changelog";
export const CHANGELOG_TITLE = "Ιστορικό εκδόσεων";
/** The repository on GitHub: the About window's links and the «Πρώτα βήματα» window's links to other files. */
export const REPOSITORY = "https://github.com/silver-gr/CrateMind";

/** Short git commit of the build, with "+" for uncommitted changes; "" when the build had no git. */
export const APP_COMMIT = typeof __APP_COMMIT__ !== "undefined" && __APP_COMMIT__ ? __APP_COMMIT__ : "";

/** The version as the top bar's wordmark carries it: «v0.10» from "0.10.0", «v1.0-rc.1» from "1.0.0-rc.1"; "" for anything else. */
export function shortVersion(version: string): string {
  const match = /^(\d+)\.(\d+)\.\d+(?:-([0-9A-Za-z.]+))?$/.exec(version.trim());
  return match ? `v${match[1]}.${match[2]}${match[3] ? `-${match[3]}` : ""}` : "";
}

/**
 * The owner's one exception (2026-12-07): the wordmark says «v1.0-rc.1» for the 1.0 release screenshots while the build
 * is still 0.10.0. Set it to null for the release; from then on the wordmark shows the build's own version.
 * `tests/wordmarkVersion.test.ts` fails once package.json holds a stable 1.0.0 or later while this is still set.
 */
export const WORDMARK_VERSION_OVERRIDE: string | null = null;
export const WORDMARK_VERSION = shortVersion(WORDMARK_VERSION_OVERRIDE ?? APP_VERSION);

/**
 * The wordmark's version in its two parts (the owner, 2026-12-07: «v1.0» set apart from the pre-release tag): «v1.0»
 * and «RC1» from «v1.0-rc.1» (the tag in capitals, its dots dropped), «v0.10» and "" from «v0.10».
 */
export function versionParts(short: string): { base: string; tag: string } {
  const cut = short.indexOf("-");
  if (cut < 0) return { base: short, tag: "" };
  return { base: short.slice(0, cut), tag: short.slice(cut + 1).replace(/\./g, "").toUpperCase() };
}
export const WORDMARK_VERSION_PARTS = versionParts(WORDMARK_VERSION);

const ABOUT_EVENT = "cm:about";

/** Open the About window from anywhere (the native menu dispatches the same event). */
export function openAbout(): void {
  window.dispatchEvent(new Event(ABOUT_EVENT));
}

export function onAboutRequest(listener: () => void): () => void {
  window.addEventListener(ABOUT_EVENT, listener);
  return () => window.removeEventListener(ABOUT_EVENT, listener);
}

const RELEASE_HISTORY_EVENT = "cm:release-history";

export function openReleaseHistory(version?: string): void {
  window.dispatchEvent(new CustomEvent(RELEASE_HISTORY_EVENT, { detail: version }));
}

export function onReleaseHistoryRequest(listener: (version?: string) => void): () => void {
  const receive = (event: Event) => listener((event as CustomEvent<string | null>).detail ?? undefined);
  window.addEventListener(RELEASE_HISTORY_EVENT, receive);
  return () => window.removeEventListener(RELEASE_HISTORY_EVENT, receive);
}

const PLATFORMS: Record<string, string> = { macos: "macOS", windows: "Windows", linux: "Linux" };

function cpuLabel(platform: string | undefined, arch: string | undefined): string | undefined {
  if (arch === "aarch64" || arch === "arm64" || arch === "arm") return platform === "macos" ? "Apple Silicon" : "ARM64";
  if (arch === "x86_64" || arch === "x86") return platform === "macos" ? "Intel" : "x64";
  return undefined;
}

function platformFromUserAgent(userAgent: string): string | undefined {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Android|iPhone|iPad/i.test(userAgent)) return undefined;
  if (/Mac OS X|Macintosh/i.test(userAgent)) return "macos";
  if (/Linux/i.test(userAgent)) return "linux";
  return undefined;
}

/**
 * «Desktop · macOS · Apple Silicon» or «Web · Windows». `nativeHost` is "os arch" as the desktop shell reports it
 * (`<html data-native-host>`, set by native/src-tauri); `browserArch` is the browser's own answer where it has one
 * (Chromium's `userAgentData`). The CPU is left out when nobody knows it: Safari and the macOS WebView do not tell.
 */
export function runtimeLabel(input: { desktop: boolean; nativeHost?: string; userAgent?: string; browserArch?: string }): string {
  const [os, arch] = (input.nativeHost ?? "").split(" ");
  const platform = os && PLATFORMS[os] ? os : platformFromUserAgent(input.userAgent ?? "");
  const cpu = cpuLabel(platform, arch || input.browserArch);
  return [input.desktop ? "Desktop" : "Web", platform ? PLATFORMS[platform] : undefined, cpu].filter(Boolean).join(" · ");
}
