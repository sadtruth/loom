/**
 * Budget aggregator — server/budgets.ts.
 *
 * The limits panel draws one pool now (BUDGET_IDS in server/models.ts):
 *   "commandcode" — the Command Code subscription: monthly credits, 5-hour and weekly windows
 *
 * Anthropic's OAuth window, Jules' task count and the two Google AI Pro pools all left
 * (2026-11-24, and Google on 2026-12-02 when the subscription ended). `server/usage.ts` still
 * polls Anthropic for the legacy `/api/bar` reading, which is a different surface.
 *
 * ── PERCENT CONVENTION: PERCENT USED ─────────────────────────────────────────────────────
 * All budgets report percent USED (0..100):
 *   - 0%   = completely unused / 100% remaining
 *   - 100% = quota fully exhausted / 0% remaining
 * This matches Command Code's computed utilization, Jules' retired session consumption and the
 * height of the micro-meter bars in the limits UI.
 *
 * ── FAULT ISOLATION ──────────────────────────────────────────────────────────────────────
 * Every provider is queried independently. Failure in one provider leaves all other budgets
 * fully readable and unaffected.
 */

import { BUDGET_IDS, type BudgetId } from "./models.ts";
import { readCurrentCommandCodeQuota, resetCommandCodeQuotaState } from "./quota-commandcode.ts";

export type BudgetAvailability = "ok" | "stale" | "unavailable";

export interface BudgetWindowBreakdown {
  percent: number;
  resetsAt: number | null;
  severity?: "normal" | "warning" | "critical" | null;
}

export interface BudgetEntry {
  /** The budget id: "commandcode" */
  id: BudgetId;
  /**
   * Percent USED (0..100).
   * Unified convention: all budgets report percent USED.
   */
  percent: number | null;
  /** Indicator of the convention used. */
  percentKind: "used";
  /** epoch ms when this budget window resets, or null if unknown / none. */
  resetsAt: number | null;
  /** Severity when provided by upstream provider (e.g. Anthropic). */
  severity?: "normal" | "warning" | "critical" | null;
  /** Absolute counts when available. */
  absolute: { used: number; limit: number } | null;
  /** Availability state: "ok" | "stale" | "unavailable". */
  status: BudgetAvailability;
  /** One-line explanation when status is not "ok". */
  reason: string | null;
  /** epoch ms when this reading was taken, or null if unavailable. */
  at: number | null;
  /** Five-hour window breakdown when available. */
  fiveHour?: BudgetWindowBreakdown | null;
  /** Weekly window breakdown when available. */
  weekly?: BudgetWindowBreakdown | null;
  /** Monthly window breakdown when available (Command Code only). */
  monthly?: BudgetWindowBreakdown | null;
}

export interface BudgetsReport {
  budgets: Record<BudgetId, BudgetEntry>;
  list: BudgetEntry[];
  at: number;
}

function unavailableBudget(id: BudgetId, reason: string): BudgetEntry {
  return {
    id,
    percent: null,
    percentKind: "used",
    resetsAt: null,
    severity: null,
    absolute: null,
    status: "unavailable",
    reason,
    at: null,
    fiveHour: null,
    weekly: null,
    monthly: null,
  };
}

function windowOf(w: { percentUsed: number; resetsAt: number | null } | null): BudgetWindowBreakdown | null {
  return w === null ? null : { percent: w.percentUsed, resetsAt: w.resetsAt };
}

/**
 * Command Code's headline is the window that binds first — the largest percent used of the three.
 * Anthropic's entry used to report its 5-hour window alone and the panel then had to explain a
 * weekly limit that actually ran out; the worst window needs no explaining.
 */
async function getCommandCodeBudget(now: number): Promise<BudgetEntry> {
  try {
    const { quota, stale, reason } = await readCurrentCommandCodeQuota(now);
    if (!quota) {
      return unavailableBudget("commandcode", reason ?? "Command Code quota unavailable");
    }

    const fiveHour = windowOf(quota.fiveHour);
    const weekly = windowOf(quota.weekly);
    const monthly = windowOf(quota.monthly);
    const windows = [fiveHour, weekly, monthly].filter((w): w is BudgetWindowBreakdown => w !== null);
    if (windows.length === 0) {
      return unavailableBudget("commandcode", "No recognized windows in the Command Code response");
    }

    let winner = windows[0] as BudgetWindowBreakdown;
    for (const w of windows) if (w.percent > winner.percent) winner = w;

    return {
      id: "commandcode",
      percent: winner.percent,
      percentKind: "used",
      resetsAt: winner.resetsAt,
      severity: null,
      absolute: null,
      status: stale ? "stale" : "ok",
      reason: stale ? (reason ?? "Command Code endpoint unreachable, showing last good reading") : null,
      at: quota.at,
      fiveHour,
      weekly,
      monthly,
    };
  } catch (err) {
    return unavailableBudget("commandcode", err instanceof Error ? err.message : "failed to read Command Code quota");
  }
}

/**
 * Aggregates all provider budgets concurrently.
 * Guaranteed never to throw.
 */
export async function readCurrentBudgets(now = Date.now()): Promise<BudgetsReport> {
  const commandCodeRes = await Promise.allSettled([getCommandCodeBudget(now)]);

  const commandCode =
    commandCodeRes[0].status === "fulfilled"
      ? commandCodeRes[0].value
      : unavailableBudget("commandcode", "Command Code reading rejected");

  const map: Record<BudgetId, BudgetEntry> = { commandcode: commandCode };
  const list: BudgetEntry[] = BUDGET_IDS.map((id) => map[id]);

  return {
    budgets: map,
    list,
    at: now,
  };
}

/**
 * Test seam: resets state across all quota readers.
 */
export function resetBudgetsState(): void {
  resetCommandCodeQuotaState();
}
