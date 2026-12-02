/**
 * The budgets aggregator with one pool: Command Code. The Google pools and their parser left with
 * the subscription on 2026-12-02; the Command Code reader's own properties live in
 * `quota-commandcode.props.test.ts`, and this file checks what the aggregator makes of it.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCurrentBudgets, resetBudgetsState } from "../../server/budgets.ts";
import { BUDGET_IDS } from "../../server/models.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-budgets-test-"));
  tempDirs.push(dir);
  return dir;
}

/** A healthy Command Code reading: 25% of the 5-hour window, 10% of the week, 5.7% of the month. */
function commandCodeStubBody(): string {
  return JSON.stringify({
    credits: {
      credits: { monthlyCredits: 66, purchasedCredits: 0, freeCredits: 0 },
      windowLimits: {
        limited: true,
        exceeded: null,
        fiveHour: { used: 3.5, cap: 14, exceeded: false, resetAt: 1_800_000_000_000 },
        weekly: { used: 3.5, cap: 35, exceeded: false, resetAt: 1_800_500_000_000 },
      },
    },
    subscription: { data: { planId: "individual-goat", currentPeriodEnd: "2026-12-23T21:07:01.000Z" } },
  });
}

beforeEach(() => {
  resetBudgetsState();
  const dir = createTempDir();
  const stub = join(dir, "default-commandcode.json");
  writeFileSync(stub, commandCodeStubBody());
  process.env["LOOM_QUOTA_STUB_COMMANDCODE"] = stub;
});

afterEach(() => {
  delete process.env["LOOM_QUOTA_FAIL"];
  delete process.env["LOOM_QUOTA_STUB_COMMANDCODE"];
  delete process.env["LOOM_QUOTA_CACHE"];
  resetBudgetsState();
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
});

test("one budget, the worst window of the Command Code reading", async () => {
  const report = await readCurrentBudgets(1_800_000_000_000);
  expect(BUDGET_IDS).toEqual(["commandcode"]);
  expect(report.list.map((b) => b.id)).toEqual(["commandcode"]);
  const cc = report.budgets.commandcode;
  expect(cc.status).toBe("ok");
  // The binding window is the monthly one at 5/66 ≈ 7.6%; the five-hour one is 25%.
  expect(cc.percent).toBe(25);
  expect(cc.fiveHour?.percent).toBe(25);
  expect(cc.weekly?.percent).toBe(10);
});

test("a failed reading is reported as unavailable, never thrown", async () => {
  process.env["LOOM_QUOTA_FAIL"] = "1";
  const report = await readCurrentBudgets(1_800_000_000_000);
  expect(report.budgets.commandcode.status).toBe("unavailable");
  expect(report.budgets.commandcode.percent).toBeNull();
});
