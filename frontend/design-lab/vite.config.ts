import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spectrum, tracks } from "./fixtures.ts";

const root = fileURLToPath(new URL(".", import.meta.url));
const strips = Object.fromEntries(tracks.map(track => {
  const { rms, duration } = spectrum(track);
  const bytes = Buffer.alloc(256);
  for (let i = 0; i < 128; i++) {
    bytes[2 * i] = rms[16 * i];
    bytes[2 * i + 1] = (21 + Math.round(5 * Math.sin(i / 8 + track.id))) * 8 + 5;
  }
  return [track.id, { duration, strip: bytes.toString("base64") }];
}));

// Geometric record sleeves, keyed only by the fixture number.
function sleeve(id: number) {
  const hue = id * 83 % 360;
  const rings = Array.from({ length: 28 }, (_, i) =>
    `<ellipse rx="${17 + i * 1.4}" ry="${8 + i * .72}" transform="rotate(${i * (id % 5 + 2)})"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <linearGradient id="sky" x2="0.35" y2="1"><stop stop-color="hsl(${hue} 85% 50%)"/><stop offset="1" stop-color="hsl(${hue+60} 88% 9%)"/></linearGradient>
    <rect width="100" height="100" fill="url(#sky)"/>
    <g transform="translate(50 50) rotate(${id * 17})" fill="none" stroke="hsl(${hue+115} 93% 78%)" stroke-width=".66">${rings}</g>
    <circle cx="50" cy="50" r="6" fill="hsl(${hue+160} 90% 80%)"/>
  </svg>`;
}

export default defineConfig(({ command }) => {
  if (command !== "serve") throw new Error("The lab is dev-only.");
  return {
    root, publicDir: "../public", cacheDir: "../node_modules/.vite-lab",
    define: { __FIXTURE_SERVER__: "true", __MAXIMIZER__: "false" },
    resolve: { alias: [
      { find: /^.*\/preferenceStorage$/, replacement: resolve(root, "memory.ts") },
      { find: "@", replacement: resolve(root, "../src") },
    ] },
    server: {
      host: "127.0.0.1", port: 5186, strictPort: true,
      fs: { allow: [resolve(root, ".."), realpathSync(resolve(root, "../node_modules"))] },
    },
    plugins: [react(), tailwindcss(), {
      name: "fixture-only",
      configureServer(server) {
        // No API proxy. Fail closed even if another local app is running.
        server.middlewares.use("/api", (req, res) => {
          if (req.method !== "GET") return res.writeHead(405).end();
          const path = req.url?.split("?")[0];
          const id = Number(path?.match(/^\/tracks\/(\d+)\/artwork$/)?.[1]);
          if (tracks.some(t => t.id === id)) return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(sleeve(id));
          if (path === "/tracks/waveform-strips" || path === "/tracks/structures") {
            return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(path.endsWith("strips") ? strips : {}));
          }
          res.writeHead(404).end();
        });
      },
    }],
  };
});
