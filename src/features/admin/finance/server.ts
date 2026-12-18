import 'server-only';
import { planPrices } from '@/features/billing/server/account';
import { serverEnv } from '@/lib/env';
import { israelDay } from '../messages/model';
import { adminRpc } from '../server/db';
import type { Staff } from '../server/gate';
import { noticeRows } from '../server/notices';
import { paymentsCsvLabels, type ExportDeps } from './api';
import {
  financeView,
  withNoticeCosts,
  PAYMENTS_PAGE_SIZE,
  type FinanceOverviewRaw,
  type FinanceView,
  type PaymentFilters,
  type PaymentRow,
  type PaymentsPage,
} from './model';

/**
 * The cash-flow area's database functions (supabase/migrations/*_admin_money_messages.sql): each takes
 * the acting staff member and checks their role itself; the plans' list prices come from the
 * configuration (INVITES_PRICE_*), for plans bought before the price paid was kept.
 */

const listPrices = () => {
  const p = planPrices();
  return { pro: p.pro, business: p.business };
};

export interface FinanceSummaryRaw {
  revenueMonth: number;
  revenuePrevMonth: number;
  mrr: number;
  activeSubscriptions: number;
  whatsappUsdMonth: number;
}

export const financeDb = {
  overview: (actor: string) =>
    adminRpc<FinanceOverviewRaw>('admin_finance_overview', { p_actor: actor, p_prices: listPrices() }),
  payments: (actor: string, filters: PaymentFilters, limit: number, offset: number) =>
    adminRpc<PaymentsPage>('admin_finance_payments', {
      p_actor: actor,
      p_filters: filters,
      p_limit: limit,
      p_offset: offset,
    }),
  /** finance.export; recorded in the record of actions */
  export: (actor: string, filters: PaymentFilters) =>
    adminRpc<PaymentRow[]>('admin_finance_export', { p_actor: actor, p_filters: filters }),
  summary: (actor: string) =>
    adminRpc<FinanceSummaryRaw>('admin_finance_summary', { p_actor: actor, p_prices: listPrices() }),
};

/** The first day of the month 11 months before this one (Israel), a day early (UTC). */
function twelveMonthsSince(now: number): string {
  const [y, m] = israelDay(now).split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1 - 11, 1));
  return new Date(first.getTime() - 86_400_000).toISOString();
}

export interface FinancePageData {
  view: FinanceView;
  payments: PaymentsPage & { page: number; pageSize: number };
  filters: PaymentFilters;
}

/** The cash-flow page: the numbers, and the page of payments the filters ask for. */
export async function loadFinance(
  staff: Staff,
  filters: PaymentFilters,
  page: number,
): Promise<FinancePageData> {
  const [raw, payments, notices] = await Promise.all([
    financeDb.overview(staff.userId),
    financeDb.payments(staff.userId, filters, PAYMENTS_PAGE_SIZE, (page - 1) * PAYMENTS_PAGE_SIZE),
    // the reminders' and thank-yous' cost, which the database function doesn't count (its 12 months)
    noticeRows(twelveMonthsSince(Date.now()), { charged: true }).catch(
      (err) => (console.error('[admin] finance: the notices could not be read', err), []),
    ),
  ]);
  return {
    view: financeView(withNoticeCosts(raw, notices), serverEnv().INVITES_USD_TO_ILS),
    payments: { ...payments, page, pageSize: PAYMENTS_PAGE_SIZE },
    filters,
  };
}

export const exportDeps: ExportDeps = {
  rows: (actor, filters) => financeDb.export(actor, filters),
  labels: paymentsCsvLabels,
  now: () => Date.now(),
};
