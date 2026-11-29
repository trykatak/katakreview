import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MIN_NODE_MAJOR } from "../commands/gha.ts";
import { resolveCliLaunch } from "../runCli.ts";

const actionDir = resolve(import.meta.dirname, "..");
const BUNDLED_CLI_INPUT_ERROR = "one of 'prompt' or 'prompt_file' inputs is required";

function bootstrapOutput(env: NodeJS.ProcessEnv): string {
  try {
    return execFileSync(process.execPath, ["entry.ts"], {
      cwd: actionDir,
      env,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
    });
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string };
    return `${failure.stdout ?? ""}${failure.stderr ?? ""}`;
  }
}

// the package outcome would run npx against the real registry, so it is asserted here and not below
describe("resolveCliLaunch", () => {
  // `uses: ./` reports no action repository
  it.each([
    { actionRepository: "trykatak/katakreview", forceLocal: undefined, expected: "local" },
    { actionRepository: "trykatak/katakreview", forceLocal: "0", expected: "local" },
    { actionRepository: "other/repo", forceLocal: undefined, expected: "package" },
    { actionRepository: "other/repo", forceLocal: "0", expected: "package" },
    { actionRepository: "other/repo", forceLocal: "1", expected: "local" },
    { actionRepository: undefined, forceLocal: undefined, expected: "package" },
    { actionRepository: undefined, forceLocal: "1", expected: "local" },
  ])(
    "action repository $actionRepository, KATAK_FORCE_LOCAL_CLI $forceLocal: $expected",
    ({ actionRepository, forceLocal, expected }) => {
      expect(resolveCliLaunch({ actionRepository, forceLocal })).toBe(expected);
    }
  );
});

describe("the action bootstrap", () => {
  it.each([
    {
      workflow: "uses: trykatak/katakreview@v1.0.0",
      env: {
        GITHUB_ACTION_REPOSITORY: "trykatak/katakreview",
        GITHUB_ACTION_REF: "v1.0.0",
        KATAK_FORCE_LOCAL_CLI: undefined,
      },
    },
    {
      workflow: "uses: trykatak/katakreview@main",
      env: {
        GITHUB_ACTION_REPOSITORY: "trykatak/katakreview",
        GITHUB_ACTION_REF: "main",
        KATAK_FORCE_LOCAL_CLI: undefined,
      },
    },
    {
      workflow: "uses: ./ with KATAK_FORCE_LOCAL_CLI=1, as .github/workflows/katak.yml runs it",
      env: {
        GITHUB_ACTION_REPOSITORY: undefined,
        GITHUB_ACTION_REF: undefined,
        KATAK_FORCE_LOCAL_CLI: "1",
      },
    },
  ])(
    "$workflow starts the bundled CLI and never a package runner",
    ({ env: workflowEnv }) => {
      const env: NodeJS.ProcessEnv = { ...process.env, ...workflowEnv };
      delete env.PULLFROG_FORCE_LOCAL_CLI;
      delete env.INPUT_PROMPT;
      delete env.INPUT_PROMPT_FILE;
      const output = bootstrapOutput(env);

      expect(output).not.toMatch(/npx|registry\.npmjs\.org/);
      if (Number(process.versions.node.split(".")[0]) >= MIN_NODE_MAJOR) {
        expect(output).toContain(BUNDLED_CLI_INPUT_ERROR);
      }
    },
    60_000
  );
});
