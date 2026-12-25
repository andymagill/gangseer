import { DurableObject } from "cloudflare:workers";

/**
 * Counts what was used of one allowance, for one pass or for one visitor's address on one day.
 * It deletes its count when the allowance ends.
 */
export class Allowance extends DurableObject<Env> {
	/** Takes the amount and says yes, or takes nothing when it is more than what is left. */
	async take(amount: number, allowance: number, endsAt: number): Promise<boolean> {
		const used = this.ctx.storage.kv.get<number>("used") ?? 0;
		if (used + amount > allowance) {
			return false;
		}
		this.ctx.storage.kv.put("used", used + amount);
		if (used === 0) {
			await this.ctx.storage.setAlarm(endsAt);
		}
		return true;
	}

	override async alarm(): Promise<void> {
		await this.ctx.storage.deleteAll();
	}
}
