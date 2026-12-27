// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GalleryVideo, framed } from '@/features/live-gallery/ui/GalleryVideo';

const URL_ = 'https://x.test/object/sign/gallery-originals/a/b.mov?token=abc';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a video in the gallery shows a picture before it plays', () => {
  it('with no still, a frame of its start is asked for; the signed link itself is untouched', () => {
    const { container } = render(<GalleryVideo video={URL_} poster={null} className="" item="i1" />);
    const v = container.querySelector('video')!;
    expect(v.getAttribute('src')).toBe(`${URL_}#t=0.1`);
    expect(new URL(v.src).search).toBe('?token=abc');
    expect(v.hasAttribute('poster')).toBe(false);
    expect(v.dataset.item).toBe('i1');
  });

  it('with a still, the still is shown and the video starts at its start', () => {
    const { container } = render(<GalleryVideo video={URL_} poster="https://x.test/p.jpg" className="" />);
    const v = container.querySelector('video')!;
    expect(v.getAttribute('src')).toBe(URL_);
    expect(v.getAttribute('poster')).toBe('https://x.test/p.jpg');
    expect(framed(`${URL_}#t=3`, null)).toBe(`${URL_}#t=3`);
  });

  it('a video that did not load tries again three times and then stops', () => {
    vi.useFakeTimers();
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const { container } = render(<GalleryVideo video={URL_} poster={null} className="" />);
    const v = container.querySelector('video')!;
    for (let i = 0; i < 5; i++) {
      fireEvent.error(v);
      act(() => void vi.advanceTimersByTime(60_000));
    }
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('a video this browser cannot decode is left alone, and so is one that left the page', () => {
    vi.useFakeTimers();
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const a = render(<GalleryVideo video={URL_} poster={null} className="" />);
    const v = a.container.querySelector('video')!;
    Object.defineProperty(v, 'error', { value: { code: 3 }, configurable: true });
    fireEvent.error(v);
    vi.advanceTimersByTime(60_000);
    const b = render(<GalleryVideo video={URL_} poster={null} className="" />);
    fireEvent.error(b.container.querySelector('video')!);
    b.unmount();
    vi.advanceTimersByTime(60_000);
    expect(load).not.toHaveBeenCalled();
  });
});
