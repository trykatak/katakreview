import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BOT_LOGIN, DEFAULT_BOT_USER_ID, fetchRunContext } from "./runContext.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

// KATAK SELFHOST: the dispatcher has no run-context route yet (LUPI-46), so
// every run degrades to the defaults — which must name katak's own App bot,
// not upstream's. drop with the run-context endpoint.
describe("fetchRunContext defaults (katak)", () => {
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

  it("KATAK_BOT_LOGIN / KATAK_BOT_USER_ID override the defaults at load time", async () => {
    const saved = { login: process.env.KATAK_BOT_LOGIN, id: process.env.KATAK_BOT_USER_ID };
    process.env.KATAK_BOT_LOGIN = "acme-review[bot]";
    process.env.KATAK_BOT_USER_ID = "1234567";
    try {
      vi.resetModules();
      const fresh = await import("./runContext.ts");
      expect(fresh.DEFAULT_BOT_LOGIN).toBe("acme-review[bot]");
      expect(fresh.DEFAULT_BOT_USER_ID).toBe("1234567");
    } finally {
      if (saved.login === undefined) delete process.env.KATAK_BOT_LOGIN;
      else process.env.KATAK_BOT_LOGIN = saved.login;
      if (saved.id === undefined) delete process.env.KATAK_BOT_USER_ID;
      else process.env.KATAK_BOT_USER_ID = saved.id;
      vi.resetModules();
    }
    expect(DEFAULT_BOT_LOGIN).toBe("katak-review[bot]");
    expect(DEFAULT_BOT_USER_ID).toBe("332792006");
  });
});
