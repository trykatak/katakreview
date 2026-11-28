/**
 * Env-name shim for the pullfrog → katak rename. Runs at module load; import
 * this BEFORE any module that reads env vars (keep it the first import in
 * entry.ts / entryPost.ts / cli.ts). Stdlib-only, no imports: entryPost.ts
 * must stay importable from a bare action checkout.
 *
 * Two directions:
 *
 * 1. `PULLFROG_X` → `KATAK_X` when unset. Workflows written before the rename
 *    still set `PULLFROG_*` (e.g. PULLFROG_MODEL, PULLFROG_FORCE_LOCAL_CLI);
 *    the new spelling always wins when both are set.
 * 2. `KATAK_X` → `PULLFROG_X` when unset (SELFHOST). Upstream code that
 *    arrived after the rename reads some operator-facing names only under
 *    `PULLFROG_*` — today `PULLFROG_OPENCODE_VERSION`, `PULLFROG_CODENAV`,
 *    `PULLFROG_E2E_LENS_BUDGET_MS` — and the weekly upstream sync would
 *    otherwise have to rename each new one before katak users can set it.
 *    Mirroring the other way lets `KATAK_*` be the only spelling operators
 *    need to know (see the table in README.md); rename new reads as they
 *    touch katak-patched files anyway.
 *
 * Neither direction helps a name the action assigns at runtime
 * (`KATAK_TEMP_DIR` in utils/setup.ts, `KATAK_USAGE_SUMMARY_PATH` in main.ts):
 * those readers must use the katak spelling directly.
 */
for (const [key, value] of Object.entries(process.env)) {
  if (!key.startsWith("PULLFROG_") || value === undefined) continue;
  const renamed = `KATAK_${key.slice("PULLFROG_".length)}`;
  if (process.env[renamed] === undefined) process.env[renamed] = value;
}
for (const [key, value] of Object.entries(process.env)) {
  if (!key.startsWith("KATAK_") || value === undefined) continue;
  const legacy = `PULLFROG_${key.slice("KATAK_".length)}`;
  if (process.env[legacy] === undefined) process.env[legacy] = value;
}
