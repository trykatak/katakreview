import { getApiUrl } from "./apiUrl.ts";
import { log } from "./cli.ts";
import { getLastRunToken } from "./payload.ts";

export type UsageReportOutcome =
  | {
      kind: "sent";
      status: number;
      entries: number;
      tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
      costUsd: number;
    }
  | { kind: "rejected"; status: number; error: string }
  | { kind: "failed"; reason: string }
  | { kind: "skipped"; reason: "not a dispatched run" | "no usage recorded" };

function finish<T extends UsageReportOutcome>(outcome: T, message: string): T {
  log.info(message);
  return outcome;
}

function failureReason(error: unknown): string {
  if (error instanceof Error && error.name === "AbortError") return "AbortError";
  if (error instanceof TypeError) {
    const cause = error.cause;
    const code =
      typeof cause === "object" && cause !== null && "code" in cause
        ? String(cause.code)
        : undefined;
    return `${error.name}: ${error.message}${code ? ` (${code})` : ""}`;
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export async function reportUsage(toolState: {
  usageEntries: Array<{
    agent: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number | undefined;
    cacheWriteTokens?: number | undefined;
    costUsd?: number | undefined;
  }>;
  model?: string | undefined;
}): Promise<UsageReportOutcome> {
  const runToken = getLastRunToken();
  const repo = process.env.GITHUB_REPOSITORY;
  if (!runToken || !repo) {
    return finish(
      { kind: "skipped", reason: "not a dispatched run" },
      "» usage report skipped (not a dispatched run)"
    );
  }

  const total = toolState.usageEntries.reduce(
    (acc, e) => ({
      input: acc.input + (e.inputTokens || 0),
      output: acc.output + (e.outputTokens || 0),
      cacheRead: acc.cacheRead + (e.cacheReadTokens || 0),
      cacheWrite: acc.cacheWrite + (e.cacheWriteTokens || 0),
      costUsd: acc.costUsd + (e.costUsd || 0),
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }
  );
  if (total.input === 0 && total.output === 0) {
    return finish(
      { kind: "skipped", reason: "no usage recorded" },
      "» usage report skipped (no usage recorded)"
    );
  }

  const body = JSON.stringify({
    runToken,
    repo,
    model: toolState.model ?? null,
    usage: total,
  });

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let resp: Response;
    try {
      resp = await fetch(`${getApiUrl()}/api/runs/usage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) {
      const responseBody = (await resp.json().catch(() => null)) as { error?: unknown } | null;
      const error =
        typeof responseBody?.error === "string" && responseBody.error.length > 0
          ? responseBody.error
          : "unknown error";
      return finish(
        { kind: "rejected", status: resp.status, error },
        `» usage report rejected (${resp.status} ${error})`
      );
    }
    const tokens = {
      input: total.input,
      output: total.output,
      cacheRead: total.cacheRead,
      cacheWrite: total.cacheWrite,
    };
    return finish(
      {
        kind: "sent",
        status: resp.status,
        entries: toolState.usageEntries.length,
        tokens,
        costUsd: total.costUsd,
      },
      `» usage report sent (${resp.status}, ${toolState.usageEntries.length} entries, in=${total.input} out=${total.output} cache=${total.cacheRead}/${total.cacheWrite}, $${total.costUsd.toFixed(2)})`
    );
  } catch (error) {
    const reason = failureReason(error);
    return finish({ kind: "failed", reason }, `» usage report failed (${reason})`);
  }
}
