import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolState } from "../toolState.ts";
import { log } from "./cli.ts";
import { setLastRunToken } from "./payload.ts";
import { writeRunErrorOutputs } from "./runLifecycle.ts";
import { reportUsage } from "./usageReport.ts";

vi.mock("./errorReport.ts", () => ({ reportErrorToComment: vi.fn() }));

const info = vi.spyOn(log, "info").mockImplementation(() => {});
const debug = vi.spyOn(log, "debug").mockImplementation(() => {});
const originalRepository = process.env.GITHUB_REPOSITORY;
const entries = [
  {
    agent: "claude",
    inputTokens: 100,
    outputTokens: 30,
    cacheReadTokens: 7,
    cacheWriteTokens: 9,
    costUsd: 1.23,
  },
  { agent: "codex", inputTokens: 20, outputTokens: 5, costUsd: 0.006 },
];
let fetchMock: ReturnType<typeof vi.fn>;

function response(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function expectOneInfoLine(message: string): void {
  expect(info).toHaveBeenCalledTimes(1);
  expect(info).toHaveBeenCalledWith(message);
  expect(
    debug.mock.calls.filter(([loggedMessage]) => String(loggedMessage).includes("usage report"))
  ).toEqual([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  setLastRunToken("run-token");
  process.env.GITHUB_REPOSITORY = "acme/widgets";
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(() => {
  if (originalRepository === undefined) delete process.env.GITHUB_REPOSITORY;
  else process.env.GITHUB_REPOSITORY = originalRepository;
});

describe("reportUsage", () => {
  it("reports a skip outside a dispatched run", async () => {
    setLastRunToken("");
    await expect(reportUsage({ usageEntries: entries })).resolves.toEqual({
      kind: "skipped",
      reason: "not a dispatched run",
    });
    expectOneInfoLine("» usage report skipped (not a dispatched run)");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a skip when no usage was recorded", async () => {
    await expect(reportUsage({ usageEntries: [] })).resolves.toEqual({
      kind: "skipped",
      reason: "no usage recorded",
    });
    expectOneInfoLine("» usage report skipped (no usage recorded)");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the unchanged usage body and reports the sent totals", async () => {
    fetchMock.mockResolvedValue(response(200));
    await expect(reportUsage({ usageEntries: entries, model: "test-model" })).resolves.toEqual({
      kind: "sent",
      status: 200,
      entries: 2,
      tokens: { input: 120, output: 35, cacheRead: 7, cacheWrite: 9 },
      costUsd: 1.236,
    });
    expectOneInfoLine("» usage report sent (200, 2 entries, in=120 out=35 cache=7/9, $1.24)");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/runs\/usage$/);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({
      runToken: "run-token",
      repo: "acme/widgets",
      model: "test-model",
      usage: { input: 120, output: 35, cacheRead: 7, cacheWrite: 9, costUsd: 1.236 },
    });
  });

  it("reports the rejection status and server error", async () => {
    fetchMock.mockResolvedValue(response(401, { error: "invalid run token" }));
    await expect(reportUsage({ usageEntries: entries })).resolves.toEqual({
      kind: "rejected",
      status: 401,
      error: "invalid run token",
    });
    expectOneInfoLine("» usage report rejected (401 invalid run token)");
  });

  it("reports a fetch failure with its cause code", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }));
    await expect(reportUsage({ usageEntries: entries })).resolves.toEqual({
      kind: "failed",
      reason: "TypeError: fetch failed (ECONNREFUSED)",
    });
    expectOneInfoLine("» usage report failed (TypeError: fetch failed (ECONNREFUSED))");
  });

  it("reports the 5-second abort", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted", "AbortError"));
        });
      });
    });
    const pending = reportUsage({ usageEntries: entries });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toEqual({ kind: "failed", reason: "AbortError" });
    expectOneInfoLine("» usage report failed (AbortError)");
  });
});

describe("writeRunErrorOutputs", () => {
  it("reports usage from the failed run's tool state before returning", async () => {
    fetchMock.mockResolvedValue(response(200));
    const toolState = {
      usageEntries: entries,
      model: "failure-model",
      lastProgressBody: undefined,
    } as unknown as ToolState;
    await writeRunErrorOutputs({
      rendered: { summary: "run failed", comment: "run failed" },
      toolState,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      runToken: "run-token",
      repo: "acme/widgets",
      model: "failure-model",
      usage: { input: 120, output: 35, cacheRead: 7, cacheWrite: 9, costUsd: 1.236 },
    });
    expectOneInfoLine("» usage report sent (200, 2 entries, in=120 out=35 cache=7/9, $1.24)");
  });
});
