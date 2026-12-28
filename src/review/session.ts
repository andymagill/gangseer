/**
 * Signing in to the review queue. There is one key, REVIEW_KEY, which only the reviewer knows. It is
 * a secret in Cloudflare. It isn't declared in cloudflare.config.ts, because a declared secret has
 * to exist before every deployment. Without it, nobody can sign in.
 */
export interface ReviewEnv {
	DB: D1Database;
	REVIEW_KEY?: string;
}

const shortestKey = 32;
const sessionSeconds = 7 * 86_400;

// Browsers only accept a cookie with this prefix over HTTPS and for this exact host, so no other
// site can plant one.
const cookieName = "__Host-review";

const encoder = new TextEncoder();

/** The key, or nothing when it is missing or short enough to guess. Then the queue stays shut. */
export function readKey(env: ReviewEnv): string | undefined {
	const key = env.REVIEW_KEY?.trim() ?? "";
	return key.length >= shortestKey ? key : undefined;
}

/** Takes the same time however much of the key is right. Digests also hide its length. */
export async function isRightKey(typed: string, key: string): Promise<boolean> {
	const [a, b] = await Promise.all(
		[typed.trim(), key].map((text) => crypto.subtle.digest("SHA-256", encoder.encode(text))),
	);
	return a !== undefined && b !== undefined && crypto.subtle.timingSafeEqual(a, b);
}

/** Made from the key, so that a new key signs everyone out. */
async function signingKey(key: string): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey("raw", encoder.encode(key), "HKDF", false, [
		"deriveKey",
	]);
	return crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: new Uint8Array(),
			info: encoder.encode("gangseer review session"),
		},
		base,
		{ name: "HMAC", hash: "SHA-256", length: 256 },
		false,
		["sign", "verify"],
	);
}

function cookie(value: string, seconds: number): string {
	return `${cookieName}=${value}; Max-Age=${seconds}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

/** A cookie that holds only the time it stops working, signed. Times are in Unix seconds. */
export async function sessionCookie(key: string, now: number): Promise<string> {
	const expires = String(now + sessionSeconds);
	const signature = await crypto.subtle.sign(
		"HMAC",
		await signingKey(key),
		encoder.encode(expires),
	);
	const hex = [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0"));
	return cookie(`${expires}.${hex.join("")}`, sessionSeconds);
}

export const endedCookie = cookie("", 0);

export async function isSignedIn(request: Request, key: string, now: number): Promise<boolean> {
	const value = (request.headers.get("Cookie") ?? "")
		.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(`${cookieName}=`))
		?.slice(cookieName.length + 1);
	const [, expires, hex] = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(value ?? "") ?? [];
	if (expires === undefined || hex === undefined) {
		return false;
	}
	const signature = Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
	const isOurs = await crypto.subtle.verify(
		"HMAC",
		await signingKey(key),
		signature,
		encoder.encode(expires),
	);
	return isOurs && Number(expires) > now;
}
