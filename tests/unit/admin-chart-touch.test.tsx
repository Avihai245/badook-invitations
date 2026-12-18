// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The console's column chart (features/admin/ui/charts/StackedColumns.client.tsx) on a phone: a tap on a
// column shows that day. A finger "leaves" the chart as soon as it is lifted, and the focus a tap gives
// the chart comes after that — neither may swap the tapped day for the last one.

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { StackedColumns } = await import('@/features/admin/ui/charts/StackedColumns.client');

const STAFF = { email: 'owner@example.com', role: 'owner' as const, permissions: [] };
const DAYS = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const ROWS = DAYS.map((day) => ({ day, sent: 1 }));

function chart() {
  render(
    <AdminUiProvider locale="he" staff={STAFF} realtime={null}>
      <StackedColumns
        rows={ROWS}
        series={[{ key: 'sent', label: 'נשלחו', color: 'red' }]}
        title="הודעות"
        dayLabel={(d) => d.slice(8)}
        dayLong={(d) => `יום ${d}`}
        format={String}
        tableLabel="טבלה"
        dayHeader="יום"
        hint="חצים"
      />
    </AdminUiProvider>,
  );
  const group = screen.getByRole('group', { name: 'הודעות' });
  const svg = group.querySelector('svg')!;
  // drawn 640 wide (no ResizeObserver here): the plot starts 28px in, ten 60.4px slots
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 190 }) as DOMRect;
  return { group, svg, columnX: (i: number) => 28 + 60.4 * i + 30 };
}

const tip = () => screen.getByRole('status').textContent;

afterEach(cleanup);

describe('a tap on a column of the console’s chart', () => {
  it('shows the tapped day, not the last one, after the finger lifts and the chart takes the focus', () => {
    const { group, svg, columnX } = chart();
    fireEvent.pointerDown(svg, { pointerType: 'touch', clientX: columnX(2), clientY: 100 });
    fireEvent.pointerUp(svg, { pointerType: 'touch', clientX: columnX(2), clientY: 100 });
    fireEvent.pointerLeave(svg, { pointerType: 'touch' });
    fireEvent.focus(group);
    expect(tip()).toContain(`יום ${DAYS[2]}`);

    // a second tap on another column moves to it
    fireEvent.pointerDown(svg, { pointerType: 'touch', clientX: columnX(6), clientY: 100 });
    fireEvent.pointerUp(svg, { pointerType: 'touch', clientX: columnX(6), clientY: 100 });
    fireEvent.pointerLeave(svg, { pointerType: 'touch' });
    expect(tip()).toContain(`יום ${DAYS[6]}`);
  });

  it('still clears when the mouse leaves, and the keyboard still arrives on the last day', () => {
    const { group, svg, columnX } = chart();
    fireEvent.pointerMove(svg, { pointerType: 'mouse', clientX: columnX(3), clientY: 100 });
    expect(tip()).toContain(`יום ${DAYS[3]}`);
    fireEvent.pointerLeave(svg, { pointerType: 'mouse' });
    expect(tip()).toBe('');

    fireEvent.focus(group);
    expect(tip()).toContain(`יום ${DAYS[9]}`);
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(tip()).toContain(`יום ${DAYS[8]}`);
  });
});
