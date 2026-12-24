// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDriveId } from '@/features/live-gallery/pinned';
import { GuestTextProvider } from '@/features/live-gallery/ui/guest-text';
import { PinnedVideo } from '@/features/live-gallery/ui/guest/PinnedVideo';
import { galleryGuestHe as HE } from '@/lib/i18n/gallery-guest.he';

const FILE = 'AbC_-1234567890abcdefghijklmnopqr';
const show = (title = 'הסרטון של איתן') =>
  render(
    <GuestTextProvider locale="he">
      <PinnedVideo video={{ id: 'v1', file: FILE, title }} />
    </GuestTextProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the hosts’ video from Google Drive in the feed', () => {
  it('looks like a post of the hosts and loads no player until it is pressed', () => {
    const { container } = show();
    expect(screen.getByRole('article', { name: 'הסרטון של איתן' })).toBeTruthy();
    expect(screen.getByText(HE.stories.host)).toBeTruthy();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('img')!.getAttribute('src')).toBe(
      `https://drive.google.com/thumbnail?id=${FILE}&sz=w1000`,
    );
  });

  it('an iPhone gets the player with its own play button (a tap is not passed into the frame)', () => {
    const { container } = show();
    fireEvent.click(screen.getByTestId('pinned-play'));
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe(`https://drive.google.com/file/d/${FILE}/preview`);
    expect(frame.title).toBe('הסרטון של איתן');
    expect(screen.queryByTestId('pinned-play')).toBeNull();
  });

  it('Chrome starts it with the same tap', () => {
    vi.stubGlobal('navigator', { userAgentData: {} });
    const { container } = show();
    fireEvent.click(screen.getByTestId('pinned-play'));
    expect(container.querySelector('iframe')!.getAttribute('src')).toMatch(/\/preview\?autoplay=1$/);
  });

  it('without a still the cover stays clean, and there is always a way to Drive', () => {
    const { container } = show('');
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('pinned-play')).toBeTruthy();
    const a = screen.getByText(HE.pinned.open).closest('a')!;
    expect(a.getAttribute('href')).toBe(`https://drive.google.com/file/d/${FILE}/view`);
    expect(a.rel).toBe('noopener noreferrer');
  });

  it('only a file id is taken, never an address', () => {
    expect(isDriveId(FILE)).toBe(true);
    for (const bad of [
      '',
      'short',
      `${FILE}/../x`,
      'https://evil.test/aaaaaaaaaaaaaaaaaaaa',
      `${FILE}?a=1`,
      null,
    ])
      expect(isDriveId(bad)).toBe(false);
  });
});
