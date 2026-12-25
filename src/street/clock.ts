/** Seven rows of five dots. Each letter is one row, as a number in base 32. */
const dots: Record<string, string> = {
	0: "EHHHHHE",
	1: "4C4444E",
	2: "EH1248V",
	3: "V2421HE",
	4: "26AIV22",
	5: "VGU11HE",
	6: "68GUHHE",
	7: "V124888",
	8: "EHHEHHE",
	9: "EHHF12C",
	A: "EHHVHHH",
	P: "UHHUGGG",
	M: "HRLLHHH",
};

const hour12 = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12 ?? false;

/** The city's time in steps of ten minutes, in the visitor's 12 or 24 hour style. */
export function clockText(hour: number, twelveHours = hour12): string {
	const tens = Math.floor(hour * 6);
	const hours = Math.floor(tens / 6) % 24;
	const minutes = `${tens % 6}0`;
	return twelveHours
		? `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`
		: `${String(hours).padStart(2, "0")}:${minutes}`;
}

/** The width of a character on the clock, with the gap after it. */
export function clockCharacterWidth(character: string): number {
	if (character === ":") {
		return 3;
	}
	return character === " " ? 2 : 6;
}

/** Which dots of a character are lit. */
export function clockDots(character: string): Array<[x: number, y: number]> {
	if (character === ":") {
		return [
			[0, 2],
			[0, 5],
		];
	}
	return (dots[character] ?? "")
		.split("")
		.flatMap((row, y) =>
			[0, 1, 2, 3, 4].flatMap((x): Array<[number, number]> =>
				(Number.parseInt(row, 32) & (16 >> x)) === 0 ? [] : [[x, y]],
			),
		);
}
