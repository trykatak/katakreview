# Credential pool displacement upstream report

## a. Issue as filed

The exact issue body is between the markers below.

<!-- BEGIN ISSUE BODY -->
### Summary

Credential pool displaces endpoint config for BYOK-endpoint providers (openai-compatible, bedrock, vertex, azure): `activate()` deletes every `envVars` name, not only the key.

### Steps to reproduce

1. Use `pullfrog/pullfrog` at [`084ecef`](https://github.com/pullfrog/pullfrog/commit/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c), version 0.1.154.
2. Configure an `openai-compatible` model. Set `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_MODEL`, and `OPENAI_COMPATIBLE_API_KEY` in the workflow `env:`. Include a `credentialAccess.candidates` entry named `OPENAI_COMPATIBLE_API_KEY` in the run context. This condition applies when a stored candidate carries the key's name, as ours does.
3. Run the action and inspect the endpoint settings after credential selection.

The regression test makes the reproduction deterministic. Add [`utils/credentialPool.test.ts`](https://github.com/trykatak/katakreview/blob/patch/credential-pool-displacement/utils/credentialPool.test.ts) at the base commit, then run:

```sh
pnpm vitest run utils/credentialPool.test.ts
```

Cases A, B, and F fail at the base commit. All seven cases pass with the proposed change.

### Expected behavior

The stored key may replace the workflow key. `OPENAI_COMPATIBLE_BASE_URL` and `OPENAI_COMPATIBLE_MODEL` must remain set. The run must proceed past model setup.

### Actual behavior

We observed this in our fork, which was last synced at v0.1.150, and reproduced it at `084ecef` with the test above.

Model validation reports:

```text
OpenAI-compatible endpoint is missing required settings: OPENAI_COMPATIBLE_BASE_URL, OPENAI_COMPATIBLE_MODEL
```

The error occurs right after `» acquired shell token` and before `» setting up git configuration`. A workflow-key candidate produces no `» selected …` line on this path.

The same deletion affects bedrock (`AWS_REGION`, `BEDROCK_MODEL_ID`), vertex (`GOOGLE_CLOUD_PROJECT`, `VERTEX_LOCATION`, `VERTEX_MODEL_ID`), and azure (`AZURE_RESOURCE_NAME`, `AZURE_DEPLOYMENT`) whenever their key is a pool candidate.

### Trigger type

CI failure. The action step fails.

### Environment / context

- Action versions: 0.1.153 at [`00ef398`](https://github.com/pullfrog/pullfrog/commit/00ef3986c7a9f5e09f94345df46d2e7856cfff68) and 0.1.154 at [`084ecef`](https://github.com/pullfrog/pullfrog/commit/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c).
- Published release: the `v0` tag (`v0.1.152`, [`3207e8e`](https://github.com/pullfrog/pullfrog/commit/3207e8e5d5908a538e44a1ccf36ef9e14002e400)) carries the same code: [`models.ts:1266`](https://github.com/pullfrog/pullfrog/blob/3207e8e5d5908a538e44a1ccf36ef9e14002e400/models.ts#L1266), [`utils/credentialPool.ts:171`](https://github.com/pullfrog/pullfrog/blob/3207e8e5d5908a538e44a1ccf36ef9e14002e400/utils/credentialPool.ts#L171) and [`:276`](https://github.com/pullfrog/pullfrog/blob/3207e8e5d5908a538e44a1ccf36ef9e14002e400/utils/credentialPool.ts#L276).
- Runner: `node24`.
- Provider: `openai-compatible/byok` for the observed run and deterministic test.
- GitHub Action run link: omitted because the observed run is in a private repository. The log lines below are verbatim.

### Logs / screenshots

```text
» acquired shell token
OpenAI-compatible endpoint is missing required settings: OPENAI_COMPATIBLE_BASE_URL, OPENAI_COMPATIBLE_MODEL
```

### Additional context

#### Root cause

[`selectConfiguredCredential`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/utils/credentialPool.ts#L174) builds its candidate and displacement list from `getModelEnvVars(model)`. For four providers, that list mixes endpoint configuration with credentials:

- bedrock: [`envVars`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/models.ts#L1205)
- vertex: [`envVars`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/models.ts#L1219-L1224)
- azure: [`envVars`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/models.ts#L1240)
- openai-compatible: [`envVars`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/models.ts#L1266)

The registry describes this list differently at [`models.ts:1262-1265`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/models.ts#L1262-L1265): "this list is the auth heuristic (`hasPullfrogStoredAuthForModel`, `validateAgentApiKey`), and a stored context number is config, not proof of a key."

After selection, [`activate()`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/utils/credentialPool.ts#L279-L283) deletes every name in that list. It then restores only the selected key at [`credentialPool.ts:286`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/utils/credentialPool.ts#L286).

The fix also removes another failure mode. Within this codebase, a stored candidate named like a config var is not refused by name. [`probeInference`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/utils/subscriptionProbe.ts#L170-L178) routes names other than `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, and `XAI_API_KEY` through `verifyCredential`. Once selected, such a candidate is written to `process.env` as that var by [`activate()`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/utils/credentialPool.ts#L286). The run-context server controls candidate authorization, which this repository cannot show.

#### Proposed fix

Add an explicit `credentials` list to `ProviderConfig`. Each list is a subset of that provider's `envVars`. An absent list retains the current `envVars` fallback. Add `getModelCredentialVars()` and use it for both candidate eligibility and `activate()` displacement.

The proposed branch is [`trykatak/katakreview@patch/credential-pool-displacement`](https://github.com/trykatak/katakreview/tree/patch/credential-pool-displacement). The [comparison with upstream `main`](https://github.com/pullfrog/pullfrog/compare/main...trykatak:patch/credential-pool-displacement) contains only `models.ts`, `utils/credentialPool.ts`, and `utils/credentialPool.test.ts`.

#### Served registry note

[`installServedRegistry`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/utils/runContextData.ts#L62-L77) passes a served registry to [`installProviders`](https://github.com/pullfrog/pullfrog/blob/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c/models.ts#L2345-L2357), which replaces the bundled registry wholesale. If a served `ProviderConfig` lacks `credentials`, the fallback to `envVars` is safe but the bundled fix is ineffective on that run.

The maintainers can either serialize `credentials` into `modelRegistry.providers`, or read `credentials` from `bundledProviders` while retaining `envVars` from the served copy. The second option weakens the subset invariant to the bundled list. We cannot determine from this repository how the private monorepo serializes its registry.

We observed the failure in [`trykatak/katakreview`](https://github.com/trykatak/katakreview), our fork last synced at v0.1.150, and reproduced it at `084ecef` with the included test. We are happy to adjust the patch.
<!-- END ISSUE BODY -->

## b. Record

Status: filed https://github.com/pullfrog/pullfrog/issues/140 2026-12-01

- Base SHA: [`084ecefe7a6d69e3e5cb979c1279ff0c9b04685c`](https://github.com/pullfrog/pullfrog/commit/084ecefe7a6d69e3e5cb979c1279ff0c9b04685c), upstream version 0.1.154.
- Fix branch: [`patch/credential-pool-displacement`](https://github.com/trykatak/katakreview/tree/patch/credential-pool-displacement) on `trykatak/katakreview`.
- Compare: [upstream `main` to the fix branch](https://github.com/pullfrog/pullfrog/compare/main...trykatak:patch/credential-pool-displacement).
- Status transitions: replace the `Status:` line with `Status: filed <URL> <date>` after filing. Use `Status: ported <ref>` after an upstream sync carries an equivalent fix. Use `Status: withdrawn <date>` if the report is withdrawn.
- Drop rule: when an upstream sync brings an equivalent fix, drop katakreview's `ProviderConfig.credentials` copy and `getModelCredentialVars()` copy, including both marker comments. Keep upstream's implementation and adapt the regression test to the synced interfaces.
- Filing channel: public bug issue on `pullfrog/pullfrog`, approved as decision D1. Naming `trykatak/katakreview` and pushing the branch are approved as decision D2. The factual, fork-observed tone is approved as decision D3.

Reviewer-guide row text for the next sync PR:

| Area | Review instruction |
| --- | --- |
| Credential pool displacement | If synced `models.ts` already has equivalent `credentials` and `getModelCredentialVars()` definitions, drop katakreview's copies and both marker comments. Keep upstream's implementation. When the sync includes [`fedb219`](https://github.com/pullfrog/pullfrog/commit/fedb219), update katakreview's `utils/credentialPool.test.ts` calls to `selectConfiguredCredential({ ctx, model, toolState })`. Create `toolState` with `initToolState({ progressComment: undefined, owner, name, dir })`. See `docs/upstream/credential-pool-displacement.md`. |
