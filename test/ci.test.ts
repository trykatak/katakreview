import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { agents } from "../agents/index.ts";
import packageJson from "../package.json" with { type: "json" };
import type { WorkflowPermissions } from "../external.ts";
import { AZURE_PROVIDER, OPENAI_COMPATIBLE_PROVIDER, providers } from "../models.ts";

// upstream pulled a second workflow from the parent monorepo (pullfrog/app)
// and asserted parity with this one. katakreview is a standalone repo — there
// is no parent workflow — so only the action-repo assertions remain.

const __dirname = dirname(fileURLToPath(import.meta.url));
const actionDir = join(__dirname, "..");

type WorkflowJob = {
  "runs-on": string;
  "timeout-minutes"?: number;
  permissions?: WorkflowPermissions;
  strategy?: { "fail-fast": boolean; matrix: Record<string, unknown> };
  env?: Record<string, string>;
  steps?: unknown[];
};

type Workflow = {
  name: string;
  jobs: Record<string, WorkflowJob>;
};

const actionWorkflow = parse(
  readFileSync(join(actionDir, ".github/workflows/test.katak.yml"), "utf-8")
) as Workflow;
const releaseSteps = (
  parse(readFileSync(join(actionDir, ".github/workflows/release.katak.yml"), "utf-8")) as Workflow
).jobs.release.steps as { name?: string; run?: string; env?: Record<string, string> }[];
const TAG_CHECK = "Check the tag is v<package.json version>";

/** what a tag push gets from one release step: its exit code and what it printed */
function runReleaseStep(name: string, tag: string): { code: number; output: string } {
  const step = releaseSteps.find((candidate) => candidate.name === name);
  if (!step?.run) throw new Error(`release.katak.yml has no run step named "${name}"`);
  try {
    return {
      code: 0,
      output: execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run], {
        cwd: actionDir,
        env: { ...process.env, ...step.env, TAG: tag },
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failure.status ?? 1, output: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
  }
}

function getTestNamesFromDir(dir: string): string[] {
  const dirPath = join(__dirname, dir);
  const files = readdirSync(dirPath).filter((f) => f.endsWith(".ts"));
  const names: string[] = [];

  for (const file of files) {
    const content = readFileSync(join(dirPath, file), "utf-8");
    const match = content.match(/^\s+name:\s*"([^"]+)"/m);
    if (match) {
      names.push(match[1]);
    }
  }

  return names.sort();
}

function getEnvVarNames(job: WorkflowJob): string[] {
  return Object.keys(job.env ?? {}).sort();
}

const expectedAgents = Object.keys(agents).sort();
const crossagentTests = getTestNamesFromDir("crossagent");
const agnosticTests = getTestNamesFromDir("agnostic");
const adhocTests = getTestNamesFromDir("adhoc");

// all provider API key names + managed credentials (e.g. Codex auth blob)
// + GITHUB_TOKEN + model and opencode-generation overrides. openai-compatible and azure point at a
// backend only the customer has, so we hold no credential to wire into the CI
// env blocks — exclude them. bedrock/vertex are routing too but CI-wired with
// real test creds.
const UNTESTABLE_ROUTING: ReadonlySet<string> = new Set([
  OPENAI_COMPATIBLE_PROVIDER,
  AZURE_PROVIDER,
]);
const isUncatalogedByokProvider = (p: (typeof providers)[keyof typeof providers]) =>
  Object.values(p.models).every((m) => m.routing && UNTESTABLE_ROUTING.has(m.routing));
const expectedAgentEnvVars = [
  "GITHUB_TOKEN",
  ...new Set(
    Object.values(providers)
      .filter((p) => !isUncatalogedByokProvider(p))
      .flatMap((p) => [...p.envVars, ...(p.managedCredentials ?? [])])
  ),
  "KATAK_MODEL",
  "KATAK_OPENCODE_VERSION",
].sort();

const expectedAgnosticEnvVars = [
  "ANTHROPIC_API_KEY",
  "GITHUB_TOKEN",
  "KATAK_OPENCODE_VERSION",
].sort();

describe("ci workflow consistency", () => {
  it("no duplicate test names across directories", () => {
    const allNames = [...crossagentTests, ...agnosticTests, ...adhocTests];
    const duplicates = allNames.filter((name, idx) => allNames.indexOf(name) !== idx);
    expect(duplicates).toEqual([]);
  });

  describe("cross-agent tests", () => {
    const actionJob = actionWorkflow.jobs.agents;

    it("action agent matrix matches agents map", () => {
      expect((actionJob.strategy?.matrix.agent as string[])?.slice().sort()).toEqual(
        expectedAgents
      );
    });

    it("action test matrix matches crossagent/ directory", () => {
      expect((actionJob.strategy?.matrix.test as string[])?.slice().sort()).toEqual(
        crossagentTests
      );
    });

    it("env vars cover all provider API keys", () => {
      expect(getEnvVarNames(actionJob)).toEqual(expectedAgentEnvVars);
    });

    it("fail-fast is enabled", () => {
      expect(actionJob.strategy?.["fail-fast"]).toBe(true);
    });
  });

  describe("agnostic tests", () => {
    const actionJob = actionWorkflow.jobs.agnostic;

    it("action test matrix matches agnostic/ directory", () => {
      expect((actionJob.strategy?.matrix.test as string[])?.slice().sort()).toEqual(agnosticTests);
    });

    it("env vars are correct for agnostic tests", () => {
      expect(getEnvVarNames(actionJob)).toEqual(expectedAgnosticEnvVars);
    });

    it("fail-fast is enabled", () => {
      expect(actionJob.strategy?.["fail-fast"]).toBe(true);
    });
  });
});

