/**
 * The model registry — the ONE home for what can be picked and what runs it.
 *
 * Until 2026-09-01 the list lived twice: `MODELS` in `input.ts` and a hand-written block of
 * `<option>` elements in `client/index.html`. The list moved here and the client reads it from the
 * server (`GET /api/models`). A model that is not in this file cannot be picked, cannot reach argv,
 * and cannot spawn anything.
 *
 * ONE runner. `claude` is the CLI loom drives. The second runner, `agy`, was Google's Antigravity
 * CLI on the AI Pro subscription; that subscription ended on 2026-12-02, and every Google model and
 * its quota meter left with it. The type stays a union of one so the shape still says which family
 * a pick belongs to, but nothing can ask for another runner.
 */

export type Family = "claude";
export type RunnerKind = "claude";

export interface ModelSpec {
  /** What the client sends and what a session's pick stores. Unique across the registry. */
  id: string;
  /** What the dropdown shows inside its group. */
  label: string;
  /** The `<optgroup>` this belongs to. */
  group: string;
  family: Family;
  runner: RunnerKind;
  /** The value passed to `--model`. Absent means send no flag — the CLI's own default stands. */
  arg?: string;
}

export const MODEL_SPECS: readonly ModelSpec[] = [
  { id: "default", label: "default", group: "claude code", family: "claude", runner: "claude" },
  { id: "opus", label: "opus", group: "claude code", family: "claude", runner: "claude", arg: "opus" },
  { id: "sonnet", label: "sonnet", group: "claude code", family: "claude", runner: "claude", arg: "sonnet" },
  { id: "haiku", label: "haiku", group: "claude code", family: "claude", runner: "claude", arg: "haiku" },
  { id: "fable", label: "fable", group: "claude code", family: "claude", runner: "claude", arg: "fable" },
];

/** Every pickable id, in dropdown order. The allowlist `asModelId` checks against. */
export const MODEL_IDS: readonly string[] = MODEL_SPECS.map((m) => m.id);

const BY_ID = new Map<string, ModelSpec>(MODEL_SPECS.map((m) => [m.id, m]));

const FALLBACK = MODEL_SPECS[0] as ModelSpec;

/** Anything not on the list degrades to "default" — a bad pick must not break a send.
 *  A stored `g1:gemini-…` pick from before 2026-12-02 lands here too. */
export function asModelId(value: unknown): string {
  return typeof value === "string" && BY_ID.has(value) ? value : "default";
}

export function specFor(id: string): ModelSpec {
  return BY_ID.get(id) ?? FALLBACK;
}

export function familyOf(id: string): Family {
  return specFor(id).family;
}

export function runnerOf(id: string): RunnerKind {
  return specFor(id).runner;
}

/**
 * The budgets the limits bar draws: the Command Code subscription's three windows.
 * Anthropic's window, Jules' task count and the Google pools all left (2026-11-24, 2026-12-02).
 * Ids are stable — the client keys its meters off them.
 */
export const BUDGET_IDS = ["commandcode"] as const;

export type BudgetId = (typeof BUDGET_IDS)[number];

/** Which budget a session on this model is spending. */
export function budgetFor(id: string): BudgetId {
  void id;
  return "commandcode";
}
