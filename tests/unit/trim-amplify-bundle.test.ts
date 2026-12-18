import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs build script
import { readManifestFile, trimBundle, trimRouteManifest } from '../../scripts/trim-amplify-bundle.mjs';

// The Amplify build takes the copied CSS out of the route handlers' manifests and sharp's musl build
// out of node_modules (scripts/trim-amplify-bundle.mjs, run by amplify.yml after `npm run build`).

const PREFIX = 'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});';
const css = {
  '/src/app/(site)/layout': [{ path: 'static/css/a.css', inlined: true, content: 'body{}'.repeat(50) }],
};
const manifestFile = (key: string, entryCSSFiles: object = css) =>
  `${PREFIX}globalThis.__RSC_MANIFEST[${JSON.stringify(key)}]=${JSON.stringify({
    moduleLoading: { prefix: '/_next/' },
    clientModules: { a: { id: '1', chunks: ['c1'] } },
    ssrModuleMapping: { '1': { '*': { id: '2' } } },
    entryCSSFiles,
  })};`;

describe('trim Amplify bundle', () => {
  it("empties a route handler's copied CSS and keeps the rest of its manifest", () => {
    const before = manifestFile('/api/x/route');
    const after = trimRouteManifest(before);
    expect(after).not.toBeNull();
    expect(after.length).toBeLessThan(before.length);
    const was = readManifestFile(before)['/api/x/route'];
    const now = readManifestFile(after)['/api/x/route'];
    expect(now.entryCSSFiles).toEqual({});
    expect({ ...now, entryCSSFiles: was.entryCSSFiles }).toEqual(was);
  });

  it('leaves a manifest with no CSS as it is', () => {
    expect(trimRouteManifest(manifestFile('/api/x/route', {}))).toBeNull();
  });

  it("refuses a page's manifest and an unknown format", () => {
    expect(() => trimRouteManifest(manifestFile('/(site)/page'))).toThrow(/not a route handler/);
    expect(() => trimRouteManifest('module.exports = {}')).toThrow(/unknown/);
  });

  it("trims only the route handlers in a build, keeps pages' CSS, and removes sharp's musl build", () => {
    const root = mkdtempSync(join(tmpdir(), 'trim-bundle-'));
    const app = join(root, '.next', 'server', 'app');
    mkdirSync(join(app, 'api', 'x'), { recursive: true });
    mkdirSync(join(app, 'p'), { recursive: true });
    writeFileSync(join(root, '.next', 'BUILD_ID'), 'id');
    writeFileSync(join(app, 'api', 'x', 'route_client-reference-manifest.js'), manifestFile('/api/x/route'));
    const page = manifestFile('/p/page');
    writeFileSync(join(app, 'p', 'page_client-reference-manifest.js'), page);
    for (const pkg of ['sharp-libvips-linuxmusl-x64', 'sharp-linuxmusl-x64', 'sharp-linux-x64']) {
      mkdirSync(join(root, 'node_modules', '@img', pkg, 'lib'), { recursive: true });
      writeFileSync(join(root, 'node_modules', '@img', pkg, 'lib', 'x.so'), 'binary');
    }

    const result = trimBundle(root);

    expect(result.trimmed).toBe(1);
    expect(result.saved).toBeGreaterThan(0);
    const route = readManifestFile(
      readFileSync(join(app, 'api', 'x', 'route_client-reference-manifest.js'), 'utf8'),
    );
    expect(route['/api/x/route'].entryCSSFiles).toEqual({});
    expect(readFileSync(join(app, 'p', 'page_client-reference-manifest.js'), 'utf8')).toBe(page);
    expect(existsSync(join(root, 'node_modules', '@img', 'sharp-libvips-linuxmusl-x64'))).toBe(false);
    expect(existsSync(join(root, 'node_modules', '@img', 'sharp-linuxmusl-x64'))).toBe(false);
    expect(existsSync(join(root, 'node_modules', '@img', 'sharp-linux-x64', 'lib', 'x.so'))).toBe(true);
  });

  it('refuses a folder with no finished build', () => {
    expect(() => trimBundle(mkdtempSync(join(tmpdir(), 'trim-empty-')))).toThrow(/no finished/);
  });
});
