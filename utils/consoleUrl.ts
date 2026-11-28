/**
 * SELFHOST (katak): links into the katak console.
 *
 * upstream links into `${getApiUrl()}/console/<owner>/...`, pullfrog's hosted
 * console. katak's dispatcher (`api.katak.review`) does not serve those paths;
 * the console is the Next.js app on katak.review, whose routes are
 * `/repos/<owner>/<repo>` (per-repo model, instructions, scripts),
 * `/orgs/<owner>/providers` (provider keys), `/orgs/<owner>` and `/dashboard`.
 * `KATAK_CONSOLE_URL` overrides the base (staging, local dev).
 *
 * Free of imports, like `failureBody.ts` and `buildPullfrogFooter.ts`, which
 * reach client bundles through `action/internal` and must not pull in node
 * builtins (`apiUrl.ts` reaches `@actions/core` through `cli.ts`).
 */

function base(): string {
  const raw = process.env.KATAK_CONSOLE_URL || "https://katak.review";
  return raw.replace(/\/+$/, "");
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

/** the repo's console page: its model, instructions and scripts. */
export function repoConsoleUrl(repo: { owner: string; name: string }): string {
  return `${base()}/repos/${segment(repo.owner)}/${segment(repo.name)}`;
}

/** the org's provider keys page (upstream: the console's billing card). */
export function orgProvidersUrl(owner: string): string {
  return `${base()}/orgs/${segment(owner)}/providers`;
}

/** where a run's user adds a provider key: their org's page, or the console home when the account is unknown. */
export function providerKeysUrl(owner: string | undefined): string {
  return owner ? orgProvidersUrl(owner) : consoleHomeUrl();
}

/** the org's console page: providers, subscriptions, analytics. */
export function orgConsoleUrl(owner: string): string {
  return `${base()}/orgs/${segment(owner)}`;
}

/** the console home. */
export function consoleHomeUrl(): string {
  return `${base()}/dashboard`;
}

/** the `/connect` page: installs the GitHub App and writes the workflow. */
export function connectPageUrl(): string {
  return `${base()}/connect`;
}
