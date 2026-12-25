# Setup

This page covers what the project needs, how to run it locally, and the repository settings.

## Tools and accounts

- A GitHub account with access to this repository
- A Cloudflare account. The free plan is enough to start.
- Node.js 22.19 or later in the 22 series, 24.11 or later in the 24 series, or 26 and up

The project uses Cloudflare's [`cf` command-line tool](https://developers.cloudflare.com/cf/), which `npm install` adds to the project. Cloudflare recommends it for new projects. The Worker is configured in `cloudflare.config.ts`.

## Repository settings

| Setting | Where | Value |
| --- | --- | --- |
| Secret scanning and push protection | Settings, Advanced Security | On |
| Rule for `main` | Settings, Rules | Require a pull request and passing checks |
| Workflow permissions | Settings, Actions, General | Read-only by default |
| Workflows from outside contributors | Settings, Actions, General | Require approval |

## Local development

```sh
npm install
npm run db:migrate
npm run db:sample
npm run dev
```

Open the address that `npm run dev` prints. No Cloudflare account is needed to run the site locally.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the site locally and reloads it when a file changes |
| `npm run db:migrate` | Creates the local database, or applies new changes to it |
| `npm run db:sample` | Replaces everything in the local database with 10,000 made-up communities |
| `npm run typecheck` | Checks types |
| `npm run lint` | Checks types and code quality |
| `npm test` | Runs the tests inside Cloudflare's local runtime |
| `npm run format` | Formats the files |
| `npm run check` | Checks formatting, types and code quality, then runs the tests |
| `npm run build` | Builds the site without deploying it |

Open pull requests as drafts, and keep them in draft until they are ready to merge. Run `npm run check` before marking one ready. GitHub Actions then runs it again, along with the build, and uses no keys or live data. It skips drafts.

Development uses a local D1 database, never the live one. Database changes are numbered SQL files in `migrations/`, applied locally first. Once a file is merged, add a new one instead of editing it. Fill the local database with made-up communities only.

Keep local keys in `.dev.vars` or `.env`. Git ignores both, along with the local database.

## Deployment

GitHub Actions deploys the `main` branch. It needs a Cloudflare API token that is limited to this project, stored as a GitHub Actions secret that only the deploy job can read. Keys used by the running site go in Cloudflare's secret storage instead.

## Before you commit

- No real community data, source lists, search phrases or database exports
- No scoring weights, thresholds, spam rules or traffic limits
- No keys or passwords
- No private details in issue text, pull requests, logs or screenshots

If a key is ever committed, revoke it first. Removing it from the history is not enough.
