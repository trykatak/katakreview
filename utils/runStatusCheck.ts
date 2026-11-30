import { repoConsoleUrl } from "./consoleUrl.ts";

export const RUN_STATUS_CHECK_NAME = "katak-review";

export const GITHUB_ACTIONS_APP_SLUG = "github-actions";

/** the review-verdict check. opt-in, terminal-only, and deliberately separate from the above. */
export const APPROVAL_CHECK_NAME = "katak-review-approval";

export type RunStatusCheckConclusion =
  | "success"
  | "failure"
  | "cancelled"
  | "timed_out"
  | "action_required"
  | "neutral"
  | "skipped";

/**
 * Parse the on-the-wire `{ id: string }` shape (the form carried in `JsonPayload`) into
 * a check-run id. Mirrors `parseProgressComment` — returns undefined when the id isn't a
 * positive integer so callers can short-circuit cleanly.
 */
export function parseCheckRunId(raw: { id: string } | null | undefined): number | undefined {
  if (!raw?.id) return undefined;
  const id = parseInt(raw.id, 10);
  if (Number.isNaN(id) || id <= 0) return undefined;
  return id;
}

// minimal structural Octokit shape, matching the convention in progressComment.ts: the
// action package is on @octokit/rest v22 and the root project on v21, so a nominal type
// would clash. only the two methods used here are listed.
interface CheckRunResponse {
  data: { id: number; head_sha: string };
}
type CheckRunStatus = "queued" | "in_progress" | "completed";
type CheckRunOutput = { title: string; summary: string };

// `details_url` is deliberately `?: string` and never `| undefined`: octokit types it
// that way and the action compiles with `exactOptionalPropertyTypes`, so it must be
// omitted rather than set to undefined. hence the conditional assignment below.
// a `type` (not `interface`) so it gains an implicit index signature and stays
// assignable to octokit's `RequestParameters & {...}` param.
type CreateCheckRunParams = {
  owner: string;
  repo: string;
  name: string;
  head_sha: string;
  status?: CheckRunStatus;
  conclusion?: RunStatusCheckConclusion;
  details_url?: string;
  output?: CheckRunOutput;
};
type UpdateCheckRunParams = {
  owner: string;
  repo: string;
  check_run_id: number;
  status?: CheckRunStatus;
  conclusion?: RunStatusCheckConclusion;
  details_url?: string;
  output?: CheckRunOutput;
};
export interface RunStatusCheckOctokit {
  rest: {
    checks: {
      create: (params: CreateCheckRunParams) => Promise<CheckRunResponse>;
      update: (params: UpdateCheckRunParams) => Promise<CheckRunResponse>;
      get: (params: {
        owner: string;
        repo: string;
        check_run_id: number;
      }) => Promise<{ data: { status: string } }>;
      listForRef: (params: {
        owner: string;
        repo: string;
        ref: string;
        check_name?: string;
        status?: "queued" | "in_progress" | "completed";
      }) => Promise<{
        data: { check_runs: { id: number; app?: { slug?: string | null } | null }[] };
      }>;
    };
  };
}

const IN_PROGRESS_OUTPUT = {
  title: "katak is running",
  summary: "katak is working on this pull request. This check updates when the run finishes.",
};

function disableCheckLine(owner: string, repo: string): string {
  const url = repoConsoleUrl({ owner, name: repo });
  return `\n\nThis check reports run status only and gates nothing unless you required it in branch protection. To turn it off, set \`status_checks: disabled\` on the action in your workflow. [Open this repository in katak →](${url})`;
}

function logsLine(detailsUrl: string | undefined): string {
  return detailsUrl ? `\n\n[View the run logs →](${detailsUrl})` : "";
}

const TERMINAL_OUTPUT: Record<RunStatusCheckConclusion, { title: string; summary: string }> = {
  success: {
    title: "katak run completed",
    summary: "The katak run finished successfully.",
  },
  failure: {
    title: "katak run failed",
    summary: "The katak run failed.",
  },
  cancelled: {
    title: "katak run cancelled",
    summary: "The katak run was cancelled before it finished.",
  },
  timed_out: {
    title: "katak run timed out",
    summary: "The katak run exceeded its timeout.",
  },
  action_required: {
    title: "katak run needs attention",
    summary: "The katak run stopped and needs attention.",
  },
  neutral: {
    title: "katak run finished",
    summary: "The katak run finished without a pass or fail outcome.",
  },
  skipped: {
    title: "katak run skipped",
    summary: "This run was superseded by another katak run.",
  },
};

