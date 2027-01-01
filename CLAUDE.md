# pwa-kit

A public library, `@xiphux/pwa-kit`, for the parts of an installed web app that are hard to get right: web push and app updates. Its users are web apps, whose users lose notifications or stay on an old version, without an error anywhere, when it fails.

`docs/design.md` is the specification. Change it in the commit that changes the behavior.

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
- `pnpm test:unit`
- `pnpm knip`

## Layout

- `src/`: the library, one directory for each entry point (not written yet).
- `tests/unit/` mirrors `src/`. `biome-config.spec.ts` plants mistakes to prove that the nursery lint rules still work.

The pre-commit hook needs [gitleaks](https://github.com/gitleaks/gitleaks#installing) and refuses to commit without it.

## Setup still to do

With the implementation:

- `tsconfig` files for page, worker and server; the build; `exports` and `files` in `package.json`.
- The lint rule against imports across environments, with a planted mistake in its test.
- A check of the packed package with publint and attw.
- `CHANGELOG.md`.

With the first push:

- CI with the shared actions, on Node 24 and 26.
- `.github/renovate.json5`.
- GitHub settings: merge commits only, branch protection, secret scanning, Dependabot alerts.
- A coverage floor.

With the first release:

- Remove `"private": true` from `package.json`.
- `release.yml`, `release-due`, protected tags, and npm trusted publishing.
