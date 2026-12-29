// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiUpsellDialog, ToolUpsell } from '@/features/billing/AiUpsell.client';
import { UpsellEventContext, UpsellPrice } from '@/features/billing/upsell-context';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The locked tools' screens: a demo on the host's own event that runs in the browser alone (nothing is
// asked of a server, so nothing of it costs us), marked as an example, with the price beside the upgrade.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const he = dictFor('he');
const U = he.billing.aiUpsell;
const fetched = vi.fn();

function ui(children: ReactNode) {
  return render(
    <UiProvider locale="he">
      <UpsellPrice price={49}>
        <UpsellEventContext.Provider value={{ name: 'נועה & איתי', date: '2027-06-17' }}>
          {children}
        </UpsellEventContext.Provider>
      </UpsellPrice>
    </UiProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  // reduced motion: a demo goes straight to its end
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetched.mockReset();
});

describe('a locked screen', () => {
  for (const tool of ['rsvp', 'seating', 'planning', 'insights'] as const)
    it(`${tool}: the demo runs on the host's event, and the upgrade is then named after it`, async () => {
      ui(<ToolUpsell tool={tool} />);
      const demo = await screen.findByTestId('upsell-demo');
      expect(demo.textContent).toContain('נועה & איתי');
      expect(within(demo).getByText(U.example)).toBeTruthy();
      const link = screen.getByTestId('ai-upsell-link');
      expect(link.textContent).toBe('שדרוג ל־Pro');
      expect(link.getAttribute('href')).toBe('/app/billing?plan=pro');
      expect(screen.getByTestId(`tool-upsell-${tool}`).textContent).toContain(
        fmt(U.price, { plan: 'Pro', price: '49 ₪' }),
      );
      fireEvent.click(screen.getByTestId('upsell-demo-run'));
      expect(await screen.findByText(U[tool].after)).toBeTruthy();
      expect(link.textContent).toBe(fmt(U[tool].cta, { plan: 'Pro' }));
      expect(demo.textContent).toContain(U.demo[tool].done);
      expect(fetched).not.toHaveBeenCalled();
    });

  it('seating: a tap seats one group', async () => {
    ui(<ToolUpsell tool="seating" />);
    const D = U.demo.seating;
    fireEvent.click(
      await screen.findByRole('button', { name: fmt(D.seat, { name: D.groups.levi, n: '4' }) }),
    );
    expect(screen.getByText(D.waiting.other.replace('{n}', '5'))).toBeTruthy();
  });
});

describe('a locked dialog', () => {
  it('quick create: the names written appear on the invitation', async () => {
    ui(<AiUpsellDialog tool="create" onClose={() => undefined} />);
    fireEvent.change(await screen.findByLabelText(U.demo.create.names), { target: { value: 'דנה ויואב' } });
    fireEvent.click(screen.getByTestId('upsell-demo-run'));
    expect(await screen.findByText(fmt(U.demo.create.done, { name: 'דנה ויואב' }))).toBeTruthy();
    expect(fetched).not.toHaveBeenCalled();
  });

  it('edit in words: a sentence changes the opening, and undo brings it back', async () => {
    ui(<AiUpsellDialog tool="edit" newTab onClose={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: U.demo.edit.asks.opening }));
    expect(screen.getByText(U.demo.edit.openingAfter)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: U.demo.edit.undo }));
    expect(screen.getByText(U.demo.edit.opening)).toBeTruthy();
    expect(screen.getByTestId('ai-upsell-link').getAttribute('target')).toBe('_blank');
  });

  it('the agent: a task gets its written answer', async () => {
    ui(<AiUpsellDialog tool="agent" onClose={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: U.demo.agent.tasks[2]!.ask }));
    expect(await screen.findByText(U.demo.agent.tasks[2]!.state)).toBeTruthy();
    expect(fetched).not.toHaveBeenCalled();
  });
});
