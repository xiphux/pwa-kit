# pwa-kit

A public library, `@xiphux/pwa-kit`, for the parts of an installed web app that are hard to get right: web push and app updates. Its users are web apps, whose users lose notifications or stay on an old version, without an error anywhere, when it fails.

The documentation is for people who have never seen the project. Change it in the commit that changes the behavior:

- `docs/guide/`: how to use it, task by task.
- `docs/reference/`: every export, option, default and result. `tests/unit/docs.spec.ts` fails for an export that is missing, and for a broken link.
- `docs/design.md`: why it works this way, and the contract between page and worker. No API listings and no project history.

## Rules

- **This repository is public.** Never mention a private project, or what one does, in code, comments, docs, tests or commits. Glyphstream is public and may be named.
- **Push and updates only.** No UI, storage, routes, wording or general helpers. What only one app needs stays in that app.
- **No runtime dependencies**, and no framework.
- **Page and worker versions mix in every update.** The messages between them and the tap record are a contract. See "Message and subscription formats" in the design.
- **Never publish by hand.** Releases come from a tag.

## Commands

Run one at a time:

- `pnpm lint` checks, and `pnpm format` writes.
- `pnpm type-check`
- `pnpm test:unit`, with a coverage floor in `vitest.config.ts`
- `pnpm knip`
- `pnpm build`, and then:
  - `pnpm test:e2e`: updates in Chromium and WebKit, push in Chromium. WebKit needs system libraries that not every machine has. Playwright's container image has them.
  - `pnpm check:package`: what npm would get, and the size of each entry
  - `pnpm device`: a page for the checks that need a real iPhone

## Layout

- `src/push/{browser,worker,server}` and `src/update/{browser,worker}`: one directory for each entry point, each with its `index.ts`.
- `src/shared/`: what several of them use. It may use only globals that they all have.
- `tsconfig.{browser,worker,server}.json` give each environment its own globals only. That is what stops a page from importing server code, so never widen one.
- `tests/unit/` mirrors `src/`. `biome-config.spec.ts` plants mistakes to prove that the nursery lint rules still work.
- `tests/e2e/` runs against `dist/`, so build first.

## Changelog

`CHANGELOG.md` is edited in the commit that makes the change, under `## Unreleased`. A line is for what an app that uses the library would notice. Refactors, tests, tooling and fixes to something never released get none.

The pre-commit hook needs [gitleaks](https://github.com/gitleaks/gitleaks#installing) and refuses to commit without it.

## Setup still to do

With the first release:

- Remove `"private": true` from `package.json`.
- `release.yml`, `release-due`, protected tags, and npm trusted publishing.
- A test of the released worker with the new page, and the reverse.
- The ten checks in `tests/device/README.md`, before 1.0.0.
