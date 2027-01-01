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

## Releasing

1. In one commit, set `version` in `package.json` and give the version a section in `CHANGELOG.md`, leaving an empty `## Unreleased` above it. Before 1.0.0, a minor version may break.
2. Push `main` and wait for CI. Then tag that commit `vX.Y.Z` and push the tag. Tags cannot be moved or deleted.
3. `release.yml` stages the package. Approve it on npmjs.com under Staged Packages. The GitHub release follows by itself.

The run waits an hour for the approval. After that, approve it and re-run the failed jobs, never all jobs: npm refuses a version that it already has.

If a release is bad, reject it on npm, cancel the run, and fix it in the next patch version.

If staging fails to sign in to npm, download the run's `package` artifact, run `npm stage publish` on that file yourself and approve it. Then create the GitHub release by hand, with the version's changelog section as its notes.

npm knows the workflow by its file name, `release.yml`, and checks `repository.url` in `package.json`.

## Setup still to do

With the first release:

- Remove `"private": true` from `package.json`.
- Protect the version tags.
- Set npm up, in this order. It accepts a trusted publisher only for a package that exists, and it expires if it is not used within two days.
  1. Turn on two-factor authentication.
  2. On the release commit, run `npm login`, `pnpm build` and `npm stage publish --access public`. This creates the package, with an empty placeholder version.
  3. Reject that staged version, so that the real one comes from CI.
  4. In the package's settings, add a trusted publisher: GitHub Actions, `xiphux`, `pwa-kit`, `release.yml`, allowed to stage only. Under publishing access, disallow tokens.
  5. Push the tag and approve the version within two days. Look at [npm/cli#9969](https://github.com/npm/cli/issues/9969) first: signing in fails for some new repositories whose OIDC subject contains ID numbers, and this one's does. The way around it is under Releasing.

After it:

- A test of the released worker with the new page, and the reverse.
- The ten checks in `tests/device/README.md`, before 1.0.0.
