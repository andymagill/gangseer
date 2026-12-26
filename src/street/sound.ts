import rainUrl from "../../assets/street/rain.mp3";
import vehicleBoxes from "../../assets/street/vehicles.json";
import type { City, CityEvent, Vehicle } from "./city.ts";
import type { Speaker, View } from "./hearing.ts";
import { loudnessAt, panAt } from "./hearing.ts";

// The sound of the street. The rain is a recording, and the browser makes the rest from noise and
// simple tones. Every sound fades in and out, because a sudden start or stop is heard as a click.

/** Seconds for all sound to fade in, to fade out, and to fade out when the street is scrolled away. */
const fadeIn = 0.6;
const fadeOut = 0.06;
const slowFadeOut = 2.5;
const volume = 0.5;
/** A browser that doesn't allow sound may never answer. */
const patience = 2000;

/** Where the part of the rain that repeats starts, and its length in seconds, as art/rain.py made it. */
const rainLoop = { start: 0.1, length: 23 };

/** Start and length in seconds of the beeps in a horn. */
const horns = [
	[[0, 0.16]],
	[
		[0, 0.12],
		[0.2, 0.2],
	],
	[[0, 0.35]],
] as const;

/** Notes of the arcade's tunes, in hertz. */
const arcadeNotes = [523, 659, 784, 988, 1175];

interface Tone {
	type: OscillatorType;
	frequency: number;
	/** Seconds from now. */
	at: number;
	length: number;
	level: number;
}

interface Motor {
	place: StereoPannerNode;
	hum: OscillatorNode;
	humLevel: GainNode;
	tires: AudioBufferSourceNode;
	tiresLevel: GainNode;
	/** The pitch at rest. */
	pitch: number;
}

function isBig({ kind }: Vehicle): boolean {
	return vehicleBoxes[kind][2] > 18;
}

/** Everything that can be heard, for any audio context, so that a test can render it to a file. */
export class StreetMix {
	readonly #context: BaseAudioContext;
	readonly #out: GainNode;
	readonly #noise: AudioBuffer;
	readonly #rain: GainNode;
	readonly #traffic: GainNode;
	readonly #motors = new Map<Vehicle, Motor>();

