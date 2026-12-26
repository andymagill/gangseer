// When the street may be heard, and from where. It makes no sound itself, so the tests can run it.

/** The part of the street that is on the screen, in the pixels of the street picture. */
export interface View {
	left: number;
	width: number;
}

/** From -1, left, to 1, right. It never leaves one ear silent. */
export function panAt(x: number, { left, width }: View): number {
	return Math.max(-1, Math.min(1, ((x - left) / width) * 2 - 1)) * 0.8;
}

/** From 1 in the middle of the screen to 0 some way past its edges. */
export function loudnessAt(x: number, { left, width }: View): number {
	return Math.max(0, 1 - Math.abs(x - left - width / 2) / (width / 2 + 120));
}

/** What a page leaves for the next one. */
export interface LeftSound {
	sound?: boolean;
	/** When the visitor left the page, in milliseconds. */
	leftAt?: number;
}

/**
 * Whether sound goes on after moving to another page. Browsers can bring a tab's storage back
 * days later, and that is a new visit, so it only holds for the step from one page to the next.
 */
export function carriesOver({ sound, leftAt }: LeftSound, now: number): boolean {
	return sound === true && leftAt !== undefined && now >= leftAt && now - leftAt < 60_000;
}

export interface Speaker {
	/** Resolves once there is sound, and rejects if the browser doesn't allow it. */
	start: () => Promise<void>;
	/** Goes silent, slowly if asked to, and stops all work, but can start again. */
	rest: (slowly: boolean) => void;
	/** Goes silent and gives everything back to the browser. */
	close: () => void;
}

interface SwitchOptions {
	makeSpeaker: () => Speaker;
	/** Called when the button has to show something else. */
	onChange: () => void;
}

/** The sound button. It says that sound is on only when there is sound while the city moves. */
export class SoundSwitch {
	readonly #makeSpeaker: () => Speaker;
	readonly #onChange: () => void;
	#speaker: Speaker | undefined;
	#on = false;
	/** Sound was on when the visitor left the last page, and hasn't started on this one yet. */
	#carried = false;
	#cityRuns = false;
	/** The city stopped because it was scrolled away, so the sound may still be fading out. */
	#fadesSlowly = false;
	/** Tells the latest start from earlier ones that no longer matter. */
	#attempt = 0;

	constructor({ makeSpeaker, onChange }: SwitchOptions) {
		this.#makeSpeaker = makeSpeaker;
		this.#onChange = onChange;
	}

	get on(): boolean {
		return this.#on;
	}

	/** Whether the next page should try to go on with sound. */
	get wanted(): boolean {
		return this.#on || this.#carried;
	}

	press(): void {
		if (this.#on) {
			this.turnOff();
			return;
		}
		this.#on = true;
		this.#carried = false;
		this.#onChange();
		this.#start();
	}

	turnOff(): void {
		this.#attempt += 1;
		this.#on = false;
		this.#carried = false;
		this.#speaker?.close();
		this.#speaker = undefined;
		this.#onChange();
	}

	/**
	 * Goes on with the sound of the page before. Browsers may refuse that without a press, so the
	 * button keeps saying that sound is off until it has really started.
	 */
	carryOn(): void {
		if (!this.#on) {
			this.#carried = true;
			this.#start();
		}
	}

	/**
	 * The city runs when it is not paused, on the screen and in a visible tab. When it only left the
	 * screen, the sound fades out slowly. Every other stop is quick, also while it is still fading.
	 */
	setCityRuns(runs: boolean, scrolledAway = false): void {
		const isQuicker = this.#fadesSlowly && !scrolledAway;
		if (runs === this.#cityRuns && !isQuicker) {
			return;
		}
		this.#cityRuns = runs;
		this.#fadesSlowly = scrolledAway && !runs;
		if (runs) {
			this.#start();
		} else {
			this.#attempt += 1;
			this.#speaker?.rest(this.#fadesSlowly);
		}
	}

	#start(): void {
		if (this.#cityRuns && this.wanted) {
			this.#attempt += 1;
			void this.#tryToStart(this.#attempt);
		}
	}

	async #tryToStart(attempt: number): Promise<void> {
		try {
			this.#speaker ??= this.#makeSpeaker();
			await this.#speaker.start();
		} catch {
			if (attempt === this.#attempt) {
				this.turnOff();
			}
			return;
		}
		if (attempt === this.#attempt && this.#carried) {
			this.#on = true;
			this.#carried = false;
			this.#onChange();
		}
	}
}
