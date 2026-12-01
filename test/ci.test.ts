import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import ts from "typescript";
import { agents } from "../agents/index.ts";
import packageJson from "../package.json" with { type: "json" };
import type { WorkflowPermissions } from "../external.ts";
import { AZURE_PROVIDER, OPENAI_COMPATIBLE_PROVIDER, providers } from "../models.ts";
import { RUN_STATUS_CHECK_NAME } from "../utils/runStatusCheck.ts";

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

type ReleaseStep = {
  name?: string;
  id?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
};

const actionWorkflow = parse(
  readFileSync(join(actionDir, ".github/workflows/test.katak.yml"), "utf-8")
) as Workflow;
const releaseSteps = (
  parse(readFileSync(join(actionDir, ".github/workflows/release.katak.yml"), "utf-8")) as Workflow
).jobs.release.steps as ReleaseStep[];
const TAG_STEP = "Release only the v<package.json version> tag";
const RELEASE_STEP = "Create GitHub release";

function runReleaseStep(name: string, tag: string): { code: number; output: string; writes: string } {
  const step = releaseSteps.find((candidate) => candidate.name === name);
  if (!step?.run) throw new Error(`release.katak.yml has no run step named "${name}"`);
  const dir = mkdtempSync(join(tmpdir(), "release-step-"));
  const outputFile = join(dir, "github-output");
  const writes = () => (existsSync(outputFile) ? readFileSync(outputFile, "utf-8") : "");
  try {
    const output = execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run], {
      cwd: actionDir,
      env: { ...process.env, ...step.env, TAG: tag, GITHUB_OUTPUT: outputFile },
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, output, writes: writes() };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return {
      code: failure.status ?? 1,
      output: `${failure.stdout ?? ""}${failure.stderr ?? ""}`,
      writes: writes(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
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
  const version = `v${packageJson.version}`;

  it("creates the release only when the tag step sets release=true, and only after it", () => {
    const tagStep = releaseSteps.find((step) => step.name === TAG_STEP);
    expect(tagStep?.id).toBeTruthy();
    const create = releaseSteps.findIndex((step) => step.name === RELEASE_STEP);
    expect(create).toBeGreaterThan(releaseSteps.indexOf(tagStep!));
    expect(releaseSteps[create]?.if).toBe(`steps.${tagStep?.id}.outputs.release == 'true'`);
  });

  it("releases v<package.json version>", () => {
    expect(runReleaseStep(TAG_STEP, version)).toMatchObject({ code: 0, writes: "release=true\n" });
  });

  it("skips a moving tag with a notice and no release", () => {
    for (const tag of ["v0", "v1", "v1.1"]) {
      const skipped = runReleaseStep(TAG_STEP, tag);
      expect(skipped.code, tag).toBe(0);
      expect(skipped.output, tag).toContain("::notice::");
      expect(skipped.writes, tag).toBe("release=false\n");
    }
  });

  it("fails every other tag before any release", () => {
    for (const tag of ["v9.9.9", `${version}.1`, "1.1.0", "v-next", "v1.x"]) {
      const refused = runReleaseStep(TAG_STEP, tag);
      expect(refused.code, tag).toBeGreaterThan(0);
      expect(refused.output, tag).toContain("::error::");
      expect(refused.writes, tag).toBe("");
    }
  });
});

const BRAND_PATTERNS = [
  /[\w./%:#-]*(?:pullfrog\.com|discord\.gg|x\.com\/pullfrog)[\w./%#-]*/g,
  /\bPullfrog\b/g,
  /vayazka\.com/gi,
  /katakpull/gi,
  /npx pullfrog|npm (?:i|install) pullfrog|pullfrog@latest/g,
];
type BrandAllowance = { count: number; followUp: "F2" | "legacy" | "wire" };
const ACCEPTED_BRAND_LITERALS: Record<string, Record<string, BrandAllowance>> = {
  "utils/leapingComment.ts": {
    "https://uploads.pullfrog.com/Progress%20Indicator.gif": { count: 1, followUp: "legacy" },
  },
  "utils/billingErrors.ts": {
    "**Pullfrog's free trial for ": { count: 1, followUp: "F2" },
    "Pullfrog keeps running on private repos through ": { count: 1, followUp: "F2" },
    "**Pullfrog is ": { count: 1, followUp: "F2" },
    "Your Pullfrog Router balance is empty.": { count: 1, followUp: "F2" },
    "Your Pullfrog Router balance is used up.": { count: 1, followUp: "F2" },
    "Your Pullfrog Router balance ran out partway through this run.": { count: 1, followUp: "F2" },
    "Your Pullfrog Router balance is empty, and the monthly spend limit blocks the next auto-reload.": {
      count: 1,
      followUp: "F2",
    },
    "Pullfrog can't complete a 3D Secure check from inside a workflow. Add credit once by hand, and later runs draw on that balance without another check.": {
      count: 1,
      followUp: "F2",
    },
    "Update your payment method, and Pullfrog will retry on the next run.": {
      count: 1,
      followUp: "F2",
    },
    "Your Pullfrog balance is empty.": { count: 1, followUp: "F2" },
  },
  "utils/proxy.ts": {
    "Pullfrog's billing service is temporarily unavailable, so this run didn't start.": {
      count: 1,
      followUp: "F2",
    },
    "Pullfrog couldn't match this repository to its account.": { count: 1, followUp: "F2" },
    "X-Pullfrog-Funding-Source": { count: 2, followUp: "wire" },
    "pick a model in your Pullfrog repo settings for stronger reviews.": {
      count: 1,
      followUp: "F2",
    },
    " overridden — it is not one of the models Pullfrog for OSS ": { count: 1, followUp: "F2" },
    "; pick a funded model in your Pullfrog ": { count: 1, followUp: "F2" },
    "); add a card in your Pullfrog org billing settings.": { count: 1, followUp: "F2" },
    "); add its provider key in your Pullfrog settings to run it.": { count: 1, followUp: "F2" },
  },
  "utils/modelAccess.ts": {
    "This repo runs on Pullfrog's OSS subsidy, which funds a set of pre-approved models: ": {
      count: 1,
      followUp: "F2",
    },
    "Pullfrog Router can't serve this model. Pick a Router-supported model, or connect your own provider to run it directly.": {
      count: 1,
      followUp: "F2",
    },
  },
  "utils/apiKeys.ts": {
    "Your katakpull Router balance is empty": { count: 1, followUp: "F2" },
    " of trial usage credits have been used up, so you'll need to connect a provider to continue using katakpull.": {
      count: 1,
      followUp: "F2",
    },
  },
  "utils/runContext.ts": {
    "X-Pullfrog-Credential-Pools": { count: 1, followUp: "wire" },
  },
  "configuration.ts": {
    "provider credentials or Pullfrog Router": { count: 1, followUp: "F2" },
  },
};

function trackedSources(): [file: string, text: string][] {
  const tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: actionDir,
    encoding: "utf-8",
  });
  const sources: [string, string][] = [];
  for (const file of tracked.split("\0").filter(Boolean)) {
    if (
      file.startsWith("test/") ||
      file.endsWith(".test.ts") ||
      file.startsWith("mcp/__fixtures__/") ||
      file.endsWith(".snap") ||
      file === "pnpm-lock.yaml"
    ) {
      continue;
    }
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

function typeScriptStringLiterals(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const literals: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) return;
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      literals.push(node.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return literals;
}

function lintedLiterals(file: string, text: string): string[] {
  return file.endsWith(".ts") ? typeScriptStringLiterals(file, text) : text.split(/\r?\n/);
}

describe("brand lint", () => {
  it("has no stale brand wording beyond the accepted literals", () => {
    const found: Record<string, Record<string, number>> = {};
    let hitCount = 0;
    for (const [file, text] of trackedSources()) {
      if (file === "LICENSE") continue;
      for (const literal of lintedLiterals(file, text)) {
        for (const pattern of BRAND_PATTERNS) {
          for (const _match of literal.matchAll(pattern)) {
            (found[file] ??= {})[literal] = (found[file]?.[literal] ?? 0) + 1;
            hitCount += 1;
          }
        }
      }
    }
    const offenders: { file: string; literal: string; count: number }[] = [];
    for (const [file, literals] of Object.entries(found)) {
      for (const [literal, count] of Object.entries(literals)) {
        const accepted = ACCEPTED_BRAND_LITERALS[file]?.[literal];
        if (count > (accepted?.count ?? 0)) offenders.push({ file, literal, count });
      }
    }
    const offenderFiles = new Set(offenders.map(({ file }) => file)).size;
    const rows = offenders.map(({ file, literal, count }) => {
      const accepted = ACCEPTED_BRAND_LITERALS[file]?.[literal];
      const followUp = accepted ? ` (${accepted.followUp})` : "";
      return `${file}: ${JSON.stringify(literal)} ×${count} (accepted ${accepted?.count ?? 0})${followUp}`;
    });
    expect(
      rows,
      `${offenders.length} offending hits in ${offenderFiles} files; ${hitCount} total hits before allow-listing`
    ).toEqual([]);
  });

  it("keeps katak console hosts in their three URL helpers", () => {
    const allowed = new Set(["utils/consoleUrl.ts", "utils/apiUrl.ts", "commands/_shared.ts"]);
    const offenders: string[] = [];
    for (const [file, text] of trackedSources()) {
      if (allowed.has(file) || !file.endsWith(".ts")) continue;
      for (const literal of typeScriptStringLiterals(file, text)) {
        if (/https:\/\/(api\.)?katak\.review/.test(literal)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the run status check distinct from the /connect job name", () => {
    expect(RUN_STATUS_CHECK_NAME).not.toBe("katak");
  });
});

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
