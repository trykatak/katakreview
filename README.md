# katakreview

The GitHub Action behind [katak](https://katak.review), a code review bot that runs in your own GitHub Actions.

`katakreview` is a fork of the MIT-licensed [pullfrog/pullfrog](https://github.com/pullfrog/pullfrog). It keeps upstream's agent runtime and adds katak's self-host patches: the action talks to `https://api.katak.review` and reads its settings under `KATAK_*`.

[Console](https://katak.review/dashboard)

## What katak does

A pull request event reaches katak's API, and the API starts this action from a workflow in your repository. The action wraps the vendor's real agent, Claude Code, Codex or OpenCode. The agent reads the repo-level config you already keep for it: `CLAUDE.md` or `AGENTS.md`, skills, custom commands, and repo-level MCP servers.

Out of the box, with the default repository settings, katak:

- **Reviews pull requests.** A pull request that opens, becomes ready for review, or gets a review requested receives a review.
- **Re-reviews new commits.** Every push gets a review of the changes since the previous review.
- **Runs any task on mention.** An owner, member or collaborator mentions `@katak-review` in an issue or pull request comment and states the task. A mention without a task on a pull request asks for a review.

Review of fork pull requests is off by default. Settings saved on the repository's console page take precedence. Without them katak reads a `.katak.yml` file in the repository, and falls back to the defaults.

## Get started

1. Sign in to the [console](https://katak.review/dashboard) and install the katak GitHub App on your GitHub organization.
2. Store a default credential for the organization in the Vault. Use Subscriptions for a Claude, Codex or Grok login, or Providers for a provider key.
3. Open the repository's page in the console and choose **Enable bot**. katak adds `katak.yml` to the repository. On a protected default branch it opens a pull request for the file, and the bot starts when that pull request merges.

The repository's page also has a copy-paste template for each kind of runner: GitHub's cloud runners with credentials from katak, or your own runners with repository secrets.

## Where a run gets its credentials

`katak.yml` gives the job `id-token: write`. With the run's OIDC token the workflow calls `GET /api/run/credentials`, which returns the organization's default credential: a subscription with its model, or the default OpenAI-compatible provider as the model `openai-compatible/byok`. The workflow exports the response as environment variables. A repository can pass a provider key of its own in the `env:` block instead.

## What a run gets

- **MCP tools for GitHub.** A purpose-built MCP server covers git and GitHub operations: creating pull requests, leaving reviews and comments, reading CI logs, and managing issues. Each operation goes through the action's permission layer.
- **A sandboxed shell.** Shell commands run in an isolated subprocess. With `shell: restricted`, secrets are filtered out of its environment.
- **Short-lived credentials.** Each GitHub operation uses an installation token. The post step revokes it when the run ends. Keys are masked in logs, and only the necessary environment variables reach the agent.
- **A headless browser.** The action installs a browser that the agent can drive for end-to-end tests and screenshots.

## Use the action in your own workflow

Any workflow in a repository with the katak App installed can call the action as a step. Give the job `permissions: id-token: write` and `contents: read`, and pass a credential the way your `katak.yml` does.

| Input | Effect |
| --- | --- |
| `prompt` | The task for the agent. katak's own runs send a JSON payload in it. |
| `prompt_file` | Path to a file with the prompt, relative to `GITHUB_WORKSPACE`. Set exactly one of `prompt` and `prompt_file`. |
| `model` | The model for this run, for example `openai-compatible/byok` or `anthropic/claude-opus`. It overrides the repository setting. |
| `effort` | Reasoning effort: `low`, `medium`, `high`, `xhigh`, `max`, or a position on `[0,1]`. |
| `timeout` | The maximum run duration, for example `45m`. The default is `1h`. |
| `push` | Git push permission: `disabled`, `restricted` for feature branches only, or `enabled`. The default is `enabled`. |
| `shell` | Shell permission: `disabled`, `restricted`, or `enabled`. It can only make the repository's console setting stricter. |
| `output_schema` | A JSON Schema (draft-07). With it, the `result` output is required and validated. |
| `debug` | `enabled` raises this run's logging. |
| `cwd` | The working directory of the agent. The default is `GITHUB_WORKSPACE`. |
| `progress_comments` | `disabled` stops the live task-list updates of the progress comment. |
| `status_checks` | Deprecated. |
| `token` | A GitHub-provided token with job-scoped permissions. Leave it unset unless you know what you are doing. |

The `result` output holds the agent's answer when the prompt asks for one. It is always set when `output_schema` is set.

## Environment variables

`katakreview` is a fork of `pullfrog` (MIT) with the `PULLFROG_*` names renamed to `KATAK_*`. Set the `KATAK_*` spelling in your workflow's `env:` block; the `PULLFROG_*` spelling keeps working for workflows written before the rename, and the `KATAK_*` spelling works for every name upstream still reads under `PULLFROG_*` (`utils/legacyEnv.ts` mirrors both ways at start-up; the `KATAK_*` value wins when both are set).

`uses: trykatak/katakreview@<ref>` needs no variable to start, whatever tag, branch or SHA you pin. Every ref runs the CLI bundled with the action, because `katakreview` is not published to npm. The first action step in a job installs the action's dependencies with `corepack pnpm install --frozen-lockfile --ignore-scripts`. Later steps that use the same ref reuse that install. On `ubuntu-latest` the install takes about 10 seconds.

| Variable | Effect |
| --- | --- |
| `API_URL` | katak API base. Defaults to `https://api.katak.review`; `https://` is enforced except for `localhost`. |
| `KATAK_MODEL` | Override the model for this run (for example `openai-compatible/byok`, `anthropic/claude-opus-4-6`). |
| `KATAK_AGENT` | Force a harness: `claude`, `codex` or `opencode`. |
| `KATAK_OPENCODE_VERSION` | `1` pins OpenCode V1 when the checkout carries code only V1 can run; `2` (the default) is the `@opencode/cli` generation. |
| `KATAK_CODENAV` | `1` / `0` forces the codenav rollout on or off. |
| `KATAK_E2E_LENS_BUDGET_MS`, `KATAK_E2E_ACTIVITY_TIMEOUT_MS`, `KATAK_E2E_FIRST_EVENT_TIMEOUT_MS` | Watchdog budgets (subagent lens, activity, first event) for long-running runs. |
| `KATAK_DISABLE_SECURITY_INSTRUCTIONS`, `KATAK_DISABLE_LEARNINGS_REFLECTION`, `KATAK_DISABLE_CHANGE_IMPACT` | Set to `1` to turn the named nudge off (testing and evaluation). |
| `KATAK_FORCE_LOCAL_CLI` | `1` always runs the bundled CLI. Set it for a checkout used as `uses: ./`, as `.github/workflows/katak.yml` does. Leave it unset with `uses: trykatak/katakreview@<ref>`. |
| `KATAK_CONSOLE_URL` | Console base for links in run comments and errors. Defaults to `https://katak.review`. |

Internal names (`KATAK_TEMP_DIR`, `KATAK_USAGE_SUMMARY_PATH`, `KATAK_MCP_PORT`, `KATAK_GATE_URL`, `KATAK_STATE_DIR`, `KATAK_BIN_NAME`) are set by the action or the CLI and are listed for completeness only.