	constructor(context: BaseAudioContext, destination: AudioNode) {
		this.#context = context;
		const limiter = new DynamicsCompressorNode(context, {
			threshold: -18,
			knee: 6,
			ratio: 20,
			attack: 0.002,
			release: 0.2,
		});
		limiter.connect(destination);
		this.#out = new GainNode(context);
		this.#out.connect(limiter);
		this.#noise = new AudioBuffer({
			length: context.sampleRate * 3,
			sampleRate: context.sampleRate,
		});
		const samples = this.#noise.getChannelData(0);
		for (let index = 0; index < samples.length; index += 1) {
			samples[index] = Math.random() * 2 - 1;
		}
		this.#traffic = this.#addNoise("lowpass", 220, this.#out).level;
		this.#rain = new GainNode(context, { gain: 0 });
		this.#rain.connect(this.#out);
	}

	/** Until this is called, the rain is silent. */
	addRain(buffer: AudioBuffer): void {
		const { start, length } = rainLoop;
		const source = new AudioBufferSourceNode(this.#context, {
			buffer,
			loop: true,
			loopStart: start,
			loopEnd: start + length,
		});
		source.connect(this.#rain);
		source.start(0, start + Math.random() * length);
	}

	/** Follows the city: the vehicles, the rain and the traffic further away. */
	update(city: City, view: View): void {
		for (const vehicle of city.vehicles) {
			this.#updateMotor(vehicle, view);
		}
		const present = new Set(city.vehicles);
		for (const [vehicle, motor] of this.#motors) {
			if (!present.has(vehicle)) {
				this.#stopMotor(motor);
				this.#motors.delete(vehicle);
			}
		}
		this.#glide(this.#rain.gain, city.rain * 0.5, 0.4);
		this.#glide(this.#traffic.gain, 0.05 + city.traffic * 0.08, 0.5);
	}

	/** Plays something that happened in the city. */
	play(event: CityEvent, x: number, view: View, vehicle?: Vehicle): void {
		const loudness = Math.sqrt(loudnessAt(x, view));
		if (loudness === 0) {
			return;
		}
		const place = new StereoPannerNode(this.#context, { pan: panAt(x, view) });
		const level = new GainNode(this.#context, { gain: loudness });
		level.connect(place).connect(this.#out);
		if (event === "customer") {
			this.#playTone({ type: "sine", frequency: 1319, at: 0, length: 0.5, level: 0.05 }, level);
			this.#playTone({ type: "sine", frequency: 1047, at: 0.13, length: 0.7, level: 0.05 }, level);
		} else if (event === "shutter") {
			for (let slat = 0; slat < 18; slat += 1) {
				const frequency = 90 + Math.random() * 70;
				this.#playTone(
					{ type: "square", frequency, at: slat * 0.085, length: 0.06, level: 0.09 },
					level,
				);
			}
		} else if (event === "bus-doors") {
			this.#playHiss(level);
		} else if (event === "arcade") {
			this.#playTune(level);
		} else {
			this.#playHorn(level, vehicle !== undefined && isBig(vehicle));
		}
	}

	/** Moves a value without a jump. */
	#glide(value: AudioParam, goal: number, seconds: number): void {
		value.setTargetAtTime(goal, this.#context.currentTime, seconds);
	}

	/** Endless noise, silent until its level is set. */
	#addNoise(
		type: BiquadFilterType,
		frequency: number,
		destination: AudioNode,
	): { source: AudioBufferSourceNode; level: GainNode } {
		const source = new AudioBufferSourceNode(this.#context, { buffer: this.#noise, loop: true });
		const filter = new BiquadFilterNode(this.#context, { type, frequency });
		const level = new GainNode(this.#context, { gain: 0 });
		source.connect(filter).connect(level).connect(destination);
		source.start(0, Math.random() * 2);
		return { source, level };
	}

	#playTone({ type, frequency, at, length, level }: Tone, destination: AudioNode): void {
		const start = this.#context.currentTime + at;
		const tone = new OscillatorNode(this.#context, { type, frequency });
		const envelope = new GainNode(this.#context, { gain: 0 });
		envelope.gain.setValueAtTime(0, start);
		envelope.gain.linearRampToValueAtTime(level, start + 0.01);
		envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
		tone.connect(envelope).connect(destination);
		tone.start(start);
		tone.stop(start + length + 0.02);
	}

	/** The air of the bus doors. */
	#playHiss(destination: AudioNode): void {
		const start = this.#context.currentTime;
		const { source, level } = this.#addNoise("highpass", 3000, destination);
		level.gain.setValueAtTime(0, start);
		level.gain.linearRampToValueAtTime(0.05, start + 0.05);
		level.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
		source.stop(start + 0.7);
	}

	#playTune(destination: AudioNode): void {
		for (let index = 0; index < 4; index += 1) {
			const frequency = arcadeNotes[Math.floor(Math.random() * arcadeNotes.length)] ?? 523;
			this.#playTone(
				{ type: "square", frequency, at: index * 0.11, length: 0.1, level: 0.04 },
				destination,
			);
		}
	}

	/** Two notes held together, like a real horn. Big vehicles sound lower. */
	#playHorn(destination: AudioNode, big: boolean): void {
		const start = this.#context.currentTime + 0.02;
		const low = (big ? 233 : 370) * (0.94 + Math.random() * 0.12);
		const beeps = horns[Math.floor(Math.random() * horns.length)] ?? horns[0];
		const filter = new BiquadFilterNode(this.#context, { frequency: big ? 1100 : 1900 });
		const envelope = new GainNode(this.#context, { gain: 0 });
		filter.connect(envelope).connect(destination);
		let end = start;
		for (const [at, length] of beeps) {
			end = start + at + length;
			envelope.gain.setValueAtTime(0, start + at);
			envelope.gain.linearRampToValueAtTime(0.05, start + at + 0.03);
			envelope.gain.setValueAtTime(0.05, end);
			envelope.gain.linearRampToValueAtTime(0, end + 0.05);
		}
		for (const frequency of [low, low * 1.26]) {
			const tone = new OscillatorNode(this.#context, { type: "sawtooth", frequency });
			tone.connect(filter);
			tone.start(start);
			tone.stop(end + 0.1);
		}
	}

	#updateMotor(vehicle: Vehicle, view: View): void {
		const x = vehicle.x + vehicle.width / 2;
		const loudness = loudnessAt(x, view) ** 2;
		let motor = this.#motors.get(vehicle);
		if (motor === undefined) {
			if (loudness === 0) {
				return;
			}
			motor = this.#addMotor(isBig(vehicle), panAt(x, view));
			this.#motors.set(vehicle, motor);
		}
		this.#glide(motor.place.pan, panAt(x, view), 0.05);
		this.#glide(motor.humLevel.gain, loudness * 0.03, 0.1);
		this.#glide(motor.tiresLevel.gain, (loudness * vehicle.speed * 0.08) / 50, 0.1);
		this.#glide(motor.hum.frequency, motor.pitch * (0.7 + vehicle.speed / 90), 0.1);
	}

	#addMotor(big: boolean, pan: number): Motor {
		const place = new StereoPannerNode(this.#context, { pan });
		place.connect(this.#out);
		const pitch = big ? 42 : 62;
		const hum = new OscillatorNode(this.#context, { type: "sawtooth", frequency: pitch });
		const filter = new BiquadFilterNode(this.#context, { frequency: 260 });
		const humLevel = new GainNode(this.#context, { gain: 0 });
		hum.connect(filter).connect(humLevel).connect(place);
		hum.start();
		const { source, level } = this.#addNoise("bandpass", big ? 500 : 800, place);
		return { place, hum, humLevel, tires: source, tiresLevel: level, pitch };
	}

	#stopMotor({ hum, humLevel, tires, tiresLevel }: Motor): void {
		const end = this.#context.currentTime + 0.5;
		for (const level of [humLevel, tiresLevel]) {
			this.#glide(level.gain, 0, 0.06);
		}
		hum.stop(end);
		tires.stop(end);
	}
}

export function canPlaySound(): boolean {
	return typeof AudioContext === "function" && typeof StereoPannerNode === "function";
}

/** The visitor's speakers. While resting, the audio context is suspended and does no work. */
export class StreetSpeaker implements Speaker {
	readonly #context = new AudioContext();
	readonly #volume = new GainNode(this.#context, { gain: 0 });
	readonly #mix = new StreetMix(this.#context, this.#volume);
	#afterFade: ReturnType<typeof setTimeout> | undefined;
	#askedForRain = false;

	constructor() {
		this.#volume.connect(this.#context.destination);
	}

	async start(): Promise<void> {
		clearTimeout(this.#afterFade);
		// While suspended, the context's clock stands still, so this waits for the sound to start.
		this.#fade(volume, fadeIn);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const tooLate = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => {
				reject(new Error("The browser doesn't allow sound yet."));
			}, patience);
		});
		try {
			await Promise.race([this.#context.resume(), tooLate]);
		} finally {
			clearTimeout(timer);
		}
	}

	rest(slowly: boolean): void {
		const seconds = slowly ? slowFadeOut : fadeOut;
		clearTimeout(this.#afterFade);
		this.#fade(0, seconds);
		this.#afterFade = setTimeout(() => {
			void this.#context.suspend();
		}, seconds * 1500);
	}

	close(): void {
		this.#fade(0, fadeOut);
		clearTimeout(this.#afterFade);
		setTimeout(() => {
			void this.#context.close();
		}, fadeOut * 1500);
	}

	update(city: City, view: View): void {
		if (this.#context.state === "running") {
			this.#mix.update(city, view);
			if (city.rain > 0 && !this.#askedForRain) {
				this.#askedForRain = true;
				void this.#loadRain();
			}
		}
	}

	play(event: CityEvent, x: number, view: View, vehicle?: Vehicle): void {
		if (this.#context.state === "running") {
			this.#mix.play(event, x, view, vehicle);
		}
	}

	/** Only for visitors who turn the sound on, once it rains. */
	async #loadRain(): Promise<void> {
		try {
			const response = await fetch(rainUrl);
			if (response.ok) {
				this.#mix.addRain(await this.#context.decodeAudioData(await response.arrayBuffer()));
			}
		} catch {
			// The page was left or the connection is down. The street does without the rain.
		}
	}

	#fade(goal: number, seconds: number): void {
		const now = this.#context.currentTime;
		this.#volume.gain.cancelScheduledValues(now);
		this.#volume.gain.setTargetAtTime(goal, now, seconds / 5);
	}
}
