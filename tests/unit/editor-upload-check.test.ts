import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UploadError, uploadFile } from '@/features/invitations/editor/fields/media';
import { imageSignature } from '@/features/invitations/editor/fields/prepare-image';

// A "photo" that isn't one (a text file named fake.jpg) was sent as it was, saved as the background and
// shown as a broken picture (council #25, m25-d0): it is refused before anything goes up.

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/features/invitations/app/api', () => ({ hostApi: api, loginUrl: () => '/login' }));

beforeEach(() => {
  api.mockReset();
  // the server's answer: stop there (what matters is whether the file got that far)
  api.mockResolvedValue({ status: 500, ok: false, body: { ok: false, code: 'failed' } });
});

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('a picture’s first bytes', () => {
  it('name its type, or nothing for a file that isn’t a picture', () => {
    const head = (b: number[]) => Uint8Array.from([...b, ...new Array(16).fill(0)].slice(0, 16));
    expect(imageSignature(head(JPEG))).toBe('image/jpeg');
    expect(imageSignature(head(PNG))).toBe('image/png');
    expect(imageSignature(head([...bytes('RIFF'), 0, 0, 0, 0, ...bytes('WEBP')]))).toBe('image/webp');
    expect(imageSignature(head([0, 0, 0, 0x1c, ...bytes('ftypavif')]))).toBe('image/avif');
    expect(imageSignature(head(bytes('GIF89a')))).toBe('image/gif');
    expect(imageSignature(head(bytes('hello, this is text')))).toBeNull();
    expect(imageSignature(head(bytes('<!doctype html>')))).toBeNull();
    expect(imageSignature(head(bytes('%PDF-1.7')))).toBeNull();
  });
});

describe('uploadFile', () => {
  it('refuses a "photo" that doesn’t start like one, before asking the server for anything', async () => {
    const fake = new File(['this is plain text, not a picture'], 'fake.jpg', { type: 'image/jpeg' });
    const err = await uploadFile('inv', fake).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UploadError);
    expect((err as UploadError).code).toBe('unreadable');
    expect(api).not.toHaveBeenCalled();
  });

  it('lets a real photo through to the server', async () => {
    const photo = new File([Uint8Array.from([...JPEG, 1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });
    const err = await uploadFile('inv', photo).catch((e: unknown) => e);
    expect(api).toHaveBeenCalledTimes(1);
    expect((err as UploadError).code).toBe('failed');
  });
});
