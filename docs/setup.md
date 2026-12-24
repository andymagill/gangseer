# Setup

There is no code to run yet. This page lists what the project needs and what has to be decided. Exact commands will be added with the first code.

## Tools and accounts

- A GitHub account with access to this repository
- A Cloudflare account. The free plan is enough to start.
- Node.js 22.19 or later, the minimum for the current version of Cloudflare's Wrangler tool

Cloudflare now recommends its newer [`cf` command-line tool](https://developers.cloudflare.com/cf/) for new projects. Wrangler is still supported. The project will pick one when the code is started, and this page will then use that tool only.

## Repository settings

| Setting | Where | Value |
| --- | --- | --- |
| Secret scanning and push protection | Settings, Advanced Security | On |
| Rule for `main` | Settings, Rules | Require a pull request and passing checks |
| Workflow permissions | Settings, Actions, General | Read-only by default |
| Workflows from outside contributors | Settings, Actions, General | Require approval |

## Local development

Development uses a local D1 database, never the live one. Database changes are numbered SQL files in `migrations/`, applied locally first. Fill the local database with made-up communities only.

Keep local keys in `.dev.vars` or `.env`. Both must be ignored by git before either is created.

## Deployment

GitHub Actions deploys the `main` branch. It needs a Cloudflare API token that is limited to this project, stored as a GitHub Actions secret that only the deploy job can read. Keys used by the running site go in Cloudflare's secret storage instead.

## Before you commit

- No real community data, source lists, search phrases or database exports
- No scoring weights, thresholds, spam rules or traffic limits
- No keys or passwords
- No private details in issue text, pull requests, logs or screenshots

If a key is ever committed, revoke it first. Removing it from the history is not enough.
