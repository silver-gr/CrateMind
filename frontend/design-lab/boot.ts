// The regular app's Vite server can also serve nested HTML. Never mount there.
declare const __FIXTURE_SERVER__: boolean;
if (import.meta.env.DEV && typeof __FIXTURE_SERVER__ !== "undefined" && __FIXTURE_SERVER__) {
  if (location.pathname.endsWith("/compare.html")) void import("./Compare");
  else void import("./main");
}
