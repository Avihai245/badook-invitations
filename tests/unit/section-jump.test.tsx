// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECTION_JUMP_ATTR } from '@/features/site/home/home-boot';
import { SectionJump } from '@/features/site/home/SectionJump.client';

// A link to one of the home page's sections lays out the whole page while the browser jumps (so the
// sections above take their real size first), and lets it go once a frame has been drawn.

let frames: FrameRequestCallback[] = [];
const nextFrame = () => {
  const due = frames;
  frames = [];
  for (const cb of due) cb(0);
};
const jumping = () => document.documentElement.hasAttribute(SECTION_JUMP_ATTR);

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  document.body.innerHTML = `
    <a id="to-sample" href="#sample">sample</a>
    <a id="to-pricing" href="#pricing">pricing</a>
    <a id="elsewhere" href="/privacy#pricing">privacy</a>
    <section id="sample"></section>
    <section class="site-deferred"><h2 id="journey">journey</h2></section>
    <section id="pricing" class="site-deferred"></section>`;
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute(SECTION_JUMP_ATTR);
  vi.unstubAllGlobals();
});

describe('SectionJump', () => {
  it('lays the page out for a jump to a deferred section, then lets it go after a drawn frame', () => {
    render(<SectionJump />);
    fireEvent.click(document.getElementById('to-pricing')!);
    expect(jumping()).toBe(true);
    nextFrame();
    expect(jumping()).toBe(true);
    nextFrame();
    expect(jumping()).toBe(false);
  });

  it('leaves the page as it is for a section above the deferred ones, another page, or a new tab', () => {
    render(<SectionJump />);
    // (after it has looked: jsdom does not load another page)
    const stay = (e: Event) => e.preventDefault();
    window.addEventListener('click', stay);
    fireEvent.click(document.getElementById('to-sample')!);
    fireEvent.click(document.getElementById('elsewhere')!);
    window.removeEventListener('click', stay);
    fireEvent.click(document.getElementById('to-pricing')!, { ctrlKey: true });
    expect(jumping()).toBe(false);
  });

  it('lets go of the attribute <head> set for an address with a #section once the page has loaded', () => {
    document.documentElement.setAttribute(SECTION_JUMP_ATTR, '');
    render(<SectionJump />);
    // jsdom has loaded the document: two frames after hydration
    nextFrame();
    nextFrame();
    expect(jumping()).toBe(false);
  });
});
