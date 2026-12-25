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
| `sorting_min_sections` | The fewest sections a page must show before [sorting](#sorting-finds) judges it. A game also has to be compared with this many sections that aren't general, such as news, before it can dominate. |
| `sorting_min_games` | The fewest unrelated games that the sections must name for a community to be multi-game by content, at least 2 |
| `sorting_dominant_percent` | The share of the sections, from 1 to 100, from which one game dominates |
| `sorting_min_purpose_sections` | How many sections have to fit a purpose that the title or description names. 0 trusts the title and description alone. |
| `status_checked_within_days` | How old the latest check can be for a status. Keep it above `crawler_dormant_every_days`, or dormant communities lose their status between checks. |
| `status_dormant_after_days`, `status_archived_after_days` | Days without a post after which a community is dormant, and archived. The second has to be higher. |
| `status_growing_percent` | How many percent more posts than in the four weeks before count as growing |
| `status_growing_posts` | The fewest posts in the latest four weeks that can count as growing |
| `status_steady_weeks` | In how many of the last eight weeks a steady community has new posts. With fewer, it is quiet. |
| `details_per_day` | How many front pages to open in a day to [fill in missing details](#missing-details), and how many summaries to write without a visit. Without it, or at 0, this is off. |
| `details_points_address`, `_type`, `_language`, `_region`, `_activity`, `_summary`, `_games`, `_links`, `_founded` | What each detail counts for in the completeness score. Every name starts with `details_points`. At 0, the detail doesn't count and isn't looked for. |
| `details_fresh_days` | How long a detail that was filled in stays up to date |
| `details_activity_days` | How old the latest reading can be for the activity to count as up to date |
| `details_retry_days` | How long to wait before looking again for a detail that wasn't found |
| `details_tries` | After how many tries in a row a detail is left alone for longer. After a refusal, that happens at once. |
| `details_rest_days` | How long it is then left alone |
| `details_language_words` | How many different common words of a language, from 1 to 14, a page must have before we believe the language that it claims |

The crawler doesn't need the settings that start with `status_` or `details_`. While `details_per_day` is set and another one of its settings is missing or invalid, no details are filled in, and the log names the setting.

While a `status_` setting is missing or invalid, every status shows as not yet known, and the log names the setting.

To set one, open the database in the Cloudflare dashboard, under Storage & Databases, D1, and run this in its console:

```sql
INSERT INTO settings VALUES ('setting_name', 1) ON CONFLICT DO UPDATE SET value = excluded.value;
```

### The crawler

Cloudflare wakes the crawler every hour. While it is switched on, it plans the day's checks once and works through them. To stop it at any moment, set `crawler_enabled` to 0. It sends no new requests after that.

It only visits communities that have a row in the `checks` table, so adding that row is what approves a site for visits. The same table shows what went wrong when a check failed. Each row of `crawl_days` shows how one day went, including how many of the checks that were due were finished.

### Missing details

While `details_per_day` is above 0, the crawler also fills in missing and outdated details, for the least complete listings first. It is off by default. To use it:

1. Set every setting that starts with `details_`.
2. Add the source for what it finds. Without it, or with `can_display` at 0, nothing is filled in:

```sql
INSERT INTO sources (name, can_display) VALUES ('Gangseer', 1);
```

- It only opens the front page of measured listings that are on the site and have a row in `checks`, and never after a removal request. It skips a site while its latest check failed.
- It takes the language, region, type, games, founding year, and links to the community's own chat and wiki, when the page states them clearly. The type and games also need the `sorting_` settings and names in the `games` table.
- It writes summaries from those details, for second-hand groups too. When a fact in such a summary changes, the database removes the summary at once, and it is written again later.
- `detail_status` shows when each detail was last looked for, and how many tries in a row didn't find it.
- It fills in what is empty, and changes only what it wrote itself. A detail with another source, or with a value and no source, is a person's.

When you correct a detail in the console, or decide that there is none, record that too, so that it is never overwritten. `detail` is `address`, `type`, `language`, `region`, `activity`, `summary`, `games`, `links` or `founded`:

```sql
INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day, corrected)
VALUES (123, 'region', unixepoch() / 86400, unixepoch() / 86400, 1)
ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day, tried_day = excluded.tried_day,
  failures = 0, corrected = 1;
```

### Second-hand groups

A second-hand group is a row in `communities` with `evidence` set to `second-hand`, and a row in `mentions` for each community that mentions it. It is shown while a listed community has mentioned it recently enough.

Once a person has seen the group itself, change the row instead of adding a new one, so that its page keeps its address:

```sql
UPDATE communities SET evidence = 'measured', url = 'https://forum.example/', url_key = 'forum.example' WHERE id = 123;
```

`url_key` is the address as `addressKey` in `src/address.ts` writes it. If the change is refused because that key is taken, the group already has a listing, so set the second-hand row's `status` to `hidden`. Numbers appear after the crawler has checked it, which needs a row in `checks`.

### Sources of data

Each source is a row in `sources`. Add it, with its rules, before using anything from it. Its name and rules are private, so they only go in the live database:

```sql
INSERT INTO sources (name, license, license_url, credit_text, can_display, can_resell, terms)
VALUES ('Made-up directory', 'Made-up License 1.0', 'https://directory.example/license', 'Contains data from the Made-up directory', 1, 0, 'What its terms say about requests and storage');
```

| Column | Meaning |
| --- | --- |
| `license`, `license_url` | The name of its license, and a link that starts with `http://` or `https://`. Pages show both after the credit. |
| `credit_text` | The credit it asks for, as plain text. Pages show it wherever they show facts from the source. Leave it empty if it asks for none. |
| `can_display` | 1 if its facts may be on the site. Without it, they are not. |
| `can_resell` | 1 if its facts may be part of a paid product. Without it, assume that they may not. Nothing reads this yet. |
| `terms` | Request limits and other terms, in words. Never shown. |

To change a rule, update the row. A change to `can_display` moves every fact from that source off the site or back, and pages follow within ten minutes, or an hour for the choices in the filters. It writes several rows for each fact, so a source of many thousands can use up a day's free writes in D1.

The site adds two sources by itself: `Suggestion form`, and `Reviewer` for what you type in the review queue. Keep `can_display` at 1 for both.

The review queue records sources when you approve a find. When you add or change a detail in the console, record its source first:

```sql
INSERT INTO detail_sources (community_id, detail, source_id)
VALUES (123, 'summary', (SELECT id FROM sources WHERE name = 'Made-up directory'))
ON CONFLICT DO UPDATE SET source_id = excluded.source_id;
```

- `detail` is `address`, `name`, `summary`, `type`, `language`, `region`, `games` or `tags`. A list of games or tags has one source as a whole. Links and mentions have a `source_id` column of their own, and a founding year has `founded_source_id` in `communities`.
- A detail without a row is shown without a credit. That is how listings from before this table stay on the site, so record the sources of those that need a credit. `candidates` still says where each find came from.
- Never set `withheld` or `kept`, or delete a row that is withheld. The detail in `kept` would be lost, and a withheld name or address would be shown again.
- "Record the new source of this detail before changing it" means that the detail is withheld.

### The review queue

Suggestions, other finds and removal requests wait at `/review` until you decide. No public page links to it, and only someone with the key can open it.

To set the key, or change it:

1. Make a long random key, with a password manager or with `openssl rand -base64 32`. It needs at least 32 characters.
2. Save it in your password manager. Cloudflare never shows it again.
3. In the Cloudflare dashboard, open Workers & Pages, `gangseer`, Settings, Variables and Secrets, and choose **Add**.
4. Choose the type **Secret**, enter `REVIEW_KEY` as the name and the key as the value, then choose **Deploy**. A plain text variable would be visible in the dashboard, and the next deployment would delete it. Don't use **Build variables and secrets**, further down under Build: only the build can read those, not the site.
5. Open `/review` on the site and sign in with the key.

Without the key, or with a shorter one, the queue is closed to everyone. Signing in lasts a week. Signing out only clears that browser. If a key or a device is lost, set a new key, which signs everyone out. Locally, the key is the made-up one in `cloudflare.config.ts`.

What each decision does:

| Decision | Result |
| --- | --- |
| Approve | The listing is on the site. A group without an address is listed as second-hand, and only if a community mentioned it. |
| Park as single-game | Saved, but not shown |
| Reject, or adult content | Not listed, and not suggested again |
| Accept a removal request | The listing is removed and never added again |
| Reject a removal request | The listing is shown again if the request had hidden it |

- Every decision can be undone under **Decisions**. Undoing an approval hides the listing but keeps its row, so approving it again brings back the same page and history.
- A removal request's note is deleted when you decide, and undoing can't bring it back.
- Approving never lets the crawler visit. Until you add a row to [`checks`](#the-crawler), the listing has no numbers. Undoing an approval deletes that row.
- Public pages can take ten minutes to follow.
- Decisions made with SQL in the console are not in the list and can't be undone there.

### Sorting finds

Sorting suggests whether a find is multi-game, single-game or unclear. It is not in use yet: nothing opens the pages of finds, because the crawler is approved for its trial only. The code that opens them later has to call `sortFetchedLead` in `src/sorting/sort.ts` with each page.

- While one of the four `sorting_` settings is missing or makes no sense, every suggestion is unclear.
- It only recognizes games in the `games` table, so it needs names there, also in other languages, before it can tell much. A site about games it doesn't know is unclear.
- It doesn't recognize publishers yet. A publisher's community is multi-game only if its sections show that.
- The first page under **Decisions** shows how often you agreed. Each decision keeps the suggestion it was made with, so sorting a find again later doesn't change the count.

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