function terminalOutput(params: {
  conclusion: RunStatusCheckConclusion;
  owner: string;
  repo: string;
  detailsUrl: string | undefined;
  reviewUrl: string | undefined;
  note: string | undefined;
}): { title: string; summary: string } {
  const base = TERMINAL_OUTPUT[params.conclusion];
  // `details_url` can only carry one destination, so the rest go here — the summary is
  // rendered markdown in the check's detail panel. (Check-run `actions` are NOT links:
  // they are buttons that fire `check_run.requested_action`, so they cannot navigate.)
  const review = params.reviewUrl
    ? `\n\n[View the review katak posted →](${params.reviewUrl})`
    : "";
  if (params.conclusion === "success") {
    const note = params.note ? `\n\n${params.note}` : "";
    return { title: base.title, summary: base.summary + review + note };
  }
  return {
    title: base.title,
    summary:
      base.summary +
      logsLine(params.detailsUrl) +
      review +
      disableCheckLine(params.owner, params.repo),
  };
}

/**
 * Post the `in_progress` check-run on `headSha` and return its id for the finalizers.
 *
 * Best-effort: a transient 5xx, a repo that revoked `checks: write`, or a PR whose head
 * has already been deleted must never stop a run from dispatching. Returns undefined on
 * failure, which every caller treats as "no check to finalize".
 */
export async function createRunStatusCheck(params: {
  octokit: RunStatusCheckOctokit;
  owner: string;
  repo: string;
  headSha: string;
  detailsUrl: string | undefined;
}): Promise<number | undefined> {
  const existing = await params.octokit.rest.checks
    .listForRef({
      owner: params.owner,
      repo: params.repo,
      ref: params.headSha,
      check_name: RUN_STATUS_CHECK_NAME,
      status: "in_progress",
    })
    .catch(() => undefined);
  const reusable = existing?.data.check_runs.find(
    (run) => run.app?.slug !== GITHUB_ACTIONS_APP_SLUG
  );
  if (reusable) return reusable.id;

  const createParams: CreateCheckRunParams = {
    owner: params.owner,
    repo: params.repo,
    name: RUN_STATUS_CHECK_NAME,
    head_sha: params.headSha,
    status: "in_progress",
    output: IN_PROGRESS_OUTPUT,
  };
  if (params.detailsUrl) createParams.details_url = params.detailsUrl;
  const created = await params.octokit.rest.checks.create(createParams);
  return created.data.id;
}

export async function finalizeRunStatusCheck(params: {
  octokit: RunStatusCheckOctokit;
  owner: string;
  repo: string;
  checkRunId: number;
  conclusion: RunStatusCheckConclusion;
  detailsUrl: string | undefined;
  reviewUrl?: string | undefined;
  /** the run's own final report, shown on success when nothing else carries it. */
  note?: string | undefined;
}): Promise<string> {
  const updateParams: UpdateCheckRunParams = {
    owner: params.owner,
    repo: params.repo,
    check_run_id: params.checkRunId,
    status: "completed",
    conclusion: params.conclusion,
    output: terminalOutput({
      conclusion: params.conclusion,
      owner: params.owner,
      repo: params.repo,
      detailsUrl: params.detailsUrl,
      reviewUrl: params.reviewUrl,
      note: params.note,
    }),
  };
  if (params.detailsUrl) updateParams.details_url = params.detailsUrl;
  const updated = await params.octokit.rest.checks.update(updateParams);
  return updated.data.head_sha;
}

export async function createTerminalRunStatusCheck(params: {
  octokit: RunStatusCheckOctokit;
  owner: string;
  repo: string;
  headSha: string;
  conclusion: RunStatusCheckConclusion;
  detailsUrl: string | undefined;
  reviewUrl?: string | undefined;
  note?: string | undefined;
}): Promise<void> {
  const createParams: CreateCheckRunParams = {
    owner: params.owner,
    repo: params.repo,
    name: RUN_STATUS_CHECK_NAME,
    head_sha: params.headSha,
    status: "completed",
    conclusion: params.conclusion,
    output: terminalOutput({
      conclusion: params.conclusion,
      owner: params.owner,
      repo: params.repo,
      detailsUrl: params.detailsUrl,
      reviewUrl: params.reviewUrl,
      note: params.note,
    }),
  };
  if (params.detailsUrl) createParams.details_url = params.detailsUrl;
  await params.octokit.rest.checks.create(createParams);
}

export async function runStatusCheckNeedsFinalizing(params: {
  octokit: RunStatusCheckOctokit;
  owner: string;
  repo: string;
  checkRunId: number;
}): Promise<boolean> {
  try {
    const existing = await params.octokit.rest.checks.get({
      owner: params.owner,
      repo: params.repo,
      check_run_id: params.checkRunId,
    });
    return existing.data.status !== "completed";
  } catch {
    return false;
  }
}
