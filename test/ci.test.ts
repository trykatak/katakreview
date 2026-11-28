import { readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { agents } from "../agents/index.ts";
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

// KATAK SELFHOST: katakreview carries no pullfrog.com / Discord / X links in
// what it shows users. upstream adds some every release, so this ratchets:
// every match outside test/ and *.md must be in ACCEPTED_BRAND_LINKS, per file
// and per URL. a new line fails here instead of reaching a run comment. prune
// an entry when its line goes away.
const BRAND_LINK = /[\w./%:#-]*(?:pullfrog\.com|discord\.gg|x\.com\/pullfrog)[\w./%#-]*/g;
const ACCEPTED_BRAND_LINKS: Record<string, Record<string, number>> = {
  // the spinner katakreview 1.0.0 wrote: isLiveChecklistCommentBody still looks for it, and the
  // test quotes a list from that release
  "utils/leapingComment.ts": {
    "https://uploads.pullfrog.com/Progress%20Indicator.gif": 1,
  },
  "utils/todoTracking.test.ts": {
    "https://uploads.pullfrog.com/Progress%20Indicator.gif": 1,
  },
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".git") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (path === join(actionDir, "test")) continue;
      sourceFiles(path, out);
    } else if (!entry.endsWith(".md")) {
      out.push(path);
    }
  }
  return out;
}

describe("brand lint", () => {
  it("no pullfrog.com / discord.gg / x.com/pullfrog link outside test/ and *.md beyond the accepted ones", () => {
    const found: Record<string, Record<string, number>> = {};
    for (const path of sourceFiles(actionDir)) {
      const rel = relative(actionDir, path);
      let text: string;
      try {
        text = readFileSync(path, "utf-8");
      } catch {
        continue;
      }
      if (text.includes("\0")) continue; // binary
      for (const match of text.matchAll(BRAND_LINK)) {
        (found[rel] ??= {})[match[0]] = (found[rel]?.[match[0]] ?? 0) + 1;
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
