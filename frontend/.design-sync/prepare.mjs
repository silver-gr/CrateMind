// Writes what design-sync reads from the Vite build (run after `bun run build`,
// before the declaration emit; see cfg.buildCmd):
// - .design-sync/compiled.css (cfg.cssEntry): the build's stylesheet without its
//   @font-face rules;
// - .design-sync/fonts.css (cfg.extraFonts, gitignored): those @font-face rules,
//   pointed at the woff2 files in dist/assets/. The fontsource CSS in
//   node_modules can't be used: node_modules is a symlink to a build cache
//   outside the repo, which the converter refuses to read;
// - index.d.ts beside package.json (gitignored): the converter's type entry,
//   re-exporting the declarations `tsc -p .design-sync/tsconfig.dts.json`
//   emits for the barrel into dist/types/ (the app ships no .d.ts of its own).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const assets = new URL('../dist/assets/', import.meta.url);
const names = readdirSync(assets).filter((n) => /^index-.*\.css$/.test(n));
if (names.length !== 1) {
  console.error(`expected one dist/assets/index-*.css, found ${names.length}: run bun run build first`);
  process.exit(1);
}
const built = readFileSync(new URL(names[0], assets), 'utf8');
const faceRx = /@font-face\{[^}]*\}/g;
const faces = built.match(faceRx) ?? [];
const css = built.replace(faceRx, '');
writeFileSync(new URL('compiled.css', import.meta.url), css);
writeFileSync(
  new URL('fonts.css', import.meta.url),
  faces.map((f) => f.replaceAll('url(/assets/', 'url(../dist/assets/')).join('\n') + '\n',
);
writeFileSync(new URL('../index.d.ts', import.meta.url), 'export * from "./dist/types/.ds-entry";\n');
console.log(`compiled.css (${css.length} bytes) and fonts.css (${faces.length} @font-face) from ${names[0]}`);
