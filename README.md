# Gangseer

Gangseer finds and tracks online gaming communities that the big platforms overlook: genre and retro forums, regional and language groups, web-game communities, clans and LAN groups. It will offer a free website where you can filter, sort and search them, with activity figures calculated from public counts.

**Status:** early development. The community list works with made-up data, and nothing is online yet. To run it, see [Setup](docs/setup.md#local-development). The work is tracked in [milestones](https://github.com/andymagill/gangseer/milestones) and [issues](https://github.com/andymagill/gangseer/issues).

## How it works

1. **Find.** Gangseer collects links to communities from open directories, searches, owner submissions and other communities.
2. **Review.** A person approves each find before it is listed.
3. **Measure.** A slow, polite crawler reads public totals, such as post and member counts, on a schedule.
4. **Show.** The website shows each community's details, with the source and age of every number.

Gangseer stores counts, dates and short summaries. It does not store messages, usernames, member lists or images.

## What is in this repository

The code is public and the data is not. Community data, source lists, scoring weights, spam rules and keys never belong here, including in issues, logs and test files. Tests use made-up communities. The [specification](docs/spec.md#open-code-private-data) has the full list.

## Documents

- [Specification](docs/spec.md): what Gangseer does and how it is built
- [Setup](docs/setup.md): accounts, repository settings and local development
- [Style guide](docs/style-guide.md): how Gangseer looks, with the street art and how to rebuild it
- [Reading forum totals](docs/forum-totals.md): where common forum software shows its public totals
- [Credits](CREDITS.md): who made the art, and its terms

## License

No license has been chosen yet. Until one is added, the code is publicly visible but no permission is given to reuse it. The license will cover the code only, and the data will have separate terms.
