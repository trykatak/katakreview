import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const PINS = ["KATAK_OPENCODE_VERSION", "PULLFROG_OPENCODE_VERSION"] as const;
type Pin = (typeof PINS)[number];

afterEach(() => {
  vi.restoreAllMocks();
});

/** the generation a fresh run picks, and the info lines it logs, with the start-up shim already applied */
async function pick(env: Partial<Record<Pin, string>>): Promise<{ generation: number; lines: string }> {
  const saved = Object.fromEntries(PINS.map((name) => [name, process.env[name]]));
  for (const name of PINS) {
    if (env[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  const cwd = mkdtempSync(join(tmpdir(), "opencode-generation-"));
  try {
    vi.resetModules();
    await import("../utils/legacyEnv.ts");
    const { log } = await import("../utils/log.ts");
    const info = vi.spyOn(log, "info").mockImplementation(() => {});
    const { opencodeGeneration } = await import("./opencodeGeneration.ts");
    const generation = opencodeGeneration({ cwd, rollouts: [] });
    return { generation, lines: info.mock.calls.map((call) => call.join(" ")).join("\n") };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    for (const name of PINS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

describe("opencodeGeneration", () => {
  it("runs V2 and says so when nothing pins the generation", async () => {
    const picked = await pick({});
    expect(picked.generation).toBe(2);
    expect(picked.lines).toContain("» opencode: V2 (default)");
  });

  it.each(PINS)("runs V1 when %s=1, and names the katak spelling in the log", async (name) => {
    const picked = await pick({ [name]: "1" });
    expect(picked.generation).toBe(1);
    expect(picked.lines).toContain("» opencode: V1 (KATAK_OPENCODE_VERSION=1)");
    expect(picked.lines).not.toContain("PULLFROG_");
  });
});
