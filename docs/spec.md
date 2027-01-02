# Gangseer specification

This is the public specification. It describes the product and the method. Tunable numbers, such as scoring weights, review thresholds and traffic limits, are read from private configuration and are not listed here.

## Scope

### First release

- A public list of communities with filters, sorting and search
- A page for each community with its current details and numbers
- Automatic discovery and refresh, with a review queue
- Forms to suggest a community and to report a listing

### Later

- [Leaderboards](#leaderboards), which stay off until enough readings have built up
- Highlighted tags on the site, chosen by how many communities have them and how often visitors use them
- Single-game communities, which are saved when found but not shown
- An interface in languages other than English

### Out of scope

- Storing messages, usernames, member lists or profiles
- Collecting from sites that refuse crawlers, or getting around bot protection
- Measuring Discord, Reddit or other closed platforms. Gangseer only links to them.
- Chat, matchmaking or hosting communities

## Which communities are listed

A community is a place where players communicate with each other, such as a forum, a social server, or a group on Discord, Reddit, Steam, Facebook, Telegram or WhatsApp. A calendar of events, a shop, a news site or a club's website that only presents the club isn't one, but it can lead to one.

The first release lists communities that span several games. Any size, country or language qualifies.

Gangseer is for people who play video games. Groups for board games, card games, miniatures or pen-and-paper role-playing are left out, also when they meet online. A community that is mostly about video games stays, even if it has a corner for the others.

| Type | Meaning |
| --- | --- |
| Retro and preservation | Older games and systems |
| Genre | One kind of game, such as strategy or adventure |
| Regional or language | Players who share a place or a language |
| Web games | Browser games and the portals that host them |
| Audience or platform | A shared identity, play style or device |
| Clans and guilds | Groups that play several games together |
| LAN and event groups | People who meet to play in person |

A community counts as multi-game when either is true:

- **Purpose:** it is about a genre, platform, publisher, language, region, audience or play style.
- **Content:** its sections cover several unrelated games, and no single game dominates.

A series counts as one game. Each find gets a suggestion, multi-game, single-game or unclear, from the title, description and section names of its forum index or front page. The words for genres, platforms and so on are public, and the thresholds are private. A single sign is not enough: when little can be read, when nothing on the page is known, or when the signs disagree, the answer is unclear. Unclear cases go to a person. Single-game finds are stored as "parked", so they can be shown later without being found again.

The type helps with sorting finds and with finding new groups. Visitors don't see it on a listing or filter by it: they use tags.

### Tags

A listing can have any number of tags. Tags overlap on purpose, so that a retro forum for role-playing games can be found as both. The tags are data, not code. The reviewer edits them at `/review/tags`, as the collection grows:

- **Add, rename and group.** A group exists as long as a tag is in it. Renaming a tag changes what people read, never the word in addresses.
- **Merge.** Listings and waiting finds with one tag get the other, and links to the first find the second.
- **Split.** Some listings with a tag get another one, new or not. They keep the first too, unless the reviewer takes it off.
- **Delete.** The tag is taken off everything.

The page of a tag also lists the finds in the review queue that have it, in the same order. Deciding about one that was opened there leads back to the page. Finds that the filter left out are only counted.

Two tags are about how a community plays. What counts is what it says about itself or visibly does. That one of its games has a co-op or versus mode is not enough.

| Tag | A community gets it when |
| --- | --- |
| Co-op | It is about playing together on the same side, such as groups that finish games or run missions as a team |
| Competitive | It is about playing against others, with things such as tournaments, leagues, ladders or finding opponents |

- When a person or an assistant sets these tags, a site that can't be opened, or whose `robots.txt` turns crawlers away, can still get one. It then goes by what is known from elsewhere, such as search results, posts by the community on other sites, or common knowledge. Its own pages stay closed all the same.
- Most communities get neither. That means only that there is no clear sign, and no page suggests more than that.
- A community that is clearly about each gets both. A general forum where some members play one way and some the other gets neither.
- New finds get these two tags by themselves. The name of a community is enough. Otherwise the title or description of its front page or forum index has to say it, and several of its sections have to agree. How many is private.
- This uses only the pages that [the second look](#the-second-look) opens anyway. A find that is never opened, such as a suggestion or a group on a platform, is judged by its name alone.
- The review queue shows what each such tag goes by, or whether there was no sign or nothing to read. The reviewer can take a tag off before approving. The tags that a person chose are never changed by this.

Language and region are separate details, not tags. A person approves the tags of each listing.

Visitors narrow the list by picking tags, one after another:

- A list with several tags has only the communities with all of them.
- Tags are shown by group, each with how many communities it would leave. A tag that would leave none isn't offered, so nobody ends up at an empty list by picking tags. The language, region, platform and search count too.
- Tags that few listings have are behind a button at the end of their group, such as "4 more". The listings on the whole site count for this, so that filtering hides nothing else. A single one stays visible, because a button would save no room. The minimum is a private setting.
- Each picked tag can be taken off by itself. A switch goes to second-hand groups with the same tags.
- The tags are in the address, always in the same order, so that each combination has one address. There can be five at most, because combinations must not become a way to copy the whole list.
- Links to the kinds that the list had before tags go to the tag that fits: retro, browser or in-person events. The others go to the whole list.
- The whole list points out a few tags. Most places go to the tags with the most communities and recent visits. Some always go to tags that get few visits, a different choice each day. A tag with too few communities is never pointed out. How many places there are and how much each part counts is private.
- For that, opening the first page of a tag's list adds one to a count for that tag and day. Nothing about the visitor is stored. Programs that say what they are, pages that a browser loads ahead, and anyone who doesn't pass the visitor check aren't counted. Merging two tags adds up their counts, and old counts are deleted.
- The home page has shortcuts to the ten tags with the most listings, the biggest first, and to the languages and the second-hand groups. Every listing that a list can show counts, measured or second-hand, and ties go by name. The home page counts them when it is asked, and Cloudflare keeps the answer for ten minutes, so changes show within that time. Nothing about the count is stored. Each tag shows the icon of its group, from a fixed list in the code. A group that isn't on it, such as one that was renamed, has the icon for everything.
- Each storefront on the street stands for a tag of its own, the languages or the second-hand groups. It leads to the same list as a link on the page, or from the home page to that list even when its tag isn't among the ten.

Visitors can also narrow the list by language, region and platform, in menus beside the search. A listing can also be marked as international or as multilingual. International means that the community isn't about specific countries, whatever language it uses. The menus offer that as "All regions" and "All languages", which find only those listings. That isn't the same as an unknown region or language, which no choice finds. There is no filter for size, because few communities say how many members they have. The list can be sorted by members instead. The platform is worked out from the address and isn't stored: a domain such as Steam's or Reddit's, `/c/name` on any server for Lemmy, and "Its own site" for every other address. A listing with [several places](#groups-in-several-places) is found under each of them, apart from its wiki. A group without any address is on no platform. Like the languages and regions, only platforms with a listing are offered.

Adult content is no reason to leave a community out.

### Second-hand listings

Some groups are known only because other communities mention them, such as private chat servers and forums that need a login. These are listed separately from measured communities.

- Each carries the label "Second-hand: we have not seen this group ourselves".
- It shows the name, the link if there is one, the topic and language as described, who mentioned it and when.
- It never shows members, activity, a status or a rank.
- It is hidden when no approved community has mentioned it for a long time.
- It becomes a normal listing, at the same address, if the site becomes readable.

A few appear below the first page of each list, on the page of a community that mentioned them, and all together at `/communities?evidence=second-hand`. The latest mention comes first. Only mentions by listed communities count, and how long they count is a private setting.

### Search

Search covers the name, summary, games and tags, by the names of tags and by their words in addresses. It works together with the filters. Every word has to match, at least with its beginning. An exact name comes first, ignoring case and accents, then other names with all the words, then the rest by how well they match. Visitors can pick another order. In scripts without spaces between words, such as Japanese, Chinese and Thai, and in Korean, any part of a name can be found, even one character. Second-hand groups are searched too, and stay in their own section.

## Finding communities

Finds come from open directories, repeated searches, suggestions and links from approved communities. Every find is saved with where it came from and checked for duplicates. Filters then drop leads that are clearly inactive or are not communities, and a person reviews the rest. Submissions by the reviewer skip the filters and go straight to a person.

Discovery is automated and improves with use. One loop looks for new groups and favors the kinds of search that have led to approved finds, while keeping some effort for untried ones. A second loop fills in missing or outdated details, guided by a completeness score. A person approves every find that passes the filters at first. Clear cases may be approved automatically later, once the sorting has proved accurate. The filters are off until they have been checked against leads reviewed by hand.

A find is named after the group, not after one of its places. Words at the end that only say which place it is are left out, such as "Forums" in "Tin Lantern Forums" or "Discord" in "Tin Lantern: Discord", from every source and from suggestions too. At least two words have to be left, because "Springfield: Discord" would otherwise be only a town. Names in scripts without spaces between words, such as Japanese, have no such limit. The reviewer can write the words again in the review queue, where the forum of a studio or a magazine needs it. Listings and waiting finds that came in before are renamed the same way, unless the reviewer typed the name. The address of a listing's page stays.

### The second look

One page is not enough to judge a lead, because it often points to an old thread or to a front page with no dates. The first look opens the lead's own page. If that doesn't show enough recent activity, at most two more pages are opened: the forum index, a list of the latest posts or comments, a page with events, or the front page. The crawler rules apply to each, including the wait between requests to one site.

A lead is dropped only for what was seen:

| Reason | What it takes |
| --- | --- |
| Too little recent activity | A list of the latest posts, or a forum index with dates, shows too little of it |
| No recent event | An event group's front page or list of events has dates, all long ago, and it has no active forum |
| No community | A website's front page was opened, and it shows no forum and no active comments |

- A lead goes to a person when its activity can't be read, when the site refuses or doesn't answer, when it moved, or when its forum is on another site. No second attempt is made.
- After one refusal, the site isn't visited for any of its other leads, also not for those planned for the same day.
- Some sources say how many people were active lately. When that is enough, the lead is kept without a visit, because many of those pages turn crawlers away. The number is saved, and the review queue shows it.
- A lead is looked at on the day that it is found, as far as the daily limit allows.
- What counts as recent and as enough is private. While one of these settings is missing, nothing is looked at or dropped.
- Looking and dropping are switched on separately. In a trial run every lead stays in the queue. The verdict is saved and shown only after the person's decision, so that it can't influence it. The review queue then shows how many good leads the filter would have lost.
- Once dropping is on, a small share of what would be dropped still goes to a person. It is picked at random and not marked.
- A dropped lead is never deleted. It keeps the reason and the date, still counts as known, and can be restored. A restored lead, one whose decision was undone, and one that someone also suggested are never dropped again.
- Of a visit, only the verdict, the number of pages and the date of the latest activity are stored.

### Directories and searches

The crawler reads directories and repeated searches under the same rules as any other site. Each combination of a source, a search phrase and a language is a lane. Unless [the loop](#the-loop) is on, the lanes tried least recently go first, and the sources take turns.

- Which sources and phrases are used is private. The code only knows kinds of source, and each kind has a reader. A new kind needs a new reader and no other change.
- A source is read only when its license, credit and terms are recorded, a person has read those terms, they allow the results to be kept, and it is switched on.
- Each source has a daily limit. It covers every request, whichever lane or page it is for, and is checked before each one.
- From each page, only the addresses and names of possible communities are kept, with the lane and the date. Links to the source's own site are left out, unless they lead to a group on a site that many share. So is anything already listed, waiting, rejected, parked or taken down.
- When another source turns up an address that is already listed, waiting, rejected or parked, only that source and the latest day are noted beside the find. A group that several directories and searches turn up is more likely to be real and active. Suggestions from visitors don't count, so nothing about visitors is kept.
- A source that fails is left alone for a while, and one that refuses for much longer. Nothing is opened on another site that it leads to, because nobody has read the terms there.
- The reviewer can also start a search on their own computer. It uses the same crawler, rules and limits on a copy of the data, and its finds are added to the review queue only when the reviewer says so.
- No general web search provider is chosen. One can be added only if its terms allow the results to be kept.

### The loop

The loop decides which lanes are read each day. Activity readings that are due always go first. All of its numbers are private, and it is off until they are set.

- A lane's score is what its finds led to for the requests it cost, in recent weeks only. Full listings and second-hand ones have a rate of their own, and each kind has its own value.
- An approval counts in the week of the find. Undoing it, or taking the listing down, takes it away again. Finds that nobody has reviewed yet count neither for nor against a lane.
- Every lane starts with the same made-up result, so that one lucky find doesn't decide much. A lane without recent results is back at that start, so an old failure is forgotten in time.
- Lanes for languages and tags with few listings score higher.
- A share of the places always goes to lanes that were never tried.
- A lane that cost a lot and led to nothing waits longer for its next turn.
- A successful lane leads to close variations: its phrase in another language, or another phrase in its language. Both come from other lanes of the same source, so nothing is searched for that a person didn't choose for that source. None are added while enough untried lanes wait.
- When the review queue holds as many finds as a person can review, no lane is read and no lead is saved. A page that didn't fit is read again later.

### Links from approved communities

On a slow schedule, the crawler opens the front pages of approved communities to see where they link to. Only listed, measured communities that weren't taken down count, and only those that a person lets the crawler visit. Leads are never followed themselves, so spam can't spread.

- A link to the community's own chat, wiki or group is attached to its listing, as [Groups in several places](#groups-in-several-places) describes. On a site that many share, such as a server of Lemmy, nothing on the page becomes a lead, because members post most of it.
- Shops, share buttons, social networks, makers of forum software, paid links and links that members posted are left out. So are the pages of single people, addresses that only lead on to another one, and pages for signing in, status, rules or contact.
- What stands below a heading such as "Sponsors", or in a part of the page with that name, is left out as well. Partners and affiliates stay, because groups that link to each other often use these words.
- When a later look finds that a link counts as no group, the lead that it brought in earlier goes, as long as nobody has worked on it and no other community links to it. A link that is only gone from the page changes nothing.
- When the filters above grow, waiting leads whose address now counts as no group, such as a shop or the page of one person, are rejected within the hour, without waiting for a later look. That is a decision like any other, so it can be undone. One that a person worked on stays.
- The rest are kept as mentions, one for each site, with every approved community that links to it and the latest day. A mention becomes a lead only when something backs it:
  - Approved communities on enough separate sites link to it. How many is private. Communities on one site count once.
  - It stands in a part of the page for partners or friends, going by its heading or its name in the page. A part for sponsors and partners together doesn't count, because nothing says which of the two a link is.
  - A directory or search turned it up too, or a visitor suggested it.
- A mention that nothing backs is no lead. It isn't opened, isn't in the review queue and takes no room there. It becomes a lead as soon as it is backed, even long after it was first seen, and counts as found on that day.
- Waiting leads that aren't backed any more leave the queue in the same way, but one that a person worked on stays. So does one from before it was noted where its link stands, until that page is looked at again.
- While the private number isn't set, every such link becomes a lead at once.
- Chat servers and other closed platforms are never opened. A lead there, or one that refuses the crawler, is marked as a possible second-hand listing, and a person decides.
- A link to a group that already has a listing, or to one of its places, counts as a mention, which keeps a second-hand group on the site.
- Nothing is saved about, or shown from, a community that was taken down.

### Groups in several places

Many groups are in more than one place, such as a forum with a Discord and a Telegram chat. They get one listing with several addresses.

- The crawler joins places only when a page of the group itself links to the other place as its own. No person has to check that. A matching name proves nothing.
- What the crawler didn't recognize, the reviewer can [join by hand](#review-queue). The crawler never undoes that.
- It has to be clear that a link leads to a place of theirs. It counts when it names the community and nobody else, when it is the only invitation on its platform and doesn't say whose it is or only calls it "our Discord" without naming anyone, or when it leads to a wiki on their own domain. The name counts without words such as "Forums" too, and so do its initials, if there are at least three. An address on a platform can name the community as well, such as `/r/name`. On a site that many share, and for a community on a Lemmy server, only a link with the full name of the community counts.
- Closed platforms are never opened, so the link has to be on another page of the group.
- A find with the address of such a place leaves the review queue by itself. Discovery and the suggestion form don't add one either. Communities that linked to it count as linking to the listing.
- When the page no longer says that a place is theirs, the listing lets go of it, and the find waits again. A place that the reviewer joined stays. A page without any link changes nothing, because it may just need scripts.
- A place belongs to one listing only. Those of a community that was taken down stay away with it.
- Links that a person corrected are never changed.
- The numbers of a listing come from one place. Members of several places are never added up.

### Missing details

The standard details are address, type, language, region, activity, summary, games, links and founding year. The completeness score is the share of points that a listing has for them. An outdated detail counts as missing. The points and time limits are private.

- The least complete listings go first. A second-hand listing is scored only on what its page can show: address, type, language, region, summary and games.
- Only the front page of a listed community is opened, under the crawler rules, and only if a person has approved it for the crawler.
- A detail is taken when the page states it clearly, and is left missing otherwise. A language needs both the page's own label and its text. The type and games come from the same reading of forum sections as the scope suggestion.
- A detail that repeatedly can't be found is left alone for a while.
- Summaries are put together from fixed sentences, tags and known details, such as "A community for strategy games on PC, in German." No text from a page is used. When neither the tags, the type nor the games say what a community is about, there is no summary.
- What a person set or corrected is never overwritten. The database checks this at the moment of writing.
- Activity comes from the regular readings, and is never looked for separately.

### Sources and credits

Every fact can be traced to its source, and each source has rules that pages follow by themselves.

- A name, address, summary, type, language, region, list of games or list of tags has its source recorded beside it. Links, mentions and the founding year have theirs too. Numbers have none, because the crawler reads them from the community's own site.
- What came with a find keeps the find's source. What the reviewer types in the review queue is the reviewer's.
- A detail from before sources were recorded counts as "source not recorded". It is shown without a credit.
- A page or list shows the credit that a source asks for, once for each source, below the facts.
- A single find can ask for more than its source does. Its notice, such as a credit or a legal line, is shown wherever the listing is, also on the front that everyone sees. Its special terms are private, for the reviewer.
- Readers take both over from a source that gives them for each entry. The reviewer can add or change them. A notice is shown in full or not at all.
- A find with special terms is never approved together with others, so that a person reads them first.
- Facts from a source that is not for display are on no page, and in no list, filter or search. A listing whose name or address came from one is left out as a whole. The database enforces this by moving such facts out of the tables that the site reads, and puts them back if the rule changes.
- A find from such a source can still be approved, with a name and details that the reviewer takes from the community's own site.

## Measuring activity

Each community's own public pages supply its numbers. Common forum software, such as Discourse, phpBB, SMF, XenForo and Invision, often shows post or member totals, and so do servers of Lemmy and Mastodon. Where there are no totals, Gangseer counts new topics from the public list of recent threads.

Crawler rules:

- Read `robots.txt` first and follow it.
- Identify the crawler honestly, with a link to a page that explains it.
- Wait at least 10 seconds between requests to one site.
- Stop at a login, a bot check or a refusal.
- Read only the pages needed for totals or recent threads.
- Check lively communities more often than quiet ones.
- Store counts and dates, never usernames.
- Try again later when a site is down or busy, and leave a site that refuses alone for much longer.
- Never follow a community to another site. Record the new address for a person to look at. A subdomain of its own site is not another site, as long as the rest of the address stays the same or was the front page.

Visiting the Gangseer website never triggers a request to a listed community. Submitting a link doesn't either: it only asks Cloudflare's name service whether the domain exists. Later, the crawler will fill in the details of a submitted link under the same rules.

## Suggestions and reports

Anyone can suggest a community at `/submit` and report a listing at `/report`. There are no accounts, and neither form asks who is sending it.

- A suggestion goes to the review queue. One that is already known, was turned down or taken down before, or has a domain that doesn't exist is refused with the reason.
- The address is enough. A suggestion by itself never makes the crawler visit. After a person has approved it, the crawler reads the site and [fills in the details](#missing-details).
- A report says what is wrong with a listing: it is wrong, gone, harmful, shows personal details, uses copied text, or something else. A note is optional.
- A report about a listing that was merged into another counts for that other one.
- A report changes nothing by itself. A person reads it, then corrects the listing, takes it down or leaves it. The site makes no promise about which or when.
- Listings are about public communities, so there is no right to be left out. A site can keep the crawler away with its `robots.txt`.
- A report is deleted with its note as soon as it is handled. When a listing is taken down, only its address is kept, so that nothing adds it again.
- Both forms refuse messages sent from other sites and have a hidden field that catches simple bots. Private limits keep a flood from filling the queue.

## Review queue

The reviewer decides about finds and reports at `/review`. There are no accounts: one private key opens it, and it is closed while no key is set.

- The reviewer never has to look anything up. A prepared find comes with the kind, language, region, tags and summary of its listing, a recommendation and the reason for it. What couldn't be worked out is left out. Finds that aren't prepared yet are listed apart, below the others.
- One press decides about a find, with the details that the page shows, and one press approves the recommended ones that are ticked. Changing the details first is possible, but never needed.
- A recommendation decides nothing by itself, and is private.
- Each find shows its address, where it came from and possible duplicates: listings, other finds and listings that were taken down at the same site, and listings and finds with the same name. Groups on a site that many share, such as Steam or a Lemmy server, are not duplicates for that alone.
- A find that was sorted shows the suggestion and the reason for it. The suggestion decides nothing.
- A find that more than its first source backs shows how: how many separate sites of approved communities link to it, and how many directories and searches found it, with the other sources and when each last did. Communities on one site count once, except on a site that many groups share. This is worked out when the page is shown and never stored as a number. For now it decides nothing and doesn't change the order, until it has been compared with decisions already made.
- A find is approved, rejected or parked as single-game. A community that was taken down can't be approved until that is undone.
- Finds that are recommended for approval are in a list of their own, at most 50 at once. Each has a box that starts ticked, and shows what its listing would say, the reason, and possible duplicates. Nothing is approved that the page didn't show.
- Below them, any other finds that are recommended for approval come first, then other prepared ones. Among each, those that several approved communities link to lead, then the oldest. Each shows who links to it and when that was last seen.
- A find with an address becomes a measured listing. One that the crawler can't open can become a second-hand listing instead, if an approved community links to it. One known only by name is always second-hand, and needs a mention by another community.
- What an approved listing says can be edited from its row on the page with decisions, or from a report about it, without undoing the approval. The listing stays on the site, with its address, numbers and visits by the crawler. What changed is then the reviewer's, so nothing overwrites it. An edit is not a decision and isn't recorded as one.
- The button to reject opens a few fixed reasons, and picking one rejects the find: not about games, tabletop or board games, a shop or company, a sponsor, a mirror, too quiet, one game only, a duplicate, or other. The last choice is for no reason, because one is never needed, and approving several finds at once doesn't ask for any. It is never free text, so no personal details end up in it. When the system rejects a find by itself, that has a reason of its own.
- The reason stands beside the decision. It stays there when the decision is undone, and rejecting the find again without a reason keeps the one that the reviewer gave before. The page about the crawler counts the reasons for each source and each search, so that a weak one shows what goes wrong. Undone decisions don't count.
- Decisions are recorded with their date and can be undone. An undone approval keeps its row, so its address and history survive.
- The page with decisions counts how often the reviewer agreed with the suggestions, so that their accuracy is known. Undone decisions and rejected finds don't count.
- When the reviewer sees that a find belongs to a community that is listed already, it can become part of that listing. Its address becomes one of the listing's places, and the find leaves the queue.
- When two listings are the same community, one can be merged into the other. The other keeps its own details and numbers, and gains the address, links, tags and mentions of the first. The first leaves the site. Its page leads to the other one, for visitors and search engines alike, also when that one is merged again later.
- Both can be undone, which takes out only what the listing gained by it. A listing with a waiting report can't be merged until the report is handled.
- Finds that the filter left out are on a page of their own, with the reason and a button to restore each. The same page compares the filter with the decisions.
- The page about the crawler shows what each day of crawling and each search cost and found, the state of every source, why the finds of each source and search were rejected, and which communities can't be read and why. A day opens to its finds and what became of them. It is all worked out from what is stored anyway. It doesn't show what the filter made of a find that still waits.
- Approving a find as a measured listing also lets the crawler visit it, and the button says so. The exceptions are sites that refused the crawler before and platforms that are never opened, such as chat servers. Parking or approving as second-hand never lets it visit. Undoing the approval stops the visits.

## Calculated signals

| Signal | Meaning |
| --- | --- |
| Posts per day | How busy it is |
| Freshness | Time since the latest post |
| Intensity | Posts compared with the number of members |
| Steadiness | In how many of the last eight full weeks there were new posts |
| Trend | Posts in the latest four weeks compared with the four before |
| Reach | How many listed communities link to it |

A status label sums these up:

| Status | Meaning |
| --- | --- |
| Growing | Clearly more posts in the latest four weeks than in the four before |
| Steady | Not growing, with new posts in enough of the last eight weeks |
| Quiet | New posts in fewer weeks than that |
| Dormant | No new post for a long time |
| Archived | No new post for so long that it is probably only there to read |

- Lists show how many posts there were in how many days. That is the count of the site itself where it has one for about a month, and otherwise the growth of its post total between our readings. It is never projected to a longer time.
- A signal is left out until there are enough readings, close enough together, to show it. Nor is it shown when deleted posts made the total fall during the time it covers.
- A listing shows no status until one is known. None is known when the latest check is too old, when a private threshold is missing, or when the readings fit more than one.
- The latest visible post isn't trusted when the total rose after it, because the total also counts hidden sections.
- Signals are worked out when a page is built. The code that does so is in `src/communities/signals.ts` and doesn't read the database.

### Leaderboards

Leaderboards rank activity, not raw size, so small, lively groups can do well. They are off, with no pages and no links to them, until all of their private settings exist.

| Board | Ranks by | Who can be on it |
| --- | --- | --- |
| Liveliest | Posts a day, intensity and steadiness together | Growing or steady, with some recent posts |
| Hidden gems | Intensity and steadiness together | The same, if it is small and few listed communities link to it |
| Growing | Posts in the latest four weeks compared with the four before | Only the status growing. Growth from very few posts counts for less. |
| Longest running | Founding year, oldest first | In use, and checked recently |

- Only measured communities that are on the public list are ranked.
- Unknown is never zero. A community that lacks a number that counts for a board is not on that board.
- A board can be limited to one language or one tag, but not both.
- The method page explains each board, and each rank links there. It holds no community data. The exact weights stay private to make the boards harder to game, so the boards show the numbers behind a rank but never the score.
- A board with too few communities to rank says so, and names none of them. A limit that leaves too few isn't offered.
- Ranks are worked out once a day, during the crawler's regular calls, and visit no site. Working them out for each page would read most of the history every time. Ranks that are more than two days old are not shown.

Unusual changes are held for review:

- A week with far more posts than a usual week before it keeps a community off the first three boards. An earlier founding year than before, read from its own site, keeps it off the last one. The first year that we learn has nothing to be compared with, so it isn't held.
- If the readings can't show whether there was such a week, the community isn't on the first three boards either.
- The reviewer decides at `/review/boards`. A change that is real lets the community back, and later weeks are compared with it. One that isn't keeps it off for as long as the numbers include the change.
- A change that nobody decided about is dropped once the numbers no longer include it. Decisions are kept with their date, and can be undone while they still matter.
- Being held changes nothing else on the site, and no public page says that a certain community is held.

Boards must not become a way to copy the list. Their ranks are behind the [visitor check](#visitor-check), and use as much of a pass as a page of the list. A board never shows more than one page of the list would, has no further pages, and never combines a language with a tag.

## Product requirements

| Feature | Done when |
| --- | --- |
| Community list | Filters combine, live in the address, and return in under 500 ms with 10,000 communities |
| Search | Searching for an exact name returns that community first |
| Community page | Every number shows its source and age |
| Submission | Duplicates and dead links are rejected with a reason |
| Review queue | Nothing submitted or discovered appears before it is reviewed |
| Reports | A report changes nothing until a person has read it, and a listing that was taken down is not added again by discovery |
| Badge | It shows one word and no numbers, links to the community's page, and does not follow the visitors of the site it is on |
| Leaderboards | Each rank links to an explanation of what the board measures, and an unusual change is held until a person decides |

Pages are built on the server and meet WCAG 2.2 AA. The tests check every kind of page with axe-core and the contrast of both themes, and after a big change to a page, the tasks on it are tried in a browser with the keyboard only and at the size of a phone. The list is shown as rows or as cards, and each visitor's choice stays on their device. The tags beside it stay on the screen and can be closed. The list is at `/communities` and each community has a page at `/communities/` and its number, apart from the home page, because the home page is open to crawlers and those are not. Cloudflare caches each community page and each combination of filters for ten minutes, behind the visitor check.

## Architecture

Gangseer is written in TypeScript and runs on Cloudflare.

| Part | Runs on | Job |
| --- | --- | --- |
| Website | Workers | Builds pages from the database |
| Crawler | Durable Objects with timers | Spaces out requests to each site, takes readings, and works out the leaderboards |
| Visitor check | Turnstile and Durable Objects | Keeps bots off the pages with community data |
| Database | D1 | Communities, readings and private configuration |
| Test | GitHub Actions | Checks changes |
| Build and deploy | Cloudflare Workers Builds | Deploys the main branch |

The crawler and data jobs never run on GitHub Actions. [GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions) limit Actions to work on the software itself.

## Data model

| Table | Holds |
| --- | --- |
| `communities` | One row per listing: address, name, summary, type, language, region, founding year, status, evidence (measured or second-hand) and current numbers |
| `community_links` | The other places of a community, such as its chat or wiki, with the cleaned-up address of each |
| `mentions` | Which community mentioned a group, how, and when. The only evidence for a second-hand listing. |
| `games`, `community_games` | Which games a community covers |
| `tags`, `old_tags` | The tags that a community can have, in groups, and which tag an older one was merged into |
| `community_tags` | Which community has which tags |
| `tag_visits` | How often the list of each tag was opened, by day |
| `community_search` | The full-text index of names, summaries, games and tags |
| `history` | One small row of whole numbers per reading |
| `candidates` | Finds waiting for review, where each came from, which lane found it, which other sources found it later and when, the suggested scope and why, how many active people its source counted, why it couldn't be opened, whether it is only a link that nothing backs yet, and the decision |
| `lead_mentions` | Which approved communities link to a waiting find, when that was last seen, and whether the page calls it a partner or friend. Copied into `mentions` when it is approved or parked. |
| `link_looks` | When the links of each community were last looked at |
| `looks` | What the filter made of each find that was looked at: the verdict, the reason, and whether it left the queue or came back |
| `find_tags` | The tags that a find got by itself, and which signs each goes by. Never text from a page. |
| `prepared_finds` | What was worked out about a find before the reviewer sees it: the details of its listing, a recommendation and why |
| `joins` | Which finds and listings the reviewer made part of another listing and when, with what that listing gained, so that undoing takes out only that. Undone ones included. |
| `decisions` | What was decided in the review queue and when, undone decisions included, what the sorting had suggested, and why a find was rejected |
| `discovery_sources` | How discovery reads a source: the reader, the address, the limits, whether its results may be kept, and the latest problem |
| `lanes` | Each combination of source, search phrase and language that discovery can use, the tag it is meant for, the lane it is a variation of, and how far it has got |
| `lane_weeks` | What each lane cost and produced, in one row per week |
| `detail_status` | When each detail of a community was last looked for and confirmed, and whether a person corrected it. Never written at an activity reading. |
| `checks` | Which communities the crawler may visit, how often, and what went wrong last time |
| `crawl_days` | How each day of crawling went |
| `board_numbers` | What the leaderboards rank by, worked out once a day, and which unusual changes it includes. One row per community. |
| `board_holds` | Unusual changes that keep a community off some leaderboards, and what was decided about them |
| `settings` | Private configuration |
| `sources` | License, credit and resale rules for each source of data, whether its facts may be displayed, and its terms |
| `detail_sources` | Which source each detail of a community came from. Written when the detail is set, never at an activity reading. |
| `removals` | The addresses of listings that were taken down, so that they are not added again |
| `reports` | What visitors say is wrong with a listing, until a person has handled it |

Storage rules:

- Text and numbers only. No images, icons, videos, page copies or post text.
- Summaries are at most 300 characters.
- Trends are calculated from history when needed. Only the numbers for the leaderboards are stored, and replaced each day.
- A unique index on the cleaned-up address prevents duplicates.
- Numbers identify rows inside the database only. A page has the name of its listing in its address, such as `/communities/tin-lantern`, and a second one with that name adds its site. The name in the address stays when the listing is renamed. An address with a number, from before, leads to the one with the name.
- Values that change at every reading are not indexed, and a check that finds nothing new only updates the time of the check.
- Daily readings are thinned to weekly ones as they age.

## Open code, private data

| Public, in this repository | Private, never in this repository |
| --- | --- |
| Website and crawler code | Community data and history |
| Database structure | Seed lists, source lists and search phrases |
| The general method | Scoring weights, thresholds and discovery scores |
| Tests with made-up communities | Spam and sorting rules, and traffic limits |
| Build and deploy steps | Keys and passwords |

Private settings live in D1. Keys live in Cloudflare, never in GitHub.

Safeguards:

- Secret scanning and push protection stay on.
- A check fails the build when a data file, database or export is added, when a migration adds rows, or when a test uses an address on a real domain.
- Security problems are reported privately, as [SECURITY.md](../SECURITY.md) explains.
- Actions never reads the live data, because workflow logs here are public.
- Changes from outside contributors are tested without access to keys.
- Only the main branch can deploy.

## Crawlers and scraping

Scraping can be slowed but not fully prevented, so the site limits what is open to automated visitors.

| Open to everyone, crawlers included | Behind the visitor check |
| --- | --- |
| Home, about, method and crawler pages, the data terms and the privacy notice | What the list, its filters and search show |
| Introductions to each genre, type and language | What the page of a community says: its summary, link, language, tags, numbers and signals |
| Pages to suggest a community or report a listing | The ranks on the leaderboards |
| The address of every page, and the name of each community | |
| The ten tags with the most listings, in order, without their numbers | |

- Pages and addresses are open, and data is not. Search engines can find the page of every community, but see only its name there.
- A page with community data has a front, which everyone gets before the visitor check: what the page is, for a community its name, and the check. `src/fronts.ts` decides what is on it. Where the source of a name asks for credit, the front has that too.
- A front never says what a community is about: no summary, tags, games or type, also not in its title or description. It should be found by the name of the community, not by words for its topics.
- The same page comes to every visitor without a pass. Crawlers get nothing that people don't see, search engines included.
- The site map lists every open page and the page of each community. So the names of all listings can be copied. The rest of the data can't be, except as slowly as the check allows.
- `robots.txt` closes only badges and the review area, which hold nothing to find.
- While the visitor check is off, the pages of communities show their data to everyone. They then ask search engines not to list them, and the site map leaves them out.
- The pages in `src/open/` hold no community names, counts or rankings. None of them reads the database, apart from the home page, which counts the biggest tags and reads nothing else.
- Every page with community data is at or below `/communities`. The visitor check covers those addresses, so that data must never be served anywhere else. There are two exceptions: the review queue, which needs its key, and the one word on a [badge](#badges).
- There is no public data file and no open data API.

### Visitor check

1. A visitor without a pass sees the front of the page, with a short check by [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) in place of the data. Most people don't have to do anything.
2. Passing it gives them a pass in a signed cookie, and the page opens. A pass is good for a number of pages and hours. A list or a leaderboard uses more of it than a community page, because it shows many communities at once.
3. When the pass is used up or over, the check appears again.
4. Each address has a daily allowance, which is handed out in passes. After that its passes are smaller, so checks come more often. Nobody is locked out, because a school or a phone network can share one address.
5. Someone who can't pass the check, for example without JavaScript, can open the page without it, with no script and no cookie. Each address has a small daily allowance for this, counted in the same way. Bots can use it as well, so it stays small.

A list also stops after a number of pages, and adding a filter shows others. All of these numbers are private.

Addresses are counted under a scrambled name that changes every day, and each count is deleted at the end of the day (UTC).

### Badges

A badge is a small picture that links to the page of a measured, listed community. Anyone can copy its code from that page, because communities can't be claimed. A picture on another site can't pass the visitor check, so it is served at `/badge/` without it, and shows as little as possible:

- It says "Gangseer" and one word: "Growing", "Active" for the status steady, or "Listed" for everything else. Quiet, dormant, archived and no status all look the same, so it never calls a place inactive. It never has a name or a number.
- Its address holds the community's name, as in the address of its page, and a code that can't be guessed. The code is signed with the secret key of the visitor check, so nothing new is stored. Without the code, anyone could go through the names in the site map. Badges copied when addresses still held numbers keep working.
- A wrong code gets a picture with only "Gangseer", without reading the database. A right one gets the same picture, with the same headers, once the community is hidden, removed or second-hand. Trying addresses therefore never shows how a community is doing.
- Someone who opened a community's page can keep asking for its badge without the check, and so follow that one word. That is what the badge is for.
- The badge of a listing that was merged into another keeps its address, and shows the word of that other one.
- The link goes to the community's page, which has the visitor check as usual.
- Our cache keeps the word for 12 hours and a browser keeps the picture for 12 more. A badge can therefore be up to a day behind, also after a listing was taken down.
- It has no cookies and no scripts, and nobody counts who loads it. The code asks browsers not to send the address of the page around it. Cloudflare's log of each request is turned off for it, as for every other address, and the privacy notice says so.
- `robots.txt` closes `/badge` to crawlers.

## Terms and privacy

The community data has its own terms at `/terms`, apart from the code's license. Anyone may look, link, and share or quote a few listings with credit. Copying in bulk, getting around the visitor check, republishing the list and training AI on it need written permission. The terms of each source of data apply as well.

The privacy notice at `/privacy` says what the site keeps about visitors, suggestions, reports and visits to the lists of tags, and who else handles it. It has to change in the same pull request as any change to what is stored, logged or sent to another service. Both are linked from every page.

## Open questions

- Which languages matter most after English?
- Can the timer-driven crawler stay within Cloudflare's free plan when reading real pages?
