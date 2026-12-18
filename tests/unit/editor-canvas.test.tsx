// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { Canvas, type Device } from '@/features/invitations/editor/Canvas';
import { EditorProvider } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { UiProvider } from '@/lib/i18n/provider';

// The site's floating accessibility button floats at the window's left edge, halfway down. In the
// editor in Hebrew the canvas reaches that edge, and the computer preview — 1280px scaled to the
// canvas's width, 24px from its sides — lay under the button's 48px circle (council #33, m33-d5).

const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(doc().templateId);

type Rect = { left: number; top: number; right: number; bottom: number };
const rect = ({ left, top, right, bottom }: Rect) => new DOMRect(left, top, right - left, bottom - top);

/** The canvas beside the form (1440×900, the top bar 56px), and where the button floats. */
function layout(canvas: Rect, button: Rect | null) {
  document.body.querySelector('.a11y-launcher')?.remove();
  if (button) {
    const el = document.createElement('button');
    el.className = 'a11y-launcher';
    el.getBoundingClientRect = () => rect(button);
    document.body.append(el);
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('bg-canvas-editor')) return rect(canvas);
    return new DOMRect();
  });
  // the canvas's size, as the browser reports it to the observers
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        const contentRect = rect({ left: 0, top: 0, right: canvas.right - canvas.left, bottom: 844 });
        this.callback([{ target, contentRect } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
    },
  );
}

function canvasOn(device: Device): { root: HTMLElement; rerender: (device: Device) => void } {
  const d = doc();
  const tree = (dev: Device): ReactNode => (
    <UiProvider locale="he">
      <HintProvider>
        <EditorProvider
          initialDoc={d}
          initialMeta={{
            id: '44444444-4444-4444-8444-444444444444',
            slug: d.share.slug,
            status: 'draft',
            version: 0,
            publishedAt: null,
            unpublishedChanges: false,
          }}
          template={manifest}
          defaults={defaults}
          bases={{ templateMedia: '', uploads: '' }}
          publicBaseUrl="https://badook.test"
          initialLocale="he"
        >
          <Canvas device={dev} frame={createRef()} onReplay={() => {}} onOpenTab={() => {}} />
        </EditorProvider>
      </HintProvider>
    </UiProvider>
  );
  const view = render(tree(device));
  return {
    root: view.container.querySelector<HTMLElement>('.bg-canvas-editor')!,
    rerender: (dev) => view.rerender(tree(dev)),
  };
}

const BUTTON = { left: 16, top: 426, right: 64, bottom: 474 };

beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('the computer preview and the floating accessibility button', () => {
  it('in Hebrew (the canvas at the window’s left edge): room for the button and 8px beside it', () => {
    layout({ left: 0, top: 56, right: 760, bottom: 900 }, BUTTON);
    const { root } = canvasOn('desktop');
    // 24px of the frame's own margin + 48 = 72: the button ends at 64
    expect(root.style.paddingLeft).toBe('48px');
    expect(root.style.paddingRight).toBe('0px');
    // (the browser then reports the narrower box, and the frame is fitted and centred in it)
  });

  it('the phone keeps its place (far from the edge as it is)', () => {
    layout({ left: 0, top: 56, right: 760, bottom: 900 }, BUTTON);
    const { root, rerender } = canvasOn('mobile');
    expect(root.style.paddingLeft).toBe('');
    rerender('desktop');
    expect(root.style.paddingLeft).toBe('48px');
  });

  it('in English (the canvas on the right, the button over the rail): nothing changes', () => {
    layout({ left: 680, top: 56, right: 1440, bottom: 900 }, BUTTON);
    const { root } = canvasOn('desktop');
    expect(root.style.paddingLeft).toBe('0px');
    expect(root.style.paddingRight).toBe('0px');
  });

  it('a button at the right edge (a phone-width window in English) is kept clear on that side', () => {
    layout({ left: 0, top: 56, right: 600, bottom: 900 }, { left: 568, top: 426, right: 600, bottom: 470 });
    const { root } = canvasOn('desktop');
    expect(root.style.paddingLeft).toBe('0px');
    expect(root.style.paddingRight).toBe('16px');
  });

  it('no button on the page: nothing changes', () => {
    layout({ left: 0, top: 56, right: 760, bottom: 900 }, null);
    const { root } = canvasOn('desktop');
    expect(root.style.paddingLeft).toBe('0px');
  });
});

describe('the preview frame while its page loads (council m100-d1)', () => {
  it('a "loading" note sits over the frame until its page has loaded, then goes', () => {
    layout({ left: 0, top: 56, right: 760, bottom: 900 }, null);
    const { root } = canvasOn('mobile');
    const note = () => root.querySelector('[data-testid="preview-loading"]');
    expect(note()?.textContent).toContain('טוענים את התצוגה המקדימה');
    expect(note()?.getAttribute('role')).toBe('status');
    act(() => {
      root.querySelector('iframe')!.dispatchEvent(new Event('load'));
    });
    expect(note()).toBeNull();
  });
});
