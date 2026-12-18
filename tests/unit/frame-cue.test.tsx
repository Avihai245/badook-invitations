// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FrameScrollCue } from '@/features/invitations/renderer/FrameScrollCue.client';
import { cueBox, pressThrough, pressableUnder } from '@/features/invitations/renderer/frame-cue';

// The frame's "scroll down" arrow (renderer/FrameScrollCue.client.tsx) steps aside from anything a guest
// presses (council #33, m33-d0): it looked at five points of its spot, and two buttons side by side with
// a gap at its middle line, or a short footer link under one side of it, slipped between them — the
// arrow stayed on them and a press there scrolled the page instead of opening the map or the link.

type Rect = { left: number; top: number; right: number; bottom: number };

/** jsdom lays nothing out: each element gets its boxes, and a hit test finds the topmost one. */
let stack: { el: Element; rects: Rect[] }[] = [];

function place<T extends Element>(el: T, ...rects: Rect[]): T {
  const dom = rects.map((r) => new DOMRect(r.left, r.top, r.right - r.left, r.bottom - r.top));
  el.getClientRects = () => dom as unknown as DOMRectList;
  el.getBoundingClientRect = () =>
    dom.length
      ? new DOMRect(
          Math.min(...rects.map((r) => r.left)),
          Math.min(...rects.map((r) => r.top)),
          Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left)),
          Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top)),
        )
      : new DOMRect();
  // painted over what was placed before
  stack.push({ el, rects });
  if (!el.isConnected) document.body.append(el);
  return el;
}

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

/** A 390×844 phone: the 46px arrow 18px above the bottom, in the middle (x 172–218, y 780–826). */
function arrow({ shown = true } = {}) {
  const cue = node('button', { class: 'frame-cue', type: 'button' });
  cue.style.width = '46px';
  cue.style.bottom = '18px';
  // hidden, it is drawn 10px lower at 90%: its own box is not where it stands
  return place(
    cue,
    shown
      ? { left: 172, top: 780, right: 218, bottom: 826 }
      : { left: 174.3, top: 792.3, right: 215.7, bottom: 833.7 },
  );
}

const pressables = () => document.querySelectorAll('a[href], button, input, label, [role="button"]');

