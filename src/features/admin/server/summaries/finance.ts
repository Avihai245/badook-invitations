import 'server-only';
import { serverEnv } from '@/lib/env';
import { financeDb } from '../../finance/server';
import { usdToIls } from '../../finance/model';
import { israelDay } from '../../messages/model';
import { can } from '../../permissions';
import { noticeRows } from '../notices';
import type { Staff } from '../gate';

/** The money on the console's overview (the finance area has the whole picture). */
export interface FinanceSummary {
  /** shekels including VAT, as charged */
  revenueMonth: number;
  revenuePrevMonth: number;
  /** monthly recurring revenue: the active plans at the price they renew at */
  mrr: number;
  activeSubscriptions: number;
  /** WhatsApp's cost this month, in shekels */
  whatsappCostMonth: number;
}

/**
 * null: the role may not see money (finance.view), or the numbers couldn't be read. Income: the paid
 * purchases and renewals of this month and of last month (Israel), including VAT; MRR: the plans that
 * renew through the provider, at the price they renew at; WhatsApp: price_usd of the messages Meta
 * charges for (sent, delivered, read) × INVITES_USD_TO_ILS (supabase/migrations/*_admin_money_messages.sql),
 * with the reminders and thank-yous the database function doesn't count (admin/server/notices.ts), as on
 * the cash-flow page.
 */
export async function financeSummary(staff: Staff): Promise<FinanceSummary | null> {
  if (!can(staff.role, 'finance.view')) return null;
  try {
    const now = Date.now();
    const month = israelDay(now).slice(0, 7);
    const [s, notices] = await Promise.all([
      financeDb.summary(staff.userId),
      // from a day before the month's first (Israel is UTC+2 or +3); the month's own are kept below
      noticeRows(new Date(Date.parse(`${month}-01T00:00:00Z`) - 86_400_000).toISOString(), {
        charged: true,
      }).catch((err) => (console.error('[admin] finance summary: the notices could not be read', err), [])),
    ]);
    const noticesUsd = notices
      .filter((n) => israelDay(n.createdAt).slice(0, 7) === month)
      .reduce((a, n) => a + n.priceUsd, 0);
    return {
      revenueMonth: s.revenueMonth,
      revenuePrevMonth: s.revenuePrevMonth,
      mrr: s.mrr,
      activeSubscriptions: s.activeSubscriptions,
      whatsappCostMonth: usdToIls(s.whatsappUsdMonth + noticesUsd, serverEnv().INVITES_USD_TO_ILS),
    };
  } catch (err) {
    console.error('[admin] finance summary', err);
    return null;
  }
}
