/** Placeholder home page, until the community list is built. */
export const homePage = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Gangseer finds and tracks online gaming communities that the big platforms overlook.">
<title>Gangseer</title>
<style>
:root {
	color-scheme: light dark;
	--page: light-dark(#4b4c55, #17151d);
	--panel: light-dark(#e9e8e6, #2b2833);
	--outline: light-dark(#1a171f, #08070b);
	--text: light-dark(#1a171f, #fbf5ea);
}
body {
	margin: 0;
	padding: 1rem;
	min-height: 100vh;
	box-sizing: border-box;
	display: grid;
	place-items: center;
	background: var(--page);
	color: var(--text);
	font: 1.125rem/1.6 system-ui, sans-serif;
}
main {
	max-width: 34rem;
	padding: 1.5rem 2rem;
	background: var(--panel);
	border: 3px solid var(--outline);
}
h1 {
	margin: 0;
	line-height: 1.2;
}
</style>
</head>
<body>
<main>
<h1>Gangseer</h1>
<p>Gangseer finds and tracks online gaming communities that the big platforms overlook: genre and retro forums, regional and language groups, web-game communities, clans and LAN groups.</p>
<p>The site is being built. There is nothing to browse yet.</p>
</main>
</body>
</html>
`;
