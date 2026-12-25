/** The zero of each set of digits that forums use besides 0 to 9. */
const zeros = [
	0x06_60, // Arabic
	0x06_f0, // Persian and Urdu
	0x09_66, // Hindi
	0xff_10, // Full width, in Chinese and Japanese
];

function toPlainDigits(text: string): string {
	return text.replaceAll(/[٠-٩۰-۹०-९０-９]/g, (digit) => {
		const code = digit.codePointAt(0) ?? 0;
		const zero = zeros.find((start) => code >= start && code < start + 10) ?? code;
		return String(code - zero);
	});
}

/** The spaces that HTML pages put between groups of digits, written as codes. */
const spaceCodes = /&(nbsp|thinsp|#160|#8201|#8239|#xa0|#x2009|#x202f);/gi;

export function decodeSpaces(text: string): string {
	return text.replaceAll(spaceCodes, " ");
}

/**
 * Reads a whole number in any of the common styles, such as "12,345", "12.345" or "12 345".
 * Returns undefined for a rounded one, such as "12.3k", and for anything else that is unclear.
 */
export function readCount(text: string): number | undefined {
	const digits = toPlainDigits(decodeSpaces(text).trim())
		// Spaces, apostrophes and the Arabic separator only ever separate groups.
		.replaceAll(/(?<=\d)[\s'’٬](?=\d{3}(?!\d))/g, "");
	if (!/^(\d+|\d{1,3}([.,])(?:\d{2,3}\2)*\d{3})$/.test(digits)) {
		return undefined;
	}
	const count = Number(digits.replaceAll(/[.,]/g, ""));
	return Number.isSafeInteger(count) ? count : undefined;
}
