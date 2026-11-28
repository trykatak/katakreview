import { describe, expect, it, vi } from "vitest";

// the shim mutates process.env at module load, so each case loads it fresh
// with a controlled slice of the environment.
const KEYS = [
  "PULLFROG_MODEL",
  "KATAK_MODEL",
  "PULLFROG_AGENT",
  "KATAK_AGENT",
  "PULLFROG_E2E_LENS_BUDGET_MS",
  "KATAK_E2E_LENS_BUDGET_MS",
] as const;

async function loadShim(env: Partial<Record<(typeof KEYS)[number], string>>) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key] as string;
  }
  try {
    vi.resetModules();
    await import("./legacyEnv.ts");
    return Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  } finally {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key] as string;
    }
  }
}

describe("legacyEnv shim", () => {
  it("mirrors a legacy PULLFROG_* name to KATAK_* when the new name is unset", async () => {
    const env = await loadShim({ PULLFROG_MODEL: "anthropic/claude-opus-4-6" });
    expect(env.KATAK_MODEL).toBe("anthropic/claude-opus-4-6");
    expect(env.PULLFROG_MODEL).toBe("anthropic/claude-opus-4-6");
  });

  it("lets the KATAK_* spelling win when both are set", async () => {
    const env = await loadShim({ PULLFROG_MODEL: "old", KATAK_MODEL: "new" });
    expect(env.KATAK_MODEL).toBe("new");
    expect(env.PULLFROG_MODEL).toBe("old");
  });

  it("mirrors KATAK_* to PULLFROG_* for names upstream reads under the old spelling", async () => {
    const env = await loadShim({ KATAK_E2E_LENS_BUDGET_MS: "90000" });
    expect(env.PULLFROG_E2E_LENS_BUDGET_MS).toBe("90000");
    expect(env.KATAK_E2E_LENS_BUDGET_MS).toBe("90000");
  });

  it("leaves a PULLFROG_* value alone when KATAK_* is unset", async () => {
    const env = await loadShim({ PULLFROG_AGENT: "codex" });
    expect(env.KATAK_AGENT).toBe("codex");
  });
});
