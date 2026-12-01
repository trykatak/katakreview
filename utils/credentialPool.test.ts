import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openAICompatibleSetupMissing } from "./apiKeys.ts";
import { initToolState } from "../toolState.ts";
import type { RunContextData } from "./runContextData.ts";
import type { CredentialCandidate } from "./subscriptionCredentials.ts";
import { probeInference, probeSubscription } from "./subscriptionProbe.ts";

vi.mock("./openCodeModels.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./openCodeModels.ts")>();
  return { ...actual, authorizeModel: vi.fn() };
});

vi.mock("./subscriptionProbe.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./subscriptionProbe.ts")>();
  return {
    ...actual,
    probeInference: vi.fn(actual.probeInference),
    probeSubscription: vi.fn(actual.probeSubscription),
  };
});

const ENV_NAMES = [
  "ANTHROPIC_API_KEY",
  "API_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CODEX_AUTH_JSON",
  "GROK_AUTH_JSON",
  "PULLFROG_AGENT",
  "PULLFROG_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_COMPATIBLE_API_KEY",
  "OPENAI_COMPATIBLE_BASE_URL",
  "OPENAI_COMPATIBLE_CONTEXT",
  "OPENAI_COMPATIBLE_MAX_OUTPUT",
  "OPENAI_COMPATIBLE_MODEL",
  "XAI_API_KEY",
] as const;

const ORIGINAL_ENV = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));

const OPENAI_ENV = {
  OPENAI_COMPATIBLE_API_KEY: "workflow-openai-key",
  OPENAI_COMPATIBLE_BASE_URL: "https://example.test/v1",
  OPENAI_COMPATIBLE_CONTEXT: "128000",
  OPENAI_COMPATIBLE_MAX_OUTPUT: "16384",
  OPENAI_COMPATIBLE_MODEL: "glm-test",
} as const;

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  for (const name of ENV_NAMES) delete process.env[name];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  for (const name of ENV_NAMES) {
    const value = ORIGINAL_ENV[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function context(candidates: CredentialCandidate[]): RunContextData {
  return {
    credentialAccess: { token: "test-run-token", candidates },
    repo: { owner: "acme", name: "repo" },
    repoSettings: {
      model: null,
      effort: null,
      modes: [],
      setupScript: null,
      postCheckoutScript: null,
      prepushScript: null,
      stopScript: null,
      push: "restricted",
      shell: "restricted",
      prApproveEnabled: false,
      reviewDrafts: false,
      autoMergeEnabled: false,
      codexHarness: false,
      signedCommits: false,
      repoIntelligence: false,
      botLogin: "pullfrog[bot]",
      botUserId: "332792006",
      progressComments: true,
      statusChecks: true,
      approvalCheck: false,
      modeInstructions: {},
      learnings: null,
      learningsHeadings: [],
      envAllowlist: null,
      xrepoBrief: null,
      xrepoLearnings: null,
    },
    apiToken: "",
    oss: false,
    plan: "none",
  };
}

function createToolState() {
  return initToolState({
    progressComment: undefined,
    owner: "acme",
    name: "repo",
    dir: process.cwd(),
  });
}

function providerCandidate(name: string, id = "prov:1"): CredentialCandidate {
  return { id, name, source: "account" };
}

function stubCredentialFetch(selected: { name: string; value: string }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/api/runtime/credentials") {
        return Response.json({ ...selected, receipt: "test-receipt" });
      }
      if (url.pathname === "/api/runtime/credentials/status") return Response.json({});
      throw new Error(`unexpected fetch path: ${url.pathname}`);
    })
  );
}

async function initializeOpenAIPool(ctx: RunContextData) {
  const { initializeCredentialPool } = await import("./credentialPool.ts");
  await initializeCredentialPool({
    ctx,
    slug: "openai-compatible/byok",
    injected: [],
    exclude: [],
  });
}

function expectOpenAIConfigUnchanged() {
  expect({
    baseUrl: process.env.OPENAI_COMPATIBLE_BASE_URL,
    model: process.env.OPENAI_COMPATIBLE_MODEL,
    context: process.env.OPENAI_COMPATIBLE_CONTEXT,
    maxOutput: process.env.OPENAI_COMPATIBLE_MAX_OUTPUT,
  }).toEqual({
    baseUrl: OPENAI_ENV.OPENAI_COMPATIBLE_BASE_URL,
    model: OPENAI_ENV.OPENAI_COMPATIBLE_MODEL,
    context: OPENAI_ENV.OPENAI_COMPATIBLE_CONTEXT,
    maxOutput: OPENAI_ENV.OPENAI_COMPATIBLE_MAX_OUTPUT,
  });
}

