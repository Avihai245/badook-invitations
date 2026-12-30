import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepare, type Prepared } from '@/features/live-gallery/client/process';
import { mp4 } from './media-location-fixtures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the still made on the phone that sends the video', () => {
  let played = 0;
  let drawn = 0;

  /** a <video> as on an iPhone: the header is read, but a seek ends only once it has played */
  function phoneVideo(plays: boolean) {
    const t = new EventTarget();
    Object.defineProperty(t, 'src', {
      set: () => queueMicrotask(() => t.dispatchEvent(new Event('loadedmetadata'))),
    });
    return Object.assign(t, {
      readyState: 1,
      duration: 8,
      videoWidth: 360,
      videoHeight: 480,
      currentTime: 0,
      play() {
        played++;
        if (!plays) return Promise.reject(new Error('NotAllowedError'));
        (this as unknown as { readyState: number }).readyState = 2;
        queueMicrotask(() => t.dispatchEvent(new Event('loadeddata')));
        return Promise.resolve();
      },
      pause: () => undefined,
      load: () => undefined,
      removeAttribute: () => undefined,
    });
  }
  const start = async (plays: boolean) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('document', {
      createElement: (tag: string) =>
        tag === 'video'
          ? phoneVideo(plays)
          : {
              width: 0,
              height: 0,
              getContext: () => ({ drawImage: () => drawn++ }),
              toBlob: (cb: (b: Blob) => void) => cb(new Blob(['x'], { type: 'image/jpeg' })),
            },
    });
    const file = new File([mp4().file as Uint8Array<ArrayBuffer>], 'IMG.mov', { type: 'video/quicktime' });
    let out: Prepared | string | null = null;
    void prepare(file).then((r) => (out = r));
    for (let i = 0; i < 400 && !out; i++) await vi.advanceTimersByTimeAsync(50);
    return out as unknown as Prepared;
  };
  beforeEach(() => {
    played = 0;
    drawn = 0;
  });

  it('a seek that never ends: the video is woken and its frame becomes the still', async () => {
    const p = await start(true);
    expect(played).toBe(1);
    expect(p.display).toBeInstanceOf(Blob);
    expect(p.thumb).toBeInstanceOf(Blob);
  });

  it('a phone that refuses to play: the video goes without a still, as before', async () => {
    const p = await start(false);
    expect(p.kind).toBe('video');
    expect(p.display).toBeNull();
    expect(drawn).toBe(0);
    expect(p.width).toBe(360);
  });
});
