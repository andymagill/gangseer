# Gangseer

Gangseer finds and tracks online gaming communities that the big platforms overlook: genre and retro forums, regional and language groups, web-game communities, clans and LAN groups. It will offer a free website where you can filter, sort and search them, with activity figures calculated from public counts.

**Status:** early development. The site is [online](https://gangseer.andymagill.workers.dev) and lists its first few communities. The crawler is in a small trial. To run it, see [Setup](docs/setup.md#local-development). The work is tracked in [milestones](https://github.com/andymagill/gangseer/milestones) and [issues](https://github.com/andymagill/gangseer/issues).

## How it works

1. **Find.** Gangseer collects links to communities from open directories, searches, suggestions and other communities.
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

The code is licensed under the [Apache License 2.0](LICENSE).

The license does not cover:

- **Community data.** It is not in this repository, and it has [its own terms](https://gangseer.andymagill.workers.dev/terms). The [privacy notice](https://gangseer.andymagill.workers.dev/privacy) says what the site keeps about visitors.
- **The logo and the drawn art**, including the scripts in `art/` that draw it. They are all rights reserved. The [credits](CREDITS.md) list who made each picture, font and sprite, and its terms.
- **The sound of the rain**, `assets/street/rain.mp3`. It is under the [Soundza Standard License](https://soundza.com/license), and you may only use it as part of Gangseer, not by itself or in another project.
- **The Gangseer name.** The license gives no right to use it, as section 6 of the license says.
