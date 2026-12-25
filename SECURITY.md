# Security policy

## Report a problem privately

Use [GitHub's private vulnerability reporting](https://github.com/andymagill/gangseer/security/advisories/new). You need a GitHub account, and only the maintainers can see the report. Please don't open a public issue or pull request for a security problem.

Include what you can of the following:

- What the problem is, and what someone could do with it
- The page, file or commit it affects
- The steps to reproduce it, or a small example
- Whether anyone else knows about it

Leave out personal details and community data beyond what is needed to show the problem.

## What is in scope

- The code in this repository, on the `main` branch
- The website at <https://gangseer.andymagill.workers.dev>
- The crawler, such as a way to make it visit an address it shouldn't or ignore its own limits
- A key, or data that should be private, in this repository, its history or its workflow logs

These are out of scope:

- The communities that Gangseer lists or links to. Report a problem with one of those to the people who run it.
- Cloudflare, GitHub and other services that the project uses, unless the problem is how Gangseer uses them

To ask for a listing to be removed, use the [removal form](https://gangseer.andymagill.workers.dev/remove) instead. For an ordinary bug, [open an issue](https://github.com/andymagill/gangseer/issues).

## While testing

Test on a [local copy](docs/setup.md#local-development) where you can. It needs no account and uses made-up communities. On the live website, don't slow it down, flood its forms, or read or change more data than you need to show the problem.

There is no bounty.