describe("release workflow", () => {
  it("checks the tag against package.json before it creates the release", () => {
    const check = releaseSteps.findIndex((step) => step.name === TAG_CHECK);
    const create = releaseSteps.findIndex((step) => step.name === "Create GitHub release");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(create);
  });

  it("lets v<package.json version> through and refuses every other tag", () => {
    expect(runReleaseStep(TAG_CHECK, `v${packageJson.version}`).code).toBe(0);
    for (const tag of ["v9.9.9", `v${packageJson.version}.1`, "v1", packageJson.version]) {
      const refused = runReleaseStep(TAG_CHECK, tag);
      expect(refused.code, tag).toBeGreaterThan(0);
      expect(refused.output, tag).toContain("::error::");
    }
  });
});

const BRAND_LINK = /[\w./%:#-]*(?:pullfrog\.com|discord\.gg|x\.com\/pullfrog)[\w./%#-]*/g;
const ACCEPTED_BRAND_LINKS: Record<string, Record<string, number>> = {
  "utils/leapingComment.ts": {
    "https://uploads.pullfrog.com/Progress%20Indicator.gif": 1,
  },
  "utils/todoTracking.test.ts": {
    "https://uploads.pullfrog.com/Progress%20Indicator.gif": 1,
  },
};

/** every tracked file outside test/ and *.md with its text, which is what a release ships */
function trackedSources(): [file: string, text: string][] {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", ".", ":(exclude)test", ":(exclude)*.md"], {
    cwd: actionDir,
    encoding: "utf-8",
  });
  const sources: [string, string][] = [];
  for (const file of tracked.split("\0").filter(Boolean)) {
    let text: string;
    try {
      text = readFileSync(join(actionDir, file), "utf-8");
    } catch {
      continue;
    }
    if (!text.includes("\0")) sources.push([file, text]);
  }
  return sources;
}

describe("brand lint", () => {
  it("no pullfrog.com / discord.gg / x.com/pullfrog link outside test/ and *.md beyond the accepted ones", () => {
    const found: Record<string, Record<string, number>> = {};
    for (const [file, text] of trackedSources()) {
      for (const match of text.matchAll(BRAND_LINK)) {
        (found[file] ??= {})[match[0]] = (found[file]?.[match[0]] ?? 0) + 1;
      }
    }
    const offenders: string[] = [];
    for (const [file, urls] of Object.entries(found)) {
      for (const [url, count] of Object.entries(urls)) {
        const accepted = ACCEPTED_BRAND_LINKS[file]?.[url] ?? 0;
        if (count > accepted) offenders.push(`${file}: ${url} ×${count} (accepted ${accepted})`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// the action sets these under KATAK_* at run time, after the start-up shim ran, so a PULLFROG_ read of one is always unset
const SELF_ASSIGNED = [
  "TEMP_DIR",
  "DATA_DIR",
  "USAGE_SUMMARY_PATH",
  "STATE_DIR",
  "MCP_PORT",
  "GATE_URL",
  "BIN_NAME",
];
const LEGACY_READ = new RegExp(`\\bPULLFROG_(?:${SELF_ASSIGNED.join("|")})\\b`);

describe("env names", () => {
  it("the legacyEnv shim is the first import of every entrypoint", () => {
    const entrypoints = ["cli.ts", "entry.ts", "entryPost.ts"];
    const firstImport = Object.fromEntries(
      entrypoints.map((file) => [
        file,
        readFileSync(join(actionDir, file), "utf-8").match(/^import .*;$/m)?.[0],
      ])
    );
    expect(firstImport).toEqual(
      Object.fromEntries(entrypoints.map((file) => [file, 'import "./utils/legacyEnv.ts";']))
    );
  });

  it("no name the action assigns itself is read under the PULLFROG spelling", () => {
    const readers = trackedSources()
      .filter(([, text]) => LEGACY_READ.test(text))
      .map(([file]) => file);
    expect(readers).toEqual([]);
  });
});

describe("internal/index.ts module graph", () => {
  it("reaches no node builtin and no @actions package", async () => {
    const { metafile } = await build({
      entryPoints: [join(actionDir, "internal/index.ts")],
      absWorkingDir: actionDir,
      bundle: true,
      write: false,
      metafile: true,
      platform: "node",
      format: "esm",
      packages: "external",
      logLevel: "silent",
    });
    if (!metafile) throw new Error("esbuild returned no metafile");
    const heavy = Object.entries(metafile.inputs).flatMap(([input, { imports }]) =>
      imports
        .filter(
          (imported) =>
            imported.external && (isBuiltin(imported.path) || imported.path.startsWith("@actions/"))
        )
        .map((imported) => `${input} -> ${imported.path}`)
    );
    expect(heavy).toEqual([]);
  });
});
