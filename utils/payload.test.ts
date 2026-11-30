import { afterEach, describe, expect, it, vi } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import type { RepoSettings } from "./runContext.ts";
import {
  Inputs,
  JsonPayload,
  resolveCheckFlags,
  resolvePayload,
  resolvePromptInput,
} from "./payload.ts";

describe("Inputs schema", () => {
  it("accepts prompt or prompt_file, both optional at the schema level", () => {
    expect(Inputs.assert({ prompt: "test prompt" })).toEqual({ prompt: "test prompt" });
    expect(Inputs.assert({ prompt_file: ".github/pullfrog/triage.md" })).toEqual({
      prompt_file: ".github/pullfrog/triage.md",
    });
    expect(() => Inputs.assert({})).not.toThrow();
  });

  it.each([
    ["push", "enabled"],
    ["push", "disabled"],
    ["push", undefined],
    ["shell", "enabled"],
    ["shell", "restricted"],
    ["shell", "disabled"],
    ["shell", undefined],
    ["timeout", "10m"],
    ["timeout", "1h30m"],
    ["timeout", "30s"],
    ["timeout", undefined],
  ] as const)("should accept %s for %s", (prop, value) => {
    const input = { prompt: "test", [prop]: value };
    expect(() => Inputs.assert(input)).not.toThrow();
  });

  it.each([["push"], ["shell"]] as const)("should reject invalid %s values", (prop) => {
    const input = { prompt: "test", [prop]: "invalid" as any };
    expect(() => Inputs.assert(input)).toThrow();
  });
});

describe("JsonPayload schema", () => {
  it("requires ~pullfrog and version and prompt", () => {
    const result = JsonPayload.assert({
      "~pullfrog": true,
      version: "1.2.3",
      prompt: "test prompt",
    });
    expect(result).toMatchObject({ "~pullfrog": true, version: "1.2.3", prompt: "test prompt" });
    expect(() => JsonPayload.assert({})).toThrow();
    expect(() => JsonPayload.assert({ "~pullfrog": true })).toThrow();
    expect(() => JsonPayload.assert({ version: "1.2.3" })).toThrow();
  });

  it.each([
    ["timeout", "10m"],
    ["timeout", "1h30m"],
    ["timeout", "30s"],
    ["model", "anthropic/claude-opus"],
    ["event", { trigger: "unknown" }],
  ] as const)("should accept optional %s with value %s", (prop, value) => {
    const input = { "~pullfrog": true, version: "1.2.3", prompt: "test prompt", [prop]: value };
    expect(() => JsonPayload.assert(input)).not.toThrow();
  });
});

const CODENAV = ["KATAK_CODENAV", "PULLFROG_CODENAV"] as const;
const PROMPT_BEFORE = process.env.INPUT_PROMPT;

/** a codenav run's payload, resolved after the start-up shim mirrored `PULLFROG_*` to `KATAK_*` */
async function codenavForDispatch(
  env: Partial<Record<(typeof CODENAV)[number], string>>
): Promise<boolean> {
  for (const name of CODENAV) delete process.env[name];
  Object.assign(process.env, env);
  vi.resetModules();
  await import("../utils/legacyEnv.ts");
  process.env.INPUT_PROMPT = JSON.stringify({
    "~pullfrog": true,
    version: packageJson.version,
    prompt: "review this",
    rollouts: ["codenav"],
  });
  return resolvePayload(resolvePromptInput(), {} as RepoSettings).codenav;
}

describe("status check flags", () => {
  it.each([
    [undefined, false, { statusChecks: true, approvalCheck: false }],
    ["enabled", false, { statusChecks: true, approvalCheck: true }],
    ["disabled", false, { statusChecks: false, approvalCheck: false }],
    [undefined, true, { statusChecks: true, approvalCheck: true }],
    ["enabled", true, { statusChecks: true, approvalCheck: true }],
    ["disabled", true, { statusChecks: false, approvalCheck: true }],
  ] as const)(
    "resolves input %s with approval setting %s",
    (statusChecksInput, approvalSetting, expected) => {
      expect(
        resolveCheckFlags(
          { status_checks: statusChecksInput },
          { statusChecks: true, approvalCheck: approvalSetting }
        )
      ).toEqual(expected);
    }
  );
});

describe("codenav in the dispatch payload", () => {
  afterEach(() => {
    for (const name of CODENAV) delete process.env[name];
    if (PROMPT_BEFORE === undefined) delete process.env.INPUT_PROMPT;
    else process.env.INPUT_PROMPT = PROMPT_BEFORE;
  });

  it("stays on when the rollouts name it and nothing forces it", async () => {
    expect(await codenavForDispatch({})).toBe(true);
  });

  it.each(CODENAV)("%s=0 turns a codenav run off", async (name) => {
    expect(await codenavForDispatch({ [name]: "0" })).toBe(false);
  });
});
