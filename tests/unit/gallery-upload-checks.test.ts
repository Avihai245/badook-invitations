import { describe, expect, it } from 'vitest';
import { prepare, sniffType } from '@/features/live-gallery/client/process';
import { decide, type ModerationInput } from '@/features/live-gallery/moderation';

// What a guest's phone lets into the queue, and why the host sees what they see (council m67-d0,
// m68-d1): a file named party.jpg that is a web page or a PDF is no photo — refused before it is queued,
// like notes.txt — while a real HEIC this browser can't open still goes, as its original alone; and such
// a photo with the automatic check on is held for "a format the browser doesn't show", not for "the
// automatic check failed" (it never ran: there was nothing to look at).

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const pad = (b: Uint8Array, n = 64) => {
  const out = new Uint8Array(Math.max(n, b.length));
  out.set(b);
  return out;
};

const HTML = pad(bytes('<!doctype html><html><head><title>party</title></head><body>'));
const PDF = pad(bytes('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj'));
const JPEG = pad(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JFIF'));
const HEIC = pad(bytes([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic'));
// an old QuickTime movie: its first box is not `ftyp`
const OLD_MOV = pad(bytes([0, 0, 0, 8], 'wide', [0, 0, 0, 16], 'mdat'));

describe('sniffType', () => {
  it('a "photo" without a photo signature is not a photo, whatever its name or declared type', () => {
    expect(sniffType(HTML, 'image/jpeg', 'party.jpg')).toBeNull();
    expect(sniffType(PDF, 'image/jpeg', 'party.jpg')).toBeNull();
    expect(sniffType(HTML, '', 'party.png')).toBeNull();
    expect(sniffType(PDF, 'image/heic', 'IMG_1.HEIC')).toBeNull();
    expect(sniffType(HTML, 'image/webp', 'x.webp')).toBeNull();
  });

  it('the bytes decide for real files', () => {
    expect(sniffType(JPEG, 'application/octet-stream', 'IMG_1')).toBe('image/jpeg');
    expect(sniffType(HEIC, 'image/heic', 'IMG_9001.HEIC')).toBe('image/heic');
  });

  it("a video the bytes don't name goes by its declared type or name (old QuickTime files)", () => {
    expect(sniffType(OLD_MOV, 'video/quicktime', 'clip.mov')).toBe('video/quicktime');
    expect(sniffType(OLD_MOV, '', 'clip.mov')).toBe('video/quicktime');
    expect(sniffType(HTML, 'text/plain', 'notes.txt')).toBeNull();
  });
});

describe('prepare', () => {
  it('refuses party.jpg made of HTML or PDF before it is queued', async () => {
    const asFile = (b: Uint8Array, name: string, type: string) =>
      new File([b as Uint8Array<ArrayBuffer>], name, { type });
    expect(await prepare(asFile(pad(HTML, 2120), 'party.jpg', 'image/jpeg'))).toBe('unsupported');
    expect(await prepare(asFile(pad(PDF, 2048), 'party.jpg', 'image/jpeg'))).toBe('unsupported');
  });
});

describe('the automatic check on a photo with no preview', () => {
  const heic: ModerationInput = {
    mode: 'instant',
    kind: 'image',
    preview: false,
    metrics: null,
    nearest: null,
    ai: { status: 'skipped', why: 'no_preview' },
  };

  it('is held for its format, not as a failed check', () => {
    const d = decide(heic);
    expect(d).toMatchObject({ status: 'pending', reason: 'no_preview' });
    // the record still says the check was skipped, and why
    expect(d.checks.find((c) => c.check === 'ai')).toMatchObject({
      result: 'skipped',
      detail: { why: 'no_preview' },
    });
  });

  it('a check that could not run for another reason still says so', () => {
    expect(decide({ ...heic, preview: true, ai: { status: 'skipped', why: 'daily_limit' } })).toMatchObject({
      status: 'pending',
      reason: 'unchecked',
    });
    expect(decide({ ...heic, preview: true, ai: { status: 'error', error: 'timeout' } }).reason).toBe(
      'unchecked',
    );
  });
});
