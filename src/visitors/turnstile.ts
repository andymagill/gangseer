const verifyAddress = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type Verdict = "passed" | "failed" | "unavailable";

/** Asks Cloudflare whether the visitor's browser passed the check. Each token works once. */
export async function verifyToken(
	token: string,
	secretKey: string,
	visitorAddress: string | null,
): Promise<Verdict> {
	try {
		const response = await fetch(verifyAddress, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				secret: secretKey,
				response: token,
				remoteip: visitorAddress ?? undefined,
			}),
			signal: AbortSignal.timeout(10_000),
		});
		const result = await response.json<{ success: boolean; "error-codes"?: Array<string> }>();
		if (result.success) {
			return "passed";
		}
		const codes = result["error-codes"] ?? [];
		if (codes.some((code) => code === "internal-error" || code.endsWith("-input-secret"))) {
			console.error("Turnstile could not check a visitor", codes);
			return "unavailable";
		}
		return "failed";
	} catch (error) {
		console.error("Turnstile could not be reached", error);
		return "unavailable";
	}
}
