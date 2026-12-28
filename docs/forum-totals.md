# Reading forum totals

This page is the reference for `src/crawler/forums.ts`. It says how to recognize each common forum package, where it shows public totals, and what to read when it shows none.

Discourse, phpBB and SMF were checked against their source code in December 2026: Discourse `main`, phpBB `3.3.x` and SMF `release-2.1`. XenForo and Invision Community are closed source, so most of what those sections say is marked **Unconfirmed**. The parts marked **Confirmed** were compared with public pages in December 2026, and so was the section on IP.Board.

Every rule in the [crawler rules](spec.md#measuring-activity) still applies. A page that needs a login, shows a bot check or is refused by `robots.txt` is not read.

## Summary

| Package | Recognize it by | Totals | Recent topics when there are no totals | Numbers |
| --- | --- | --- | --- | --- |
| Discourse | `<meta name="generator" content="Discourse …">` | `/about.json` | `/latest.json` | JSON whole numbers |
| phpBB 3.3 | Footer "Powered by phpBB® Forum Software © phpBB Limited", `viewtopic.php` and `viewforum.php` links | Statistics block on the index page | Atom feed at `/feed/topics` | Plain digits, never grouped |
| SMF 2.1 | `smf_scripturl` and `smf_theme_url` script variables, footer link to Simple Machines | Info center on the index page, or `index.php?action=stats` | `index.php?action=.xml;type=rss2;sa=news` | Grouped in the board language's style |
| XenForo 2 | Unconfirmed: `<html id="XF" data-xf="2.x">` | Unconfirmed: "Forum statistics" widget | Unconfirmed: `/forums/-/index.rss` | Unconfirmed: grouped in the board language's style |
| Invision Community | Unconfirmed: `ipsApp` classes, "Powered by Invision Community" | Unconfirmed: "Forum Statistics" and "Member Statistics" widgets | Unconfirmed: RSS only if an admin made one | Rounded, such as "12.3k" |
| IP.Board 3 | `ipb.vars[…]` script variables | "Forum Stats" on the index page | Dates on the index page | Grouped with commas |
| Lemmy | `window.isoData` or `window.lemmyConfig` script variables, and an address like `/c/name` | `/api/v3/community?name=…` | `/api/v3/post/list?community_name=…` | JSON whole numbers |
| Mastodon | An element with `id="mastodon"` | `/api/v1/instance` | `/api/v1/instance/activity`, by the week | JSON whole numbers |

## Discourse

**Recognize it.** Every page has `<meta name="generator" content="Discourse VERSION - https://github.com/discourse/discourse version COMMIT">`. `/about.json` also has the version at `about.version`.

**Totals.** `/about.json` exposes the About page's statistics when the `share_anonymized_statistics` setting is on, which is the default. They are whole numbers under `about.stats`:

| Field | Meaning |
| --- | --- |
| `topics_count` | All topics, not counting unlisted topics or personal messages |
| `posts_count` | All posts, **including personal messages** |
| `users_count` | Real, active accounts |
| `topics_last_day`, `topics_7_days`, `topics_30_days` | New topics in that period |
| `posts_last_day`, `posts_7_days`, `posts_30_days` | New posts in that period |
| `active_users_last_day`, `active_users_7_days`, `active_users_30_days` | Accounts seen in that period |
| `participating_users_7_days`, `participating_users_30_days` | Accounts that posted, replied or liked in that period |

The 7-day and 30-day figures give posts per day directly, without waiting for two readings. If `about.can_see_about_stats` is false or `about.stats` is missing, store the totals as missing.

**Recent topics.** `/latest.json` lists topics at `topic_list.topics`. Read only `created_at`, `last_posted_at` and `posts_count`. The timestamps are ISO 8601.

**Do not store.** `/about.json` also lists staff accounts with names. `/latest.json` has `last_poster_username`, a top-level `users` list with usernames and real names, and `excerpt`, which is post text. Read none of these.

**Login.** A site with `login_required` on does not show these pages to visitors: it sends them to the login page or returns an error. Stop there.

## phpBB

**Recognize it.** The default footer says "Powered by phpBB® Forum Software © phpBB Limited", but styles can remove it. Links to `viewtopic.php`, `viewforum.php` and `memberlist.php`, the `prosilver` style path and cookies starting `phpbb3_` are steadier signs. The cookie prefix is set by each board, and `phpbb3` is only the default.

**Totals.** The index page has a statistics block when the board has at least one member:

```html
<div class="stat-block statistics">
	<h3>Statistics</h3>
	<p>Total posts <strong>12345</strong> &bull; Total topics <strong>678</strong> &bull; Total members <strong>90</strong> &bull; Our newest member <strong>…</strong></p>
</div>
```

- The numbers are written with `%d`, so they are always plain digits, whatever the board's language.
- The default template always puts them in this order: posts, topics, members, newest member. Reading the first three `<strong>` numbers in order does not depend on the language. Fall back to the labels only if a custom style changes the order.
- The newest member's name is in the fourth `<strong>`. Never store it.
- The "online" block next to it gives the number online now and the record, with the date. It also lists the names of members online. Read only the numbers.

**Recent topics.** Feeds are on by default. With short addresses the feed is at `/feed/topics`. Without them it is at `/app.php/feed/topics`. Both list new topics as Atom entries with `<published>` and `<updated>` dates. `/feed/topics_active` is off by default. Entries name the author, so read only the dates. When feeds are off, the feed address returns 404.

**Crawlers.** phpBB matches known crawlers by their user agent and treats them as members of a "Bots" group. An unknown crawler, such as Gangseer's, is treated as a guest, so it sees what any visitor sees. Some boards hide forums from guests, and the totals still count posts in them.

**Older versions.** phpBB 3.0 has its feed at `feed.php`. The checks above have not been made against 3.0 or 3.2.

## SMF

**Recognize it.** SMF 2.1 pages set `smf_scripturl` and `smf_theme_url` script variables. The footer links to `action=credits` and to Simple Machines, as in "SMF 2.1.4 © 2023, Simple Machines". Addresses look like `index.php?topic=123.0` and `index.php?board=4.0`.

**Totals.** The index page's info center (`<div id="info_center">`) has a line built from one translated string:

```html
<p class="inline">12,345 Posts in 678 Topics by 90 Members - Latest Member: <strong>…</strong><br>
```

- The numbers are grouped in the board language's style, using that language pack's `number_format`, such as `1,234` in English and `1.234` in German.
- Translations can put the three numbers in a different order, so match them to their labels for each language. Do not assume the English order.
- The latest member's name follows. Never store it.

`index.php?action=stats` is a better source when it is open. It has labeled totals for members, posts and topics, plus posts per day. Guests can see it by default, and statistics tracking is on by default, but a board can turn off either one.

The info center also shows "Most Online Today" and "Most Online Ever" with a date, and the names of members online. Read only the numbers.

**Recent topics.** Feeds are on by default. `index.php?action=.xml;type=rss2;sa=news` gives the first post of recent topics, and `sa=recent` gives recent posts. `limit=` sets how many. When feeds are off, the page says the feature is disabled.

## XenForo 2

**Confirmed** for version 2.3: how to recognize it, the two totals on the forum list, their classes, and the address of the RSS feed. The rest is **Unconfirmed**.

- **What the code reads:** totals from `dl` elements with the classes `count--messages` and `count--users`, which don't depend on the language. The latest date comes from `<time datetime="…">`.
- **Recognize it:** the `<html>` tag carries `id="XF"` and a `data-xf` attribute with the version, such as `data-xf="2.3"`. The footer often says "Community platform by XenForo®".
- **Totals:** a "Forum statistics" widget on the forum list, with label and value pairs for threads, messages and members, likely in `<dl class="pairs">` markup. "Messages" includes the first post of each thread. A second widget gives members and guests online.
- **Portals:** the front page can show articles or something else in place of the forums. It then links to the list at `forums/`, below the front page. The code reads that list, and nothing from the portal, because its dates can be those of articles.
- **Numbers:** written in the board language's style. Thread lists abbreviate counts, such as "1.2K", so read totals only from the widget.
- **Recent topics:** an RSS feed of new threads at `/forums/-/index.rss`, when the board allows it.

## Invision Community

**Confirmed** for version 4: the `ipsApp` class, the footer, `<time datetime="…">` on the forum list, and rounding. The rest is **Unconfirmed**.

- **Recognize it:** `ipsApp` classes and `data-ips…` attributes, and a footer that says "Powered by Invision Community". Version 5 changed much of the markup.
- **Totals:** "Forum Statistics" (total topics and total posts) and "Member Statistics" (total members, most online and newest member) widgets, if the board shows them.
- **Numbers:** an Invision staff member said that since version 4, public figures are rounded, such as "12.3k" ([forum answer](https://invisioncommunity.com/forums/topic/481794-friendly-number-format)). Exact figures are only in the admin area.
- **Recent topics:** RSS feeds exist only if an admin made them. Otherwise use the dates on the forum list or the recent activity page.

## IP.Board 3

This is what Invision Community was called before version 4. Its last version is from 2014, but forums still use it.

- **Recognize it:** scripts on every page set variables such as `ipb.vars['board_url']`.
- **Totals:** `#board_statistics` on the index page has a list of labels and values: posts, members, the newest member and the record of users online. They are exact. The code reads the first two by their place, and only if the third isn't a number, because that is where the name belongs. Never store the name.
- **Dates:** recent topics are listed next to the forums, with `<abbr class="published" title="2027-05-03T08:00:00+00:00">`.

## Lemmy

A listing is one community on a server, at `/c/name`, or `/c/name@server` when it is from another one. The rest of the server says nothing about it, so nothing is read from an address of another form. A page without the marks can still be one, because Lemmy has several looks. Then the answer with the totals shows whether it is.

**Totals.** `/api/v3/community?name=…` answers without signing in. Under `community_view.counts`, a post is counted for each of `posts` and `comments`, because both are something that a member wrote. `subscribers` are its members, and `users_active_month` counts who took part in the last month. When one of the two parts is missing, the total is missing.

**Latest post.** `/api/v3/post/list` with `sort=NewComments` lists the posts with the latest comments first. Read only `post.published` and `counts.newest_comment_time`, and leave out posts with `featured_community` or `featured_local`, which stay at the top.

**Do not store.** Both answers have names, texts and moderators.

The answers were compared with a public server in December 2026. PieFed and Mbin answer differently, so they can't be read yet.

## Mastodon

A listing is a whole server. The page of one person or subject on it has the same marks, so only the front page and the pages about the server count.

**Totals.** `/api/v1/instance` answers without signing in, unless the server is closed. Under `stats`, `status_count` counts the posts written on this server, and `user_count` its accounts.

**Latest weeks.** `/api/v1/instance/activity` lists twelve weeks, each with the time it began in `week` and its posts in `statuses`, all written as text. Add up the last four full weeks. The first one in the list is still going on. An owner can switch this list off.

**Latest post.** Nothing says which day it was. So after the first total, the next check comes as soon as for a lively community. When the total has grown since the day before, the latest post is from that day.

The fields are those in the [documentation](https://docs.joinmastodon.org/methods/instance/) of Mastodon. They haven't been compared with a public server.

## Numbers in other languages

Totals are whole numbers, which makes them easier to read than numbers in general.

| Style | Example | Seen in |
| --- | --- | --- |
| Comma groups | `1,234,567` | English, Chinese, Japanese |
| Dot groups | `1.234.567` | German, Spanish, Italian, Portuguese, Dutch |
| Space groups | `1 234 567` | French, Russian, Polish, Swedish. Often a no-break space (U+00A0) or narrow no-break space (U+202F). |
| Apostrophe groups | `1'234'567` or `1’234’567` | Swiss German |
| Indian groups | `12,34,567` | English (India), Hindi |
| Other digits | `١٬٢٣٤٬٥٦٧`, `۱۲۳۴` | Arabic, Persian |
| No groups | `12345` | phpBB in every language, and short numbers in Spanish |
| Rounded | `12.3k`, `1,2 k`, `3M`, `1,2 Tsd.` | Invision, XenForo thread lists |

To read a total:

1. Convert other digits to 0 to 9.
2. Remove every space, no-break space, apostrophe and right single quote between digits.
3. A dot or comma followed by exactly three digits, as the only kind of separator in the number, is a group separator. Remove it.
4. If a dot or comma is followed by one or two digits, or the number ends in k, M or a word such as "Tsd.", the number is rounded. Do not read it as an exact count.
5. Anything else is not a number we can read. Store it as missing.

Use the page's `lang` attribute to check the result. A German page with `1,234` is unusual and worth logging.

Rounded figures count as missing. A rounded total hides most of the change between two readings, so it can't show activity. Invision boards therefore have dates but no totals.

## What never to store

Every package shows names next to its totals: the newest member, members online, and the latest poster. Feeds and JSON also carry author names and post text. Read only numbers and dates, and throw away the rest of the page once they are read.

## Made-up test pages

The tests use small made-up pages with invented names and numbers, in `test/made-up.ts`. Do not copy real pages, even in part.
