import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRunContext } from "./runContext.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchRunContext defaults to katak's App bot until the dispatcher serves run-context (LUPI-46)", () => {
  it("degrades a 404 (no run-context on katak yet) to katak's bot identity", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "not found" }), { status: 404 }))
    );
    const ctx = await fetchRunContext({
      token: "ghs_test",
      repoContext: { owner: "acme", name: "repo" },
      plainPrompt: false,
    });
    expect(ctx.settings.botLogin).toBe("katak-review[bot]");
    expect(ctx.settings.botUserId).toBe("332792006");
    expect(ctx.settings.codexHarness).toBe(false);
  });
});
