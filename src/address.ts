/** Added to links to follow visitors around. They never change which page opens. */
const trackingParameters =
	/^(utm_.*|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|twclid|igshid|igsh|mc_cid|mc_eid|_ga|_gl|ref_src|sid|phpsessid|jsessionid)$/i;

/**
 * The form of an address that is compared to find duplicates, such as "forum.example/retro".
 * Two addresses that open the same page should give the same key. Returns undefined for anything
 * that isn't a web address.
 *
 * The path stays, because communities on a shared host differ only in their path.
 */
export function addressKey(address: string): string | undefined {
	const url = parseAddress(address);
	if (url === undefined) {
		return undefined;
	}
	const parameters = [...url.searchParams]
		.flatMap(([name, value]) =>
			trackingParameters.test(name) ? [] : [new URLSearchParams([[name, value]]).toString()],
		)
		.toSorted();
	const path = url.pathname
		.replaceAll(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase())
		.replaceAll(/\/{2,}/g, "/")
		.replace(parameters.length === 0 ? /\/(index|default)\.(php|html?|aspx?)$/i : /$^/, "/")
		.replace(/\/$/, "");
	const query = parameters.length === 0 ? "" : `?${parameters.join("&")}`;
	return siteOf(url) + path + query;
}

/** Reads what a person might type or a page might link to. "forum.example" counts as https. */
export function parseAddress(address: string): URL | undefined {
	const text = address.trim();
	const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
	return url !== null &&
		(url.protocol === "https:" || url.protocol === "http:") &&
		url.hostname !== "" &&
		// Something like "mailto:name@site.example" would otherwise count as a user name.
		url.username === ""
		? url
		: undefined;
}

/** The address without what was added to it to follow visitors around. */
export function withoutTracking(url: URL): string {
	const clean = new URL(url);
	for (const name of new Set(url.searchParams.keys())) {
		if (trackingParameters.test(name)) {
			clean.searchParams.delete(name);
		}
	}
	return clean.href;
}

/** The host name that identifies a site. "www." and a dot at the end make no difference. */
export function siteOf(url: URL): string {
	const host = url.hostname.replace(/\.$/, "").replace(/^www\.(?=[^.]+\.)/, "");
	return url.port === "" ? host : `${host}:${url.port}`;
}

/**
 * Whether a redirect leads to a subdomain of the same site, such as from "tin.example/forum" to
 * "forum.tin.example/forum". Only the owner of a site can set up its subdomains. The path must
 * stay, unless it was the front page: a host of many communities may send visitors of one that is
 * gone to its own help forum.
 */
export function isOwnSubdomain(from: URL, to: URL): boolean {
	return (
		siteOf(to).endsWith(`.${siteOf(from)}`) &&
		(from.pathname === "/" || from.pathname + from.search === to.pathname + to.search)
	);
}

/**
 * Whether the crawler may open an address at all. Cloudflare also refuses names that lead to a
 * private network, which can't be seen from the address.
 */
export function isPublicAddress(url: URL): boolean {
	const host = url.hostname.replace(/\.$/, "");
	return (
		(url.protocol === "https:" || url.protocol === "http:") &&
		url.username === "" &&
		url.password === "" &&
		url.port === "" &&
		// Refuses every IP address. The URL parser turns forms such as 0x7f.1 into 127.0.0.1.
		!/^[\d.]+$/.test(host) &&
		!host.startsWith("[") &&
		host.includes(".") &&
		!/\.(localhost|local|internal|intranet|lan|home|corp|private|arpa|onion)$/.test(host)
	);
}
