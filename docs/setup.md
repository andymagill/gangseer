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
| Rule for `main` | Settings, Rules | On. Changes need a pull request, and "Checks" has to pass. |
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
| `npm run source` | Searches the sources for new communities now. See [Searching from your own computer](#searching-from-your-own-computer) |
| `npm run typecheck` | Checks types |
| `npm run lint` | Checks types and code quality |
| `npm test` | Runs the tests: most inside Cloudflare's local runtime, and those for the data file check in Node. The [accessibility checks](#accessibility) are among them. |
| `npm run check:data` | Checks that git tracks no data files. See [Before you commit](#before-you-commit) |
| `npm run format` | Formats the files |
| `npm run check` | Checks for data files, formatting, types and code quality, then runs the tests |
| `npm run build` | Builds the site without deploying it |

Open pull requests as drafts, and keep them in draft until they are ready to merge. Run `npm run check` before marking one ready. GitHub Actions then runs it again, along with the build, and uses no keys or live data. It skips drafts.

Development uses a local D1 database, never the live one. Database changes are numbered SQL files in `migrations/`, applied locally first. Once a file is merged, add a new one instead of editing it. Fill the local database with made-up communities only.

Keep local keys in `.dev.vars` or `.env`. Git ignores both, along with the local database.

### Accessibility

Pages have to meet WCAG 2.2 AA. `test/accessibility.test.ts` checks every kind of page, with made-up data, using [axe-core](https://github.com/dequelabs/axe-core) in Node. It also checks the contrast of the colors in both themes, which axe-core can't measure without a browser. When you add a kind of page, or a state of one such as an error, add its address to that test.

Those tests see no layout and press no keys. After a big change to a page, also try it in a browser. A script that drives one will do. Trying it with a real screen reader and on a real phone finds more, but nothing waits for that.

- With the keyboard only: the list and its filters, the page of a community, both forms with and without errors, the visitor check and the review queue. Every control can be reached and used in a sensible order, and the focus ring always shows.
- What a screen reader is given, which the accessibility tree in the browser's developer tools shows: headings and landmarks make sense, every field has its label and its problem, and names in other languages are marked with their own.
- At 200% zoom, and at 320 pixels wide: nothing is cut off or overlaps.
- With motion turned down in the device settings: the street stays still until play is pressed, also on the next page.

## Deployment

Cloudflare is connected to this repository through [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/). Every merge to `main` builds and deploys the site to <https://gangseer.andymagill.workers.dev>. Cloudflare holds the key it deploys with, so GitHub stores none. Don't add a deploy job to GitHub Actions, because the two would deploy over each other.

The settings are in the Cloudflare dashboard, under Workers & Pages, `gangseer`, Settings, Build. Preview builds are on: Cloudflare builds every branch, drafts included, and the previews use the live database. Keys used by the running site go in Cloudflare's secret storage.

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

Tunable numbers are rows in the `settings` table of the live database, never in this repository. Each value is a whole number. A missing or invalid one stops the crawler, or the community pages for `visitor_` settings, with an error that names the setting but not its value.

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
| `visitor_checks_enabled` | 1 switches the visitor check on and 0 switches it off. Without this setting it is off. |
| `visitor_pass_allowance` | What one pass is good for. A community page uses 1. |
| `visitor_list_cost` | What a page of the list uses. It can't be more than either size of pass. |
| `visitor_daily_allowance` | What one address gets in a day before its passes get smaller |
| `visitor_extra_allowance` | What each of those smaller passes is good for |
| `visitor_pass_hours` | How long a pass lasts, up to 24 |
| `visitor_pages_per_list` | How many pages of a list can be opened |
| `visitor_free_allowance` | What one address can use in a day without the check, for people who can't pass it. A community page uses 1 and a page of the list uses `visitor_list_cost`. 0 offers no way around the check. |
| `second_hand_shown_for_days` | How long a second-hand group is shown after its latest mention. Without this setting, none are shown. The crawler doesn't need it. |
| `links_per_day` | How many communities' front pages it opens in a day to [look for links](#links-from-communities). Without it, none. |
| `links_every_days` | Days between two looks at the links of one community. Without it, there are none. |
| `links_backing_sites` | On how many separate sites approved communities have to link to a group before it becomes a find, at least 2 to make a difference. Links among partners or friends need no other. Without it, or at 0, every link becomes a find. [Compare it with your decisions](#links-from-communities) first. |
| `submissions_waiting` | How many suggestions can wait for review before the form takes no more. Without it, the form takes none. |
| `reports_waiting` | How many reports can wait before the form takes no more. Without it, the form takes none. |
| `looks_per_day` | How many new finds the crawler takes a [first look](#filtering-finds) at in a day. Without it, or with 0, it looks at none. |
| `filter_enabled` | 1 lets the filter take weak finds out of the queue. Without it, or with 0, the filter only notes its verdicts, which is a trial run. |
| `filter_active_within_days` | How recent a post or comment has to be to count as recent activity |
| `filter_min_active` | The fewest recent posts, topics or comments on one page that are enough to keep a find. As many active people are enough too, when its source counted them. |
| `filter_event_within_days` | How long ago the latest event of an event group can be. A coming event always counts. |
| `filter_check_percent` | The share, from 1 to 100, of what would be filtered that goes to you anyway, as a check |
| `sorting_min_sections` | The fewest sections a page must show before [sorting](#sorting-finds) judges it. A game also has to be compared with this many sections that aren't general, such as news, before it can dominate. |
| `sorting_min_games` | The fewest unrelated games that the sections must name for a community to be multi-game by content, at least 2 |
| `sorting_dominant_percent` | The share of the sections, from 1 to 100, from which one game dominates |
| `sorting_min_purpose_sections` | How many sections have to fit a purpose that the title or description names. 0 trusts the title and description alone. The tags [Co-op and Competitive](spec.md#tags) use the same number for new finds, but need at least one section. Without these four settings, they go by the name alone. |
| `status_checked_within_days` | How old the latest check can be for a status. Keep it above `crawler_dormant_every_days`, or dormant communities lose their status between checks. |
| `status_dormant_after_days`, `status_archived_after_days` | Days without a post after which a community is dormant, and archived. The second has to be higher. |
| `status_growing_percent` | How many percent more posts than in the four weeks before count as growing |
| `status_growing_posts` | The fewest posts in the latest four weeks that can count as growing |
| `status_steady_weeks` | In how many of the last eight weeks a steady community has new posts. With fewer, it is quiet. |
| `discovery_lanes_per_day` | How many [lanes](#directories-and-searches) the crawler starts in a day. Without it, or at 0, it reads no directory or search. |
| `discovery_most_waiting` | How many finds can wait in the review queue at most. While it is full, no directory or search is read and no lead is saved. Finds that the filter dropped don't count. Without it, there is no limit. |
| `discovery_recent_weeks` | How many weeks of results [the loop](#the-loop-that-chooses-lanes) goes by, this one included. The loop is off without this or any other setting that starts with `discovery_`. |
| `discovery_start_requests`, `discovery_start_listed`, `discovery_start_second_hand` | What every lane starts with, as if it had already sent this many requests and led to this many approved listings of each kind |
| `discovery_credit_listed`, `discovery_credit_second_hand` | What an approved full listing and an approved second-hand one are worth. At 0, that kind doesn't count. |
| `discovery_untried_percent` | The share of the lanes in a day, from 1 to 100, that goes to lanes that were never tried |
| `discovery_rare_percent` | How many percent higher the score of a lane is when we have no listing in its language, or with its tag. The more listings there are, the less is added. |
| `discovery_slow_requests` | A lane that recently sent this many requests and led to nothing slows down |
| `discovery_slow_times` | How many times longer such a lane waits for its next turn. 1 changes nothing. |
| `discovery_variations_per_day` | How many variations of successful lanes to add in a day at most. At 0, none are added. |
| `details_per_day` | How many front pages to open in a day to [fill in missing details](#missing-details), and how many summaries to write without a visit. Without it, or at 0, this is off. |
| `details_points_address`, `_type`, `_language`, `_region`, `_activity`, `_summary`, `_games`, `_links`, `_founded` | What each detail counts for in the completeness score. Every name starts with `details_points`. At 0, the detail doesn't count and isn't looked for. |
| `details_fresh_days` | How long a detail that was filled in stays up to date |
| `details_activity_days` | How old the latest reading can be for the activity to count as up to date |
| `details_retry_days` | How long to wait before looking again for a detail that wasn't found |
| `details_tries` | After how many tries in a row a detail is left alone for longer. After a refusal, that happens at once. |
| `details_rest_days` | How long it is then left alone |
| `details_language_words` | How many different common words of a language, from 1 to 14, a page must have before we believe the language that it claims |
| `highlight_days` | How many days of visits to the lists of tags are kept and count. Without it, nothing is counted. Set it by itself first to collect some. |
| `highlight_places` | How many tags the list points out, at least 2. Without it, or at 0, none. |
| `highlight_quiet_places` | How many of those places go to tags with few visits, at least 1 |
| `highlight_min_listings` | The fewest communities a tag must have to be pointed out |
| `highlight_listings_weight`, `highlight_visits_weight` | How much the number of communities and the visits count for the other places |
| `tag_min_listings` | The fewest listings a tag needs on the whole site to be shown right away in the filters. The others are behind a button in their group. Without it, all tags are shown. A change can take an hour to show. |
| `board_places` | How many places a [leaderboard](#the-leaderboards) shows, up to 25. Without it, or at 0, there are no leaderboards. |
| `board_min_ranked` | The fewest communities, at least 2, that a board needs before it shows a ranking |
| `board_min_posts` | The fewest posts in the latest four weeks for a place on a board other than Longest running |
| `board_liveliness_posts_weight`, `board_liveliness_intensity_weight`, `board_liveliness_steadiness_weight` | How much each signal counts on the board Liveliest. At 0, it doesn't count and can be unknown. |
| `board_gems_intensity_weight`, `board_gems_steadiness_weight` | The same for Hidden gems |
| `board_gems_most_members`, `board_gems_most_reach` | The most members a hidden gem can have, and the most listed communities that can link to it |
| `board_growing_start_posts` | A number that is added to both four-week totals before they are compared, so that growth from very few posts counts for less |
| `board_jump_percent` | How many percent more posts than in a usual week make a week unusual, so that it is held for review |
| `board_jump_posts` | The fewest posts in a week that can be unusual |

The crawler doesn't need `tag_min_listings`, or the settings that start with `status_`, `filter_`, `highlight_`, `details_` or `board_`. While `details_per_day` is set and another one of its settings is missing or invalid, no details are filled in, and the log names the setting. While one of the four thresholds among the `filter_` settings is missing or invalid, no find is looked at or filtered.

While a `status_` setting is missing or invalid, no listing shows a status, and the log names the setting. The leaderboards need these as well. While `board_places` is above 0 and another `board_` setting is missing or invalid, there are no leaderboards, and the log names it.

To set one, open the database in the Cloudflare dashboard, under Storage & Databases, D1, and run this in its console:

```sql
INSERT INTO settings VALUES ('setting_name', 1) ON CONFLICT DO UPDATE SET value = excluded.value;
```

### The crawler

Cloudflare wakes the crawler twice an hour. While it is switched on, it plans the day's checks once and works through them. To stop it at any moment, set `crawler_enabled` to 0. It sends no new requests after that.

For readings, it only visits communities that have a row in the `checks` table, so that row is what approves a site for them. Approving a find in [the review queue](#the-review-queue) adds it. With `looks_per_day`, it also opens pages of [new finds](#filtering-finds). The same table shows what went wrong when a check failed. Each row of `crawl_days` shows how one day went, including how many of the checks that were due were finished. **Crawler** in [the review queue](#the-review-queue) shows all of this, along with what each search found and the state of every source.

### Links from communities

The crawler can look at the links on the front pages of approved communities, which finds new groups and their own chats and wikis. It is off until all of these are in place:

1. The crawler is on.
2. `links_per_day` and `links_every_days` are set.
3. There is a source with exactly this name. Pages show its facts only while `can_display` is 1:

```sql
INSERT INTO sources (name, can_display) VALUES ('Links from communities', 1);
```

It only opens listed communities that have a row in `checks`, and none that failed its last check and is waiting for the next try. `link_looks` shows when each was last looked at. To have one looked at again sooner, delete its row there.

Without `links_backing_sites`, every link to another group becomes a find. With it, a link that nothing backs is only kept as a mention, as [the spec](spec.md#links-from-approved-communities) describes. Before you set it, see what it would have done to the finds that you decided:

1. Wait until every page was looked at once more, which takes `links_every_days`. Only then is it known which links stand among partners or friends.
2. Count your decisions by what backs each find. `sites` is how many sites link to it, and `friends` is 1 when one of them calls it a partner or friend, and empty when that isn't known. Links that turned up after your decision aren't counted:

```sql
SELECT decision, sites, friends, count(*) AS finds FROM (
  SELECT find.decision, max(from_friends) AS friends,
    count(DISTINCT substr(origin.url_key, 1, instr(replace(origin.url_key, '?', '/') || '/', '/') - 1)) AS sites
  FROM candidates AS find
  JOIN sources ON sources.id = find.source_id AND sources.name = 'Links from communities'
  JOIN lead_mentions ON candidate_id = find.id
  JOIN communities AS origin ON origin.id = mentioned_by
  WHERE find.decision <> 'pending'
  GROUP BY find.id
) GROUP BY decision, sites, friends;
```

3. Approved finds with too few sites and no friends are what the rule would have kept back. Rejected ones like that are what it would have stopped.

Once it is set, waiting links that nothing backs leave the queue within the hour. Deleting the setting brings them back.

To keep the links of a listing as you set them, mark them as corrected. Leads are still collected:

```sql
INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day, corrected)
VALUES (123, 'links', unixepoch() / 86400, unixepoch() / 86400, 1)
ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day, tried_day = excluded.tried_day, failures = 0, corrected = 1;
```

### Missing details

While `details_per_day` is above 0, the crawler also fills in missing and outdated details, for the least complete listings first. It is off by default. To use it:

1. Set every setting that starts with `details_`.
2. Add the source for what it finds. Without it, or with `can_display` at 0, nothing is filled in:

```sql
INSERT INTO sources (name, can_display) VALUES ('Gangseer', 1);
```

- It only opens the front page of measured listings that are on the site and have a row in `checks`, and never after they were taken down. It skips a site while its latest check failed.
- It takes the language, region, type, games, founding year, and links to the community's own chat and wiki, when the page states them clearly. The type and games also need the `sorting_` settings and names in the `games` table.
- It writes summaries from the tags and those details, for second-hand groups too. How each tag reads in a sentence is in `src/details/summary.ts`, by its word in addresses. Another tag, such as a new one, is left out until it is added there. When a fact in such a summary changes, the database removes the summary at once, and it is written again later.
- `detail_status` shows when each detail was last looked for, and how many tries in a row didn't find it.
- It fills in what is empty, and changes only what it wrote itself. A detail with another source, or with a value and no source, is a person's.

When you correct a detail in the console, or decide that there is none, record that too, so that it is never overwritten. `detail` is `address`, `type`, `language`, `region`, `activity`, `summary`, `games`, `links` or `founded`:

```sql
INSERT INTO detail_status (community_id, detail, confirmed_day, tried_day, corrected)
VALUES (123, 'region', unixepoch() / 86400, unixepoch() / 86400, 1)
ON CONFLICT DO UPDATE SET confirmed_day = excluded.confirmed_day, tried_day = excluded.tried_day,
  failures = 0, corrected = 1;
```

### The visitor check

The [specification](spec.md#visitor-check) says how it works. To switch it on:

1. In the Cloudflare dashboard, open Turnstile and add a widget in **Managed** mode, with the host name `andymagill.workers.dev`. That covers the site and every preview. `gangseer.andymagill.workers.dev` would leave out the previews.
2. Open Workers & Pages, `gangseer`, Settings, Variables and Secrets. Add the widget's two keys with the type **Secret**, named `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Do this for **Production** and again for **Previews Base**. Don't use **Build variables and secrets**, which the site can't read.
3. Add the `visitor_` settings, with `visitor_checks_enabled` last. `visitor_free_allowance` is one of them: without it, the community pages stop with an error while the check is on.

Changes to the settings take up to a minute to apply. If the check causes trouble, set `visitor_checks_enabled` to 0. A new secret key ends every pass. It also makes every [badge](spec.md#badges) on another site a plain one without a word, until its code is copied again, so change the key only when you have to. After a change of host name, add the new one to the widget.

Previews follow the live settings. A preview gets its keys when its branch is first built, so one that is older than the keys shows an error on community pages.

Local development uses Cloudflare's public test keys, which always pass. It needs the settings too, with made-up values.

Cloudflare's firewall rules and Bot Fight Mode only work on a domain of our own, not on `workers.dev`.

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
| `credit_text` | The credit it asks for, as plain text. Write a link as `[Made-up directory](https://directory.example/)`. Pages show it wherever they show facts from the source. Leave it empty if it asks for none. |
| `can_display` | 1 if its facts may be on the site. Without it, they are not. |
| `can_resell` | 1 if its facts may be part of a paid product. Without it, assume that they may not. Nothing reads this yet. |
| `terms` | Request limits and other terms, in words. Never shown. |

A single find can have rules of its own, in `candidates`. You can change both in the review queue, with **Edit first**:

| Column | Meaning |
| --- | --- |
| `notice` | A credit or legal line that is shown wherever its listing is, besides the credit of the source. Links are written as in `credit_text`. |
| `terms` | Special terms, in words. Never shown to visitors. A find that has any is left out of **Approve selected**. |

To change a rule of a source, update its row. A change to `can_display` moves every fact from that source off the site or back, and pages follow within ten minutes, or an hour for the choices in the filters. It writes several rows for each fact, so a source of many thousands can use up a day's free writes in D1.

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

### Directories and searches

The crawler can look for new communities in directories and repeated searches. It reads them one lane at a time. A lane is a source with a search phrase and a language, and both of those can be empty. New finds wait in the review queue. Names of sources and phrases are private, so they only go in the live database.

Nothing is read until you do all of this:

1. Read the source's terms. Don't add it if they forbid automated visits or keeping the results. Most general web search services forbid the second.
2. Add its row in `sources`, as [above](#sources-of-data). Here, `license`, `license_url` and `terms` all have to be filled in. `credit_text` does too, with `''` if the source asks for no credit. If it has no named license, use the name and address of its terms.
3. Say how to read it. The values here are made up:

   ```sql
   INSERT INTO discovery_sources (source_id, reader, options, address, requests_per_day, pages_per_lane, repeat_days, terms_read_day, can_keep, enabled)
   VALUES ((SELECT id FROM sources WHERE name = 'Made-up directory'), 'links', '{"links": "#made-up-list a", "next": "a.made-up-next"}',
     'https://directory.example/find?words={phrase}&lang={language}', 1234, 567, 890, unixepoch() / 86400, 1, 1);
   ```

4. Add its lanes, at least one:

   ```sql
   INSERT INTO lanes (source_id, phrase, language)
   VALUES ((SELECT id FROM sources WHERE name = 'Made-up directory'), 'purple teapots', 'en');
   ```

5. Switch on the crawler and set `discovery_lanes_per_day`. The day is planned once, so a change there or a new lane counts from the next day (UTC).

| Column | Meaning |
| --- | --- |
| `enabled` | 1 lets the crawler read it. Set it to 0 to stop at any moment. |
| `terms_read_day`, `can_keep` | The day that a person read the terms, and 1 if they allow the results to be kept. Set `can_keep` to 0 if that changes. |
| `address` | The first page of a lane. `{phrase}` and `{language}` stand for those of the lane, and can be left out. In the path, a phrase such as `teapots/purple` leads to a page several levels down. After a `?`, its slash is part of the search. Don't put a key in it. |
| `reader`, `options` | How to read its pages. See below. |
| `requests_per_day` | The most requests in a day (UTC), for all its lanes together, at least 2. Reading `robots.txt` and following a redirect count too. A lane that is stopped by the limit goes on another day. |
| `pages_per_lane` | The most pages of one lane before it is finished. Pages that fail count too, unless the site was too busy to answer. |
| `repeat_days` | Days before a finished lane starts again |

| Reader | Reads | Options, all of them optional |
| --- | --- | --- |
| `links` | A page whose links are the finds | `links` is a CSS selector for the links to take. `matching` is what their addresses start with, where `*` stands for anything and `$` for the end. Of several with a space between them, one is enough. `heading` is a CSS selector for the texts that say whose links follow, such as the name of a town, which go in front of the names of the finds. `next` is a CSS selector for the link to the next page, if it isn't marked `rel="next"`. |
| `json` | A list in JSON | Each is a path such as `answer.items`. `items` is where the list is, `url` and `name` are where each item has those, `about` is where each says what it is about, `notice` and `terms` are where each has a [credit to show or special terms](#sources-of-data), `number` is where each has a number, such as how many people were active, and `next` is where the address of the next page is. `least`, `days` and `matching` aren't paths. `matching` is what the addresses to take start with, as above. `least` is the lowest `number` to take. `days` says that the `number` is one of active people, and how many days it covers. It is then kept with the find, and the filter goes by it. With `about`, only items that mention the phrase of the lane there are taken, for lists that can't be searched. It can be several paths, with spaces between them. |

- Links to the source's own site are never finds, except for groups on a site that many share, such as a server of Lemmy. Pages on another site are never opened.
- A source with several rows would get several limits, so give each site one row.
- When a visit fails, the source is left alone for a while. `problem` says why, and `retry_day` until when. `setup` means that the reader, an option or the address makes no sense. `unreadable` means that the page isn't what the reader expects. `moved` means that the address now leads to another site, whose terms you haven't read. `removed` means that the site was taken down from Gangseer.
- To try again at once after fixing it:

  ```sql
  UPDATE discovery_sources SET failures = 0, problem = NULL, retry_day = NULL WHERE source_id = 123;
  ```

- The crawler visits new finds on the same day, up to `looks_per_day`.
- `lane_weeks` shows what each lane cost and found. In `lanes`, never change `tried_day`, `next_url` or `pages`.
- For another kind of source, write a reader as described in `src/discovery/reader.ts` and name it in `src/discovery/readers.ts`.

### Searching from your own computer

`npm run source` searches the sources right away, instead of when the timer does. It copies what is known already from the live database to a separate one on your computer, runs the same crawler there, visits the new finds, and shows what it found and what failed. Nothing changes in the live database until you say so.

```sh
npx cf auth login               # Once, to reach the live database
npm run source                  # Search, and show the finds
npm run source -- --save-last   # Add those finds to the live review queue
```

| Option | Meaning |
| --- | --- |
| `--save` | Adds the finds as soon as the run is done |
| `--save-last` | Adds the finds of the last run, without searching again. Each run can be saved once, and the next one replaces it. |
| `--source` | Part of the name of a source, to read only that one. Can be repeated. |
| `--searches` | The most lanes to start. Without it, all that are due. |
| `--visits` | The most finds to visit, starting with those that have waited longest. Without it, 200. |
| `--again` | Also repeats lanes that aren't due yet |
| `--from` | A folder with a local database to copy instead of the live one, such as `.cloudflare/state`. For trying this out. |

- The crawler works as it does live: it follows `robots.txt`, waits between requests to a site, says who it is, and keeps to the daily limit of each source. A source that is left alone after a problem stays alone, unless it was `busy`. Sites say that to an address that sends too much, and the live crawler shares its addresses with others on Cloudflare, so a source that is always busy there can still work from your computer.
- It ignores `discovery_most_waiting`, because you decide how many finds you want.
- Upkeep stays with the timer: readings, links from communities and missing details.
- Control and C stops a run early. What it found until then can still be saved.
- Saving adds only finds that the live database doesn't know by then, and never changes a decision. It also marks the lanes as done, so that the timer doesn't repeat them, and counts the requests.
- Don't start it while the live crawler is busy, which is mostly right after midnight (UTC), or both may visit the same site.
- The copy is in `.cloudflare/sourcing`, which git ignores. It holds real data, so never commit or share it. You can delete it at any time.

### The loop that chooses lanes

Without its settings, the lanes take turns. With all of the `discovery_` settings above, the ones that lead to approved finds get most of the places. The [specification](spec.md#the-loop) says how it works.

- Results come from your decisions, so a lane only becomes better or worse after you have reviewed its finds. Finds that still wait are held against nobody.
- A short `discovery_recent_weeks` forgets quickly, so lanes that led to nothing soon get another chance, and take places from the good ones. In a simulation with made-up lanes, two or three weeks were too short.
- If finds of a lane should mostly get a certain tag, say so. The loop then favors it while that tag has few listings. These values are made up:

  ```sql
  UPDATE lanes SET tag = 'made-up-tag' WHERE id = 123;
  ```

- `varied_from` in `lanes` names the lane that a variation comes from. To stop variations, set `discovery_variations_per_day` to 0. A variation that you delete can come back.
- To see what recent results the loop goes by, look at `lane_weeks`. It counts the approvals again each day.

### The review queue

Suggestions, other finds and reports wait at `/review` until you decide. No public page links to it, and only someone with the key can open it.

To set the key, or change it:

1. Make a long random key, with a password manager or with `openssl rand -base64 32`. It needs at least 32 characters.
2. Save it in your password manager. Cloudflare never shows it again.
3. In the Cloudflare dashboard, open Workers & Pages, `gangseer`, Settings, Variables and Secrets, and choose **Add**.
4. Choose the type **Secret**, enter `REVIEW_KEY` as the name and the key as the value, then choose **Deploy**. A plain text variable would be visible in the dashboard, and the next deployment would delete it. Don't use **Build variables and secrets**, further down under Build: only the build can read those, not the site.
5. Open `/review` on the site and sign in with the key.

Without the key, or with a shorter one, the queue is closed to everyone. Signing in lasts a week. Signing out only clears that browser. If a key or a device is lost, set a new key, which signs everyone out. Locally, the key is the made-up one in `cloudflare.config.ts`.

To prepare a find, so that its details and a recommendation are there already, add a row for it. An international community has the region `001`, one in several languages has the language `mul`, and what is unknown stays empty. The values here are made up:

```sql
INSERT INTO prepared_finds (candidate_id, advice, reason, name, summary, type, language, region, tags)
VALUES (123, 'approved', 'Covers several games. Latest post seen: yesterday.', NULL, 'Forum about purple teapots.', 'retro', 'en', NULL, '["retro","cozy"]')
ON CONFLICT DO UPDATE SET advice = excluded.advice, reason = excluded.reason, name = excluded.name,
  summary = excluded.summary, type = excluded.type, language = excluded.language,
  region = excluded.region, tags = excluded.tags, prepared_at = unixepoch();
```

`advice` is `approved`, `parked` or `rejected`. A group for tabletop or board games is `rejected`. Adult content is no reason to reject a find. Leave a detail empty when it isn't known. Without a name, the find's own is used, or else its address. `tags` is a JSON list of words from the `tag` column of `tags`. A find with another word can't be approved until you edit it. **Approve all** lists every find with the advice `approved` that has an address and valid details, unless something stands in the way.

What each decision does:

| Decision | Result |
| --- | --- |
| Approve | The listing is on the site. A group without an address is listed as second-hand, and only if a community mentioned it. |
| Approve as second-hand | The same, but labeled as second-hand, with the communities that link to it. Offered for a find that the crawler can't open and that an approved community links to. |
| Park as single-game | Saved, but not shown |
| Reject | Not listed, and not suggested again. The small buttons below do the same and also record why, which **Crawler** counts for each source and search. |
| Part of a listing, for a find | The address of the find becomes one of the listing's places, and the find leaves the queue |
| Merge into another listing | The listing leaves the site, and its page leads to the other one. That one keeps its own details and gains the address, links, tags and mentions of the first. |
| Take down, for a report | The listing is off the site and isn't added again. This deletes every report about it. |
| Close report | The report is deleted, and the listing stays as it is |

- Every decision can be undone under **Decisions**. Undoing an approval hides the listing but keeps its row, so approving it again brings back the same page and history.
- The crawler joins a community's places by itself, but only when one of the community's own pages links to them. When you see that it missed one, join it by hand. The crawler never undoes that.
- To join a find, choose **Part of a listing** on it. To merge a listing, find it under **Listings** and choose **Merge into another listing**. Start with the one that should leave the site. When one of the two is second-hand, that should be the one, because a second-hand listing only shows while another community mentions it.
- A listing with a waiting report can't be merged. Decide about the report first. A later report about the old page counts for the listing that it leads to.
- What you joined is in a table of its own under **Decisions**, where you can undo it. The find then waits again, or the listing comes back with its own page and history, and the other one loses only what it gained. If that other one was merged later on, undo that first.
- The badge of a merged listing keeps working on other sites, and shows the word of the other one within a day.
- Reports are deleted when you handle them, and undoing can't bring them back.
- To change what an approved listing says, choose **Edit** beside its approval under **Decisions**, or **Edit listing** beside a report about it. It stays on the site while you do. Editing doesn't close the report, so do that afterwards. A listing that was added in the console has no approval, so neither button is there. A detail that you empty stays empty. Edits aren't in the list of decisions, and **Undo** doesn't take them back.
- **Approve and crawl** also adds the listing to [`checks`](#the-crawler), so the crawler takes its first reading when it next plans a day. A plain **Approve** means that the crawler can't open the find, because its site refused before or it is on a platform that is never opened. Undoing an approval deletes the row.
- A listing that was approved before this was added, or in the console, may have no row. Its page says "No readings yet." until you add one:

  ```sql
  INSERT INTO checks (community_id) VALUES (123);
  ```

- Public pages can take ten minutes to follow, also when a merge is made or undone.
- Decisions made with SQL in the console are not in the list and can't be undone there.

### The leaderboards

The crawler works out the ranks once a day, a few hundred communities in each of its calls. So the leaderboards need the crawler to be on, all `status_` settings and all `board_` settings. To switch them on:

1. Wait until enough communities have about nine weeks of readings. Before that, only Longest running can have a ranking, and the other boards say that there are too few to rank.
2. Set all `board_` settings, with `board_places` last.
3. Look at `/communities/boards` the next day, and at `/review/boards` for unusual changes.

- A changed setting counts from the next day (UTC) for the scores. `board_places` and `board_min_ranked` count within ten minutes.
- To switch the boards off, set `board_places` to 0. Decisions are kept.
- At `/review/boards`, **It is real** lets a community back on the boards. **Keep it off** keeps it off until its numbers no longer include the change. For posts, that takes about six weeks. An earlier founding year stays held until the year changes.
- `npm run db:sample` fills the boards with made-up ranks for two days. Run it again after that.

### Filtering finds

The filter looks at new finds and can leave out those that are clearly inactive or no community. [The specification](spec.md#the-second-look) has the rules. It is off, and has two switches so that you can check it first:

1. Check that the page at `/crawler` still says what these looks do. It promises that a find gets one look of three pages at most, and that a suggestion gets none.
2. Set the four thresholds and `looks_per_day`, and leave `filter_enabled` out. This starts a trial run. The crawler also has to be on.
3. Decide about finds in the queue as usual. It doesn't show which ones were looked at. **Decisions** shows the verdict afterwards.
4. Open **Filtered** in the review queue. It shows how many finds that you approved the filter would have lost, and why. Keep these results out of this repository.
5. If it loses too many, change a threshold. That starts a new comparison with finds that nobody has judged yet, so the thresholds are never tested on the finds they were chosen by. Changing `filter_check_percent` doesn't.
6. Once you trust it, set `filter_enabled` to 1. Finds that were looked at during the trial run stay in the queue.

- **Filtered** lists what was left out, with a button to restore each find. The filter never takes out a restored find again.
- The share set by `filter_check_percent` comes to you without a mark, and **Filtered** counts those checks separately.
- Suggestions from the form are never looked at or filtered. If someone suggests a find that was left out, it returns to the queue.
- Each find is looked at once. One that could not be read stays in the queue, and a site that refused is not opened for its other finds either.
- To stop, set `looks_per_day` to 0. Finds that wait for their look are finished first, unless you set `crawler_enabled` to 0.

### Sorting finds

Sorting suggests whether a find is multi-game, single-game or unclear. It uses the front page or forum index that the crawler opens when it [looks at a find](#filtering-finds), so nothing is sorted while looking is off.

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
