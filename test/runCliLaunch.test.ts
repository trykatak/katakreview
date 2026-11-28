import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const actionDir = resolve(import.meta.dirname, "..");

/** what `node entry.ts` printed, whatever it exited with: the bootstrap and the CLI both inherit the pipes */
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

// katakreview is not published to npm, so a workflow that uses
// trykatak/katakreview at any ref must get the bundled CLI, with no override set
describe("the action bootstrap", () => {
  it.each([
    {
      workflow: "uses: trykatak/katakreview@v1.0.0",
      env: { GITHUB_ACTION_REPOSITORY: "trykatak/katakreview", GITHUB_ACTION_REF: "v1.0.0" },
    },
    {
      workflow: "uses: trykatak/katakreview@main",
      env: { GITHUB_ACTION_REPOSITORY: "trykatak/katakreview", GITHUB_ACTION_REF: "main" },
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
      if (Number(process.versions.node.split(".")[0]) >= 24) {
        // the bundled CLI stopped at its first input check: the run reached it
        expect(output).toContain("one of 'prompt' or 'prompt_file' inputs is required");
      }
    },
    60_000
  );
});
