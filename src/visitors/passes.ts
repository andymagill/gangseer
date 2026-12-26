/**
 * What a visitor gets for passing the check. The cookie holds the whole pass, signed, so nothing
 * is stored for a visitor who has no valid one.
 */
export interface Pass {
	id: string;
	/** What it can be used for before another check. A community page costs 1. */
	allowance: number;
	/** In milliseconds. */
	endsAt: number;
}

// Browsers only accept this prefix on a secure cookie for exactly this host.
const cookieName = "__Host-pass";

const encoder = new TextEncoder();

function importKey(secretKey: string): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		"raw",
		encoder.encode(secretKey),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign", "verify"],
	);
}

/** Every use starts its text with a word of its own, so that no signature works for another. */
export async function sign(text: string, secretKey: string): Promise<string> {
	const signature = await crypto.subtle.sign(
		"HMAC",
		await importKey(secretKey),
		encoder.encode(text),
	);
	return new Uint8Array(signature).toHex();
}

function signedText(id: string, allowance: string, endsAt: string): string {
	return `pass:${id}.${allowance}.${endsAt}`;
}

export async function passCookie(pass: Pass, secretKey: string): Promise<string> {
	const { id, allowance, endsAt } = pass;
	const signature = await sign(signedText(id, String(allowance), String(endsAt)), secretKey);
	const seconds = Math.floor((endsAt - Date.now()) / 1000);
	return `${cookieName}=${id}.${allowance}.${endsAt}.${signature}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
}

/** The visitor's pass, unless it is missing, changed or over. */
export async function readPass(request: Request, secretKey: string): Promise<Pass | undefined> {
	const cookies = request.headers.get("Cookie") ?? "";
	const parts = new RegExp(
		`(?:^|; )${cookieName}=([0-9a-f-]{36})\\.(\\d{1,15})\\.(\\d{1,15})\\.([0-9a-f]{64})(?:;|$)`,
	).exec(cookies);
	const [, id = "", allowance = "", endsAt = "", signature = ""] = parts ?? [];
	if (parts === null || Number(endsAt) <= Date.now()) {
		return undefined;
	}
	const valid = await crypto.subtle.verify(
		"HMAC",
		await importKey(secretKey),
		Uint8Array.fromHex(signature),
		encoder.encode(signedText(id, allowance, endsAt)),
	);
	return valid ? { id, allowance: Number(allowance), endsAt: Number(endsAt) } : undefined;
}

/** One household or phone usually has a whole /64 block of IPv6 addresses, so it counts as one. */
export function networkOf(address: string): string {
	if (!address.includes(":")) {
		return address;
	}
	const [start = "", end] = address.toLowerCase().split("::");
	const groups = start.split(":");
	if (end !== undefined) {
		const known = (start === "" ? 0 : groups.length) + (end === "" ? 0 : end.split(":").length);
		const zeros = Array.from({ length: Math.max(0, 8 - known) }, () => "0");
		groups.splice(start === "" ? 0 : groups.length, start === "" ? 1 : 0, ...zeros);
		groups.push(...end.split(":"));
	}
	return groups
		.slice(0, 4)
		.map((group) => group.replace(/^0+(?=.)/, ""))
		.join(":");
}

/** A name for an address that can't be turned back into it and is different every day. */
export function scrambledAddress(address: string, day: number, secretKey: string): Promise<string> {
	return sign(`address:${day}:${networkOf(address)}`, secretKey);
}