beforeEach(() => {
  stack = [];
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('innerWidth', 390);
  document.elementsFromPoint = (x: number, y: number) =>
    stack
      .filter(({ rects }) => rects.some((r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom))
      .map(({ el }) => el)
      .reverse();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-framed');
});

describe('the arrow’s box', () => {
  it('is where the shown arrow stands, its ring included — also while it is hidden', () => {
    expect(cueBox(arrow({ shown: false }))).toEqual({ left: 164, right: 226, top: 772, bottom: 834 });
  });
});

describe('something pressable under the arrow', () => {
  it('two buttons side by side, a gap at the arrow’s middle, their tops under its lower half', () => {
    place(node('p'), { left: 24, top: 700, right: 366, bottom: 800 });
    place(node('a', { href: 'https://maps.example' }), { left: 40, top: 813, right: 192, bottom: 857 });
    place(node('a', { href: 'https://waze.example' }), { left: 198, top: 813, right: 350, bottom: 857 });
    const cue = arrow();
    expect(pressableUnder(cue, pressables())).toBe(true);
  });

  it('a short link under one side of it', () => {
    place(node('footer'), { left: 0, top: 760, right: 390, bottom: 844 });
    place(node('a', { href: '/accessibility' }), { left: 120, top: 815, right: 176, bottom: 830 });
    const cue = arrow();
    expect(pressableUnder(cue, pressables())).toBe(true);
  });

  it('a link broken over two lines: its lines count, not the box around both', () => {
    const lines = (secondEnds: number) => [
      { left: 300, top: 770, right: 380, bottom: 790 },
      { left: 10, top: 790, right: secondEnds, bottom: 810 },
    ];
    const link = place(node('a', { href: '/privacy' }), ...lines(150));
    const cue = arrow();
    expect(pressableUnder(cue, pressables())).toBe(false);
    stack = [];
    place(link, ...lines(170));
    place(cue, { left: 172, top: 780, right: 218, bottom: 826 });
    expect(pressableUnder(cue, pressables())).toBe(true);
  });

  it('a field, a choice drawn as a button, a label', () => {
    for (const make of [
      () => node('input', { type: 'text' }),
      () => node('div', { role: 'button' }),
      () => node('label'),
    ]) {
      stack = [];
      document.body.replaceChildren();
      place(make(), { left: 150, top: 760, right: 240, bottom: 800 });
      expect(pressableUnder(arrow(), pressables())).toBe(true);
    }
  });
});

describe('nothing pressable under the arrow', () => {
  it('text under it, buttons only beside it', () => {
    place(node('p'), { left: 24, top: 700, right: 366, bottom: 844 });
    place(node('button'), { left: 240, top: 790, right: 350, bottom: 830 });
    place(node('a', { href: '#' }), { left: 40, top: 790, right: 150, bottom: 830 });
    expect(pressableUnder(arrow(), pressables())).toBe(false);
  });

  it('a button that a press there would not reach (closed away, or under something else)', () => {
    place(node('button'), { left: 150, top: 790, right: 240, bottom: 830 });
    // painted over it, where it meets the arrow
    place(node('div'), { left: 0, top: 700, right: 390, bottom: 844 });
    expect(pressableUnder(arrow(), pressables())).toBe(false);
  });

  it('the arrow itself', () => {
    const cue = arrow();
    expect(pressableUnder(cue, [cue])).toBe(false);
  });
});

describe('a press on the arrow over something pressable', () => {
  it('is passed on to it', () => {
    const button = place(node('button'), { left: 180, top: 810, right: 300, bottom: 850 });
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    const cue = arrow();
    const scrolled = vi.fn();
    cue.addEventListener('click', scrolled);
    expect(pressThrough(cue, 200, 820)).toBe(true);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('a field takes the focus', () => {
    const input = place(node('input', { type: 'text' }), { left: 100, top: 790, right: 300, bottom: 830 });
    const cue = arrow();
    expect(pressThrough(cue, 195, 800)).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it('over text it is the arrow’s own', () => {
    place(node('p'), { left: 0, top: 700, right: 390, bottom: 844 });
    expect(pressThrough(arrow(), 195, 800)).toBe(false);
  });
});

describe('the arrow in a frame', () => {
  it('passes a press over a button on to it, scrolls by itself over text, and always for the keyboard', async () => {
    document.documentElement.setAttribute('data-framed', '');
    const observer = class {
      observe() {}
      disconnect() {}
    };
    vi.stubGlobal('IntersectionObserver', observer);
    vi.stubGlobal('ResizeObserver', observer);
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);
    render(<FrameScrollCue />);
    await waitFor(() => expect(document.querySelector('.frame-cue')).not.toBeNull());
    const cue = document.querySelector<HTMLElement>('.frame-cue')!;
    expect(cue.getAttribute('aria-label')).toBe('גללו למטה');

    place(node('p'), { left: 0, top: 700, right: 390, bottom: 844 });
    const button = place(node('button'), { left: 196, top: 812, right: 350, bottom: 856 });
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    // drawn over both (a reveal moved the button under it since it last looked)
    place(cue, { left: 172, top: 780, right: 218, bottom: 826 });

    fireEvent.click(cue, { detail: 1, clientX: 205, clientY: 820 });
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(scrollBy).not.toHaveBeenCalled();

    fireEvent.click(cue, { detail: 1, clientX: 195, clientY: 790 });
    expect(scrollBy).toHaveBeenCalledTimes(1);

    fireEvent.click(cue, { detail: 0 });
    expect(scrollBy).toHaveBeenCalledTimes(2);
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});

describe('the arrow beside the hero’s own arrow', () => {
  // council m14-d0: the language switched in place (renderer/live) draws the hero again; the arrow kept
  // watching the hero's old arrow, gone from the page and so "not on screen", and showed itself at the
  // top of the invitation over the hero's own arrow
  it('stays away while the hero’s arrow is on screen — also once the hero is drawn again', async () => {
    document.documentElement.setAttribute('data-framed', '');
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3000 });
    // an observer reports only what it watches (an arrow it stopped watching says nothing more)
    const watched = new Set<Element>();
    let report: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
          report = (entries) => {
            const mine = entries.filter((e) => watched.has(e.target));
            if (mine.length) cb(mine);
          };
        }
        observe(el: Element) {
          watched.add(el);
        }
        unobserve(el: Element) {
          watched.delete(el);
        }
        disconnect() {
          watched.clear();
        }
      },
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const hero = () => {
      const section = node('section', { class: 'hero' });
      const cue = node('span', { class: 'cue' });
      section.append(cue);
      return { section, cue };
    };
    const first = hero();
    document.body.append(first.section);
    try {
      render(<FrameScrollCue />);
      await waitFor(() => expect(document.querySelector('.frame-cue')).not.toBeNull());
      const arrow = document.querySelector<HTMLElement>('.frame-cue')!;
      report([{ target: first.cue, isIntersecting: true }]);
      await waitFor(() => expect(arrow.hasAttribute('data-shown')).toBe(false));

      // the language switches: a new hero in the old one's place, the old arrow off the page
      const second = hero();
      first.section.replaceWith(second.section);
      await new Promise((r) => setTimeout(r, 20));
      report([{ target: first.cue, isIntersecting: false }]);
      report([{ target: second.cue, isIntersecting: true }]);
      await new Promise((r) => setTimeout(r, 50));
      expect(arrow.hasAttribute('data-shown')).toBe(false);

      // scrolled past the hero: the arrow comes
      report([{ target: second.cue, isIntersecting: false }]);
      await waitFor(() => expect(arrow.hasAttribute('data-shown')).toBe(true));
    } finally {
      delete (document.documentElement as { scrollHeight?: number }).scrollHeight;
    }
  });
});