describe("credential pool displacement", () => {
  it("A. keeps endpoint config when the workflow key wins", async () => {
    Object.assign(process.env, OPENAI_ENV);
    const ctx = context([providerCandidate("OPENAI_COMPATIBLE_API_KEY")]);
    await initializeOpenAIPool(ctx);
    const { selectConfiguredCredential } = await import("./credentialPool.ts");

    const selected = await selectConfiguredCredential({
      ctx,
      model: "openai-compatible/glm-5.3-flash",
      toolState: createToolState(),
    });

    expect(selected).toBe(true);
    expect(process.env.OPENAI_COMPATIBLE_API_KEY).toBeTruthy();
    expect(openAICompatibleSetupMissing(undefined)).toEqual([]);
    expectOpenAIConfigUnchanged();
  });

  it("B. keeps endpoint config when the stored key wins", async () => {
    Object.assign(process.env, OPENAI_ENV);
    delete process.env.OPENAI_COMPATIBLE_API_KEY;
    const ctx = context([providerCandidate("OPENAI_COMPATIBLE_API_KEY")]);
    stubCredentialFetch({
      name: "OPENAI_COMPATIBLE_API_KEY",
      value: "stored-openai-key",
    });
    await initializeOpenAIPool(ctx);
    const { selectConfiguredCredential } = await import("./credentialPool.ts");

    const selected = await selectConfiguredCredential({
      ctx,
      model: "openai-compatible/glm-5.3-flash",
      toolState: createToolState(),
    });

    expect(selected).toBe(true);
    expect(process.env.OPENAI_COMPATIBLE_API_KEY).toBe("stored-openai-key");
    expect(openAICompatibleSetupMissing(undefined)).toEqual([]);
    expectOpenAIConfigUnchanged();
  });

  it("C. lists only credentials for BYOK endpoint providers", async () => {
    const { getModelCredentialVars, getModelEnvVars } = await import("../models.ts");

    expect(getModelCredentialVars("openai-compatible/byok")).toEqual([
      "OPENAI_COMPATIBLE_API_KEY",
    ]);
    expect(getModelCredentialVars("azure/byok")).toEqual(["AZURE_API_KEY"]);
    expect(getModelCredentialVars("bedrock/byok")).toEqual(["AWS_BEARER_TOKEN_BEDROCK"]);
    expect(getModelCredentialVars("vertex/byok")).toEqual(["VERTEX_SERVICE_ACCOUNT_JSON"]);
    expect(getModelCredentialVars("anthropic/claude-opus")).toEqual(
      getModelEnvVars("anthropic/claude-opus")
    );
  });

  it("D. keeps an Anthropic subscription ahead of the workflow key", async () => {
    process.env.ANTHROPIC_API_KEY = "workflow-anthropic-key";
    const ctx = context([providerCandidate("CLAUDE_CODE_OAUTH_TOKEN")]);
    stubCredentialFetch({ name: "CLAUDE_CODE_OAUTH_TOKEN", value: "stored-claude-token" });
    vi.mocked(probeSubscription).mockResolvedValueOnce({ status: "usable" });
    const { initializeCredentialPool, selectConfiguredCredential } = await import(
      "./credentialPool.ts"
    );
    await initializeCredentialPool({
      ctx,
      slug: "anthropic/claude-opus",
      injected: [],
      exclude: [],
    });

    const selected = await selectConfiguredCredential({
      ctx,
      model: "anthropic/claude-opus",
      toolState: createToolState(),
    });

    expect(selected).toBe(true);
    expect(process.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("stored-claude-token");
  });

  it("E. keeps the workflow key when the Anthropic subscription is refused", async () => {
    process.env.ANTHROPIC_API_KEY = "workflow-anthropic-key";
    const ctx = context([providerCandidate("CLAUDE_CODE_OAUTH_TOKEN")]);
    stubCredentialFetch({ name: "CLAUDE_CODE_OAUTH_TOKEN", value: "stored-claude-token" });
    vi.mocked(probeSubscription).mockResolvedValueOnce({
      status: "rejected",
      detail: "subscription refused",
    });
    vi.mocked(probeInference).mockResolvedValueOnce({ status: "usable" });
    const { initializeCredentialPool, selectConfiguredCredential } = await import(
      "./credentialPool.ts"
    );
    await initializeCredentialPool({
      ctx,
      slug: "anthropic/claude-opus",
      injected: [],
      exclude: [],
    });

    const selected = await selectConfiguredCredential({
      ctx,
      model: "anthropic/claude-opus",
      toolState: createToolState(),
    });

    expect(selected).toBe(true);
    expect(process.env.ANTHROPIC_API_KEY).toBe("workflow-anthropic-key");
    expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  });

  it("F. rejects a candidate that names endpoint config", async () => {
    Object.assign(process.env, OPENAI_ENV);
    const ctx = context([providerCandidate("OPENAI_COMPATIBLE_BASE_URL", "prov:9")]);
    await initializeOpenAIPool(ctx);
    const { selectConfiguredCredential } = await import("./credentialPool.ts");

    const selected = await selectConfiguredCredential({
      ctx,
      model: "openai-compatible/glm-5.3-flash",
      toolState: createToolState(),
    });

    expect(selected).toBe(false);
    expect(process.env.OPENAI_COMPATIBLE_API_KEY).toBe(OPENAI_ENV.OPENAI_COMPATIBLE_API_KEY);
    expectOpenAIConfigUnchanged();
  });

  it("G. keeps every provider credential list inside its envVars", async () => {
    const { bundledProviders, getModelCredentialVars } = await import("../models.ts");

    for (const [providerSlug, config] of Object.entries(bundledProviders)) {
      const model = Object.keys(config.models)[0];
      expect(model).toBeDefined();
      const credentials = getModelCredentialVars(`${providerSlug}/${model}`);
      if (config.credentials) {
        expect(credentials).toEqual(config.credentials);
        expect(config.credentials.every((name) => config.envVars.includes(name))).toBe(true);
      }
    }
  });
});
