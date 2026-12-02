/**
 * Property tests for session indexing and transcript path resolution, after Google went
 * (2026-12-02): loom lists ONE root. The agy root is a dead argument kept for the call shape.
 */

import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attachPicks,
  listSessions,
  listSessionsForProject,
  mergeSessionLists,
  transcriptPath,
  transcriptPathForFamily,
} from "../../server/sessions.ts";
import { assembleTrain, assembleTrainFor } from "../../server/train.ts";

const ROW = (text: string, at: string): string =>
  `${JSON.stringify({ type: "user", timestamp: at, message: { content: text } })}\n`;

const session = (family: "claude" | "google", over: Partial<{ id: string; mtime: number }> = {}) => ({
  id: over.id ?? crypto.randomUUID(),
  file: `/tmp/${crypto.randomUUID()}.jsonl`,
  bytes: 100,
  mtime: over.mtime ?? Math.floor(Math.random() * 1_000_000),
  startedAt: 1000,
  title: null,
  firstPrompt: "hello",
  gitBranch: null,
  pick: null,
  family,
});

describe("Property 1: merging session lists", () => {
  test("contains every id from each list, no duplicates, newest first", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ id: fc.uuid(), mtime: fc.integer({ min: 1000, max: 2000000 }) }),
          { minLength: 0, maxLength: 20 },
        ),
        (rows) => {
          const merged = mergeSessionLists([rows.map((r) => session("claude", r))]);
          const ids = new Set(merged.map((s) => s.id));
          expect(ids.size).toBe(merged.length);
          for (let i = 1; i < merged.length; i++) expect(merged[i - 1]!.mtime).toBeGreaterThanOrEqual(merged[i]!.mtime);
        },
      ),
      { numRuns: 100 },
    );
  });

  test("listSessionsForProject lists one root only; a session under the dead agy root is not reported", async () => {
    const claudeRoot = mkdtempSync(join(tmpdir(), "loom-claude-root-"));
    const agyRoot = mkdtempSync(join(tmpdir(), "loom-agy-root-"));
    const projectKey = "-test-project";
    const claudeProjectDir = join(claudeRoot, projectKey);
    const agyProjectDir = join(agyRoot, projectKey);
    mkdirSync(claudeProjectDir, { recursive: true });
    mkdirSync(agyProjectDir, { recursive: true });
    const cId = "11111111-1111-1111-1111-111111111111";
    const gId = "33333333-3333-3333-3333-333333333333";
    writeFileSync(join(claudeProjectDir, `${cId}.jsonl`), ROW("claude session", "2026-08-20T10:00:00.000Z"));
    writeFileSync(join(agyProjectDir, `${gId}.jsonl`), ROW("old google session", "2026-08-22T10:00:00.000Z"));
    try {
      const sessions = await listSessionsForProject(projectKey, claudeRoot, agyRoot);
      expect(sessions.map((s) => s.id)).toEqual([cId]);
      expect(sessions.every((s) => s.family === "claude")).toBe(true);
    } finally {
      rmSync(claudeRoot, { recursive: true, force: true });
      rmSync(agyRoot, { recursive: true, force: true });
    }
  });
});

describe("Property 2: resolving a session id to its transcript", () => {
  test("transcriptPathForFamily always returns a path under the claude root, whatever family was asked", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9_-]{1,30}$/),
        fc.uuid(),
        fc.constantFrom("claude" as const, "google" as const),
        (projectKey, sessionId, family) => {
          const claudeRoot = "/tmp/mock-claude-root";
          const path = transcriptPathForFamily(projectKey, sessionId, family, claudeRoot, "/tmp/mock-agy-root");
          expect(path).not.toBeNull();
          expect(path!.startsWith(claudeRoot)).toBe(true);
          expect(path!.endsWith(`${projectKey}/${sessionId}.jsonl`)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  test("transcriptPath returns the claude path even for a session that only exists under the agy root", async () => {
    const claudeRoot = mkdtempSync(join(tmpdir(), "loom-claude-res-"));
    const agyRoot = mkdtempSync(join(tmpdir(), "loom-agy-res-"));
    const projectKey = "-res-project";
    mkdirSync(join(claudeRoot, projectKey), { recursive: true });
    mkdirSync(join(agyRoot, projectKey), { recursive: true });
    const gId = "gggggggg-gggg-gggg-gggg-gggggggggggg";
    writeFileSync(join(agyRoot, projectKey, `${gId}.jsonl`), ROW("google", "2026-08-21T10:00:00.000Z"));
    try {
      expect(transcriptPath(projectKey, gId, claudeRoot, agyRoot)).toBe(join(claudeRoot, projectKey, `${gId}.jsonl`));
    } finally {
      rmSync(claudeRoot, { recursive: true, force: true });
      rmSync(agyRoot, { recursive: true, force: true });
    }
  });
});

describe("Property 3: every reporting path says claude for a claude session", () => {
  test("listSessions, listSessionsForProject, attachPicks, assembleTrain and assembleTrainFor agree", async () => {
    const root = mkdtempSync(join(tmpdir(), "loom-one-root-"));
    const projectKey = "-one-root";
    const dir = join(root, projectKey);
    mkdirSync(dir, { recursive: true });
    const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    writeFileSync(join(dir, `${id}.jsonl`), ROW("prompt", "2026-08-20T10:00:00.000Z"));
    try {
      expect((await listSessions(dir)).find((s) => s.id === id)?.family).toBe("claude");
      const project = await listSessionsForProject(projectKey, root);
      expect(project.find((s) => s.id === id)?.family).toBe("claude");
      expect(attachPicks(project, {})[0]?.family).toBe("claude");
      expect((await assembleTrain(dir, "claude")).find((s) => s.id === id)?.family).toBe("claude");
      expect((await assembleTrainFor(dir, dir, new Set(), "/nonexistent/loom-agy", "/nonexistent/loom-agy")).find((s) => s.id === id)?.family).toBe("claude");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
