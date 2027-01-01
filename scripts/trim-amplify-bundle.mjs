#!/usr/bin/env node
/**
 * Runs in the Amplify build right after `npm run build` (amplify.yml). Amplify refuses an SSR build
 * whose output is over 220 MB (230,686,720 bytes); this takes out what the deployed server never uses:
 *
 *   · the CSS copied into each route handler's client reference manifest. `experimental.inlineCss`
 *     (docs/performance.md) puts the content of the CSS files into every route's
 *     `*_client-reference-manifest.js`, route handlers (`route.ts`) included: ~370 KB of the site's
 *     layouts' CSS in each of them (175 handlers, ~64 MB). Only a page's render reads that CSS
 *     (next/dist/server/app-render/get-css-inlined-link-tags.js, from the page's own manifest); a
 *     route handler never renders it. Pages keep theirs, so every page is inlined as before.
 *   · sharp's build for musl Linux (Alpine). Amplify's server runs on glibc Linux, where sharp loads
 *     @img/sharp-linux-x64 and @img/sharp-libvips-linux-x64; the musl pair (~18 MB) is never loaded.
 *     Amplify's own troubleshooting page has unused binaries deleted after the build the same way.
 *
 * Never runs locally (package.json's build is unchanged). `node scripts/trim-amplify-bundle.mjs [dir]`.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROUTE_MANIFEST = 'route_client-reference-manifest.js';
const PREFIX = 'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});';
const MUSL_PACKAGES = [
  'node_modules/@img/sharp-libvips-linuxmusl-x64',
  'node_modules/@img/sharp-linuxmusl-x64',
];

/** The manifests in one manifest file's text, as { routeKey: manifest }. Throws on an unknown format. */
export function readManifestFile(text) {
  if (!text.startsWith(PREFIX)) throw new Error('unknown client reference manifest format');
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(text, sandbox, { timeout: 5000 });
  const manifests = sandbox.__RSC_MANIFEST;
  if (!manifests || typeof manifests !== 'object' || !Object.keys(manifests).length)
    throw new Error('client reference manifest file defines no manifest');
  return manifests;
}

/**
 * A route handler's manifest file without the copied CSS: the same file, with `entryCSSFiles` empty.
 * Returns null when there is nothing to take out. Throws when the file is not a route handler's.
 */
export function trimRouteManifest(text) {
  const manifests = readManifestFile(text);
  let changed = false;
  let out = PREFIX;
  for (const [key, manifest] of Object.entries(manifests)) {
    if (!key.endsWith('/route')) throw new Error(`not a route handler's manifest: ${key}`);
    if (manifest.entryCSSFiles && Object.keys(manifest.entryCSSFiles).length) changed = true;
    out += `globalThis.__RSC_MANIFEST[${JSON.stringify(key)}]=${JSON.stringify({ ...manifest, entryCSSFiles: {} })};`;
  }
  return changed ? out : null;
}

function routeManifests(dir) {
  const found = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === ROUTE_MANIFEST) found.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return found;
}

function dirSize(p) {
  const s = statSync(p);
  if (!s.isDirectory()) return s.size;
  return readdirSync(p).reduce((sum, name) => sum + dirSize(join(p, name)), 0);
}

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

export function trimBundle(root) {
  const dist = join(root, process.env.NEXT_DIST_DIR || '.next');
  if (!existsSync(join(dist, 'BUILD_ID'))) throw new Error(`no finished Next.js build in ${dist}`);

  let saved = 0;
  let trimmed = 0;
  for (const file of routeManifests(join(dist, 'server', 'app'))) {
    const text = readFileSync(file, 'utf8');
    const next = trimRouteManifest(text);
    if (next === null) continue;
    readManifestFile(next); // the new file still loads, with the same routes
    writeFileSync(file, next);
    saved += Buffer.byteLength(text) - Buffer.byteLength(next);
    trimmed++;
  }
  console.log(`route handler manifests: ${trimmed} without copied CSS, ${mb(saved)} less`);

  let musl = 0;
  for (const rel of MUSL_PACKAGES) {
    const p = join(root, rel);
    if (!existsSync(p)) continue;
    musl += dirSize(p);
    rmSync(p, { recursive: true, force: true });
  }
  console.log(`sharp's musl (Alpine) build: ${mb(musl)} less`);
  const cache = join(dist, 'cache');
  const size = dirSize(dist) - (existsSync(cache) ? dirSize(cache) : 0);
  console.log(`.next without its cache: ${mb(size)} (Amplify counts it with node_modules, up to 220 MB)`);
  return { trimmed, saved, musl };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    trimBundle(resolve(process.argv[2] || '.'));
  } catch (error) {
    console.error(`trim-amplify-bundle: ${error.message}`);
    process.exit(1);
  }
}
