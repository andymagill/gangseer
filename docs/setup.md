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
| Private vulnerability reporting | Settings, Advanced Security | On. [SECURITY.md](../SECURITY.md) sends people there. |
| Rule for `main` | Settings, Rules | None for now, by the owner's choice. Nothing enforces a pull request or passing checks. |
| Workflow permissions | Settings, Actions, General | Read-only by default |
| Workflows from outside contributors | Settings, Actions, General | Require approval for first-time contributors |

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
| `npm run db:migrate:live` | Applies new changes to the live database. See [Database changes](#database-changes) |
| `npm run db:sample` | Replaces everything in the local database with 10,000 made-up communities |
| `npm run typecheck` | Checks types |
| `npm run lint` | Checks types and code quality |
| `npm test` | Runs the tests: most inside Cloudflare's local runtime, and those for the data file check in Node |
| `npm run check:data` | Checks that git tracks no data files. See [Before you commit](#before-you-commit) |
| `npm run format` | Formats the files |
| `npm run check` | Checks for data files, formatting, types and code quality, then runs the tests |
| `npm run build` | Builds the site without deploying it |

Open pull requests as drafts, and keep them in draft until they are ready to merge. Run `npm run check` before marking one ready. GitHub Actions then runs it again, along with the build, and uses no keys or live data. It skips drafts.

Development uses a local D1 database, never the live one. Database changes are numbered SQL files in `migrations/`, applied locally first. Once a file is merged, add a new one instead of editing it. Fill the local database with made-up communities only.

Keep local keys in `.dev.vars` or `.env`. Git ignores both, along with the local database.

## Deployment

Cloudflare is connected to this repository through [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/). Every merge to `main` builds and deploys the site to <https://gangseer.andymagill.workers.dev>. Cloudflare holds the key it deploys with, so GitHub stores none. Don't add a deploy job to GitHub Actions, because the two would deploy over each other.

The settings are in the Cloudflare dashboard, under Workers & Pages, `gangseer`, Settings, Build. Keep **Enable Preview Builds** off: it builds every branch, drafts included, and the previews would use the live database. Keys used by the running site go in Cloudflare's secret storage.

### Database changes

Deploying doesn't change the live database. When a pull request adds a file to `migrations/`, apply it just before merging, from that branch:

```sh
npx cf auth login
npm run db:migrate:live
```

`community_search` is the full-text index. Triggers keep it in step with every change to a name, summary, game or tag, also when you make the change in the console. They belong to the tables they watch, so a migration that drops and rebuilds one of those tables has to create its triggers again. To fill the index again from scratch:

```sql
DELETE FROM community_search;
INSERT INTO community_search (rowid, name, summary, games, tags) SELECT * FROM community_search_text;
```

Because of this index, a normal D1 export of the database fails. `wrangler d1 export` can still make a copy with `--compatibility sqlite3_cli_only`, but only the SQLite command-line tool can read that copy, not D1. For a copy that D1 can import, drop `community_search`, export, then create it again as in `migrations/0011_search.sql` and fill it. Until it is back, searches and changes to names, summaries, games and tags fail. [Cloudflare's guide](https://developers.cloudflare.com/d1/best-practices/import-export-data/) has the details. Time Travel isn't affected.

The site that is already running has to work with the changed tables, so add columns and tables first, and remove old ones in a later pull request.

### Private settings

Tunable numbers are rows in the `settings` table of the live database, never in this repository. Each value is a whole number. A missing or invalid crawler setting stops the crawler with an error that names the setting but not its value.

| Setting | What it sets |
| --- | --- |
| `crawler_enabled` | 1 switches the crawler on and 0 switches it off. Without this setting it is off. |
| `crawler_checks_per_day` | The most communities it checks in a day |
| `crawler_sites_at_once` | How many sites it contacts at the same time |
| `crawler_site_gap_seconds` | Time between two requests to one site, at least 10 |
| `crawler_timeout_seconds` | How long it waits for an answer |
| `crawler_max_page_kilobytes` | The largest page it reads |
| `crawler_lively_within_days`, `crawler_quiet_within_days` | How recent the latest post is for a lively community, and for a quiet one. Any other is dormant. |
| `crawler_lively_every_days`, `crawler_quiet_every_days`, `crawler_dormant_every_days` | Days between checks for each |
| `history_daily_for_days` | How long daily readings are kept before they are thinned to weekly ones |
| `second_hand_shown_for_days` | How long a second-hand group is shown after its latest mention. Without this setting, none are shown. The crawler doesn't need it. |
| `submissions_waiting` | How many suggestions can wait for review before the form takes no more. Without it, the form takes none. |
| `removals_per_day` | How many removal requests in 24 hours can hide a listing by themselves. Without it, every listing stays up until a person decides. |

To set one, open the database in the Cloudflare dashboard, under Storage & Databases, D1, and run this in its console:

```sql
INSERT INTO settings VALUES ('setting_name', 1) ON CONFLICT DO UPDATE SET value = excluded.value;
```

### The crawler

Cloudflare wakes the crawler every hour. While it is switched on, it plans the day's checks once and works through them. To stop it at any moment, set `crawler_enabled` to 0. It sends no new requests after that.

It only visits communities that have a row in the `checks` table, so adding that row is what approves a site for visits. The same table shows what went wrong when a check failed. Each row of `crawl_days` shows how one day went, including how many of the checks that were due were finished.

### Second-hand groups

A second-hand group is a row in `communities` with `evidence` set to `second-hand`, and a row in `mentions` for each community that mentions it. It is shown while a listed community has mentioned it recently enough.

Once a person has seen the group itself, change the row instead of adding a new one, so that its page keeps its address:

```sql
UPDATE communities SET evidence = 'measured', url = 'https://forum.example/', url_key = 'forum.example' WHERE id = 123;
```

`url_key` is the address as `addressKey` in `src/address.ts` writes it. If the change is refused because that key is taken, the group already has a listing, so set the second-hand row's `status` to `hidden`. Numbers appear after the crawler has checked it, which needs a row in `checks`.

### Suggestions and removal requests

Until the [review queue](https://github.com/andymagill/gangseer/issues/15) is built, look at them in the database's console:

```sql
SELECT id, url, name, datetime(found_at, 'unixepoch') FROM candidates WHERE decision = 'pending';
SELECT url_key, note, hid_listing, datetime(requested_at, 'unixepoch') FROM removals WHERE status = 'pending';
```

To accept a removal request:

```sql
UPDATE communities SET status = 'removed' WHERE url_key = 'forum.example';
UPDATE removals SET status = 'approved', decided_at = unixepoch(), note = NULL WHERE url_key = 'forum.example';
```

To reject one and show the listing again if the request had hidden it:

```sql
UPDATE communities SET status = 'listed' WHERE status = 'hidden'
	AND url_key = (SELECT url_key FROM removals WHERE url_key = 'forum.example' AND hid_listing = 1);
UPDATE removals SET status = 'rejected', decided_at = unixepoch(), note = NULL, hid_listing = 0 WHERE url_key = 'forum.example';
```

### Undo a bad deployment

1. In the Cloudflare dashboard, open Workers & Pages, `gangseer`, Deployments.
2. Open the menu beside the last good version and choose **Rollback**.
3. Revert the pull request on GitHub. Otherwise the next merge deploys the same problem again.

A rollback changes the code but not the database. If a database change caused the problem, fix it with a new migration file. To recover lost data, use [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), which restores the whole database to an earlier moment and discards everything written since.

## Before you commit

- No real community data, source lists, search phrases or database exports
- No scoring weights, thresholds, spam rules or traffic limits
- No keys or passwords
- No private details in issue text, pull requests, logs or screenshots

`npm run check` looks at every file that is committed or staged and fails on:

- Databases, archives, exports and common data formats, such as CSV, JSON, SQL, XML and YAML, even under another name
- Migrations that add rows, or that fill in `settings`
- Tests or sample data with a web address on a real domain. Use names that end in `.example`.

Test data goes in `test/`, as text. When a new file has to be in one of these formats, add its path to the short list at the top of `scripts/data-files.mjs`, in the same pull request. The check can't recognize everything, such as a real list typed into code, so look through your changes too.

If a key is ever committed, revoke it first. Removing it from the history is not enough.
