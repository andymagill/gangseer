import { isPublicAddress } from "../address.ts";

/** Sent with every request, so that a site's owner can see who is asking and what for. */
export const userAgent = "Gangseer/1.0 (+https://gangseer.andymagill.workers.dev/crawler)";

/** Why a check stopped. Stored with the community, so that a person can see it. */
export type Problem =
	// The site refuses crawlers, or asks visitors to prove something first.
	| "robots"
	| "login"
	| "bot-check"
	| "refused"
	// The address can't be used.
	| "private-address"
	| "too-many-redirects"
	| "moved"
	// The site didn't answer properly, which may pass.
	| "not-found"
	| "busy"
	| "server-error"
	| "unreachable"
	| "timeout"
	| "crashed"
	// The page can't be read.
	| "too-large"
	| "wrong-type"
	| "unknown-software"
	| "no-numbers";

export interface Page {
	url: URL;
	type: string;
	text: string;
}

export type FetchResult = { bytes: number } & (
	| { kind: "page"; page: Page }
	| { kind: "redirect"; to: URL }
	| { kind: "problem"; problem: Problem }
);

export interface FetchLimits {
	timeoutSeconds: number;
	maxKilobytes: number;
}

const loginAddress =
	/\/(log-?in|sign-?in|sso)(\/|\.\w+|$)|[?&;]((mode|action|do)=(login|signin))(&|;|$)/i;

export function isLoginAddress(url: URL): boolean {
	return loginAddress.test(url.pathname + url.search);
}

/** Titles of the pages that common bot checks show in place of the real one. */
const botCheckTitle =
	/<title[^>]*>\s*(just a moment|attention required|checking your browser|making sure you.{1,8}re not a bot|ddos-guard|access denied|one moment, please|robot challenge|security check|verifying|please wait)/i;

function problemWithStatus(response: Response): Problem | undefined {
	const { status } = response;
	if (response.headers.get("cf-mitigated") === "challenge") {
		return "bot-check";
	}
	if (status === 401 || status === 407) {
		return "login";
	}
	if (status === 404 || status === 410) {
		return "not-found";
	}
	if (status === 429 || status === 503) {
		return "busy";
	}
	// Cloudflare's own answer for a name that doesn't exist or leads to a private network.
	if (status === 530) {
		return "unreachable";
	}
	if (status >= 500) {
		return "server-error";
	}
	return status === 200 ? undefined : "refused";
}

/** Reads the body, or returns undefined as soon as it is over the limit. */
async function readBody(response: Response, maxBytes: number): Promise<Uint8Array | undefined> {
	const chunks: Array<Uint8Array> = [];
	let size = 0;
	const stream: ReadableStream<Uint8Array> | null = response.body;
	for await (const chunk of stream ?? []) {
		size += chunk.length;
		if (size > maxBytes) {
			// Leaving the loop also cancels the download.
			return undefined;
		}
		chunks.push(chunk);
	}
	const body = new Uint8Array(size);
	let position = 0;
	for (const chunk of chunks) {
		body.set(chunk, position);
		position += chunk.length;
	}
	return body;
}

function decode(body: Uint8Array, contentType: string): string {
	const start = new TextDecoder().decode(body.subarray(0, 1024));
	const charset =
		/charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
		/<meta[^>]+charset=["']?([\w-]+)/i.exec(start)?.[1] ??
		"utf8";
	try {
		return new TextDecoder(charset).decode(body);
	} catch {
		return new TextDecoder().decode(body);
	}
}

async function request(url: URL, limits: FetchLimits): Promise<FetchResult> {
	const response = await fetch(url, {
		redirect: "manual",
		signal: AbortSignal.timeout(limits.timeoutSeconds * 1000),
		headers: {
			"User-Agent": userAgent,
			Accept: "text/html,application/json,application/atom+xml,application/rss+xml;q=0.9,*/*;q=0.5",
		},
	});
	const location = response.headers.get("Location");
	if (response.status >= 300 && response.status < 400 && location !== null) {
		await response.body?.cancel();
		const to = URL.parse(location, url);
		return to === null
			? { kind: "problem", problem: "server-error", bytes: 0 }
			: { kind: "redirect", to, bytes: 0 };
	}
	const problem = problemWithStatus(response);
	if (problem !== undefined) {
		await response.body?.cancel();
		return { kind: "problem", problem, bytes: 0 };
	}
	const type = response.headers.get("Content-Type") ?? "";
	if (type !== "" && !/text|html|json|xml/i.test(type)) {
		await response.body?.cancel();
		return { kind: "problem", problem: "wrong-type", bytes: 0 };
	}
	const maxBytes = limits.maxKilobytes * 1000;
	const body = await readBody(response, maxBytes);
	if (body === undefined) {
		return { kind: "problem", problem: "too-large", bytes: maxBytes };
	}
	const text = decode(body, type);
	return botCheckTitle.test(text.slice(0, 5000))
		? { kind: "problem", problem: "bot-check", bytes: body.length }
		: { kind: "page", page: { url, type, text }, bytes: body.length };
}

/**
 * Sends one request. Redirects are returned and not followed, because the next request has to wait
 * its turn and the new address may have other rules. Only the crawler in crawler.ts may call this:
 * it is what checks robots.txt and spaces out the requests.
 */
export async function fetchPage(url: URL, limits: FetchLimits): Promise<FetchResult> {
	if (!isPublicAddress(url)) {
		return { kind: "problem", problem: "private-address", bytes: 0 };
	}
	try {
		return await request(url, limits);
	} catch (error) {
		const timedOut = error instanceof Error && error.name === "TimeoutError";
		return { kind: "problem", problem: timedOut ? "timeout" : "unreachable", bytes: 0 };
	}
}
