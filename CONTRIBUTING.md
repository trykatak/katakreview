# Contributing to katak

Thanks for your interest in contributing!

This repository (`trykatak/katakreview`) is a fork of `pullfrog/pullfrog` that carries katak's self-host patches. The maintainers merge upstream changes periodically. Pull requests from outside trykatak are not accepted at this time.

## Reporting a bug or requesting a feature

Use the [issue templates on this repository](https://github.com/trykatak/katakreview/issues/new/choose). For a bug, link the failing workflow run if you can. Describe a proposed fix in the issue or link the branch on your fork. A maintainer can apply the change directly.

## Running the action locally

You need Node.js (see `.node-version` for the exact version). The canonical toolchain is [`nub`](https://nubjs.com) (`nub install`, `nub run <script>`); [`pnpm`](https://pnpm.io/) also works against the same `pnpm-lock.yaml`.

```bash
git clone https://github.com/trykatak/katakreview.git
cd katakreview
nub install         # or: pnpm install
nub run typecheck   # or: pnpm typecheck
nub run test        # or: pnpm test
```

The full test suite needs credentials (GitHub App secrets) and some tests are LLM-driven, so a green local run isn't guaranteed without them.

## Questions and security reports

Use the issue templates for questions. See [SECURITY.md](SECURITY.md) for security reports.
