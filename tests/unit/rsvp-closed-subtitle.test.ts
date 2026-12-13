import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// Once the RSVP deadline has passed the closed message replaces the form (§6.7). The subtitle above it
// asked guests to answer by that day: it goes with the form, so the page doesn't ask for a reply by a
// date that is already over.

vi.mock('server-only', () => ({}));

const { buildRenderContext } = await import('@/features/invitations/renderer/context');
const { RsvpView } = await import('@/features/invitations/sections/rsvp/RsvpView');
const { demoDocument } = await import('@/features/invitations/templates/demo');
const { requireTemplate } = await import('@/features/invitations/templates/registry');

type Node = ReactElement<{ sub?: string | null; children?: unknown; config?: unknown; className?: string }>;

function render(now: number) {
  const doc = demoDocument('celestial');
  doc.event.rsvpDeadline = '2026-12-01';
  const section = doc.sections.find((x) => x.type === 'rsvp')!;
  const ctx = buildRenderContext(doc, requireTemplate(doc.templateId).manifest, doc.defaultLocale, {
    brand: 'Badook',
    bases: { templateMedia: '', uploads: 'https://x.supabase.co/storage/v1/object/public/m' },
    publicBaseUrl: 'https://invitations.example',
    now,
  });
  const tree = RsvpView({ section: section as never, prev: undefined, ctx }) as Node;
  let sub: string | null | undefined;
  let form = false;
  let closed = false;
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const props = (node as Node).props;
    if (!props) return;
    if ('sub' in props) sub = props.sub;
    if (props.config) form = true;
    if (props.className === 'closed') closed = true;
    walk(props.children);
  };
  walk(tree);
  return { sub, form, closed };
}

describe('the RSVP subtitle around the deadline', () => {
  it('names the deadline while the form is open', () => {
    const open = render(Date.UTC(2026, 10, 20));
    expect(open.form).toBe(true);
    expect(open.closed).toBe(false);
    expect(open.sub).toBeTruthy();
  });

  it('is gone once the closed message replaces the form', () => {
    const after = render(Date.UTC(2026, 11, 5));
    expect(after.form).toBe(false);
    expect(after.closed).toBe(true);
    expect(after.sub).toBeFalsy();
  });
});
