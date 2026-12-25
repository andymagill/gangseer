/** Markup that is safe to send as it is. */
export class Html {
	readonly #markup: string;

	constructor(markup: string) {
		this.#markup = markup;
	}

	toString(): string {
		return this.#markup;
	}
}

type Value = Html | string | number | false | null | undefined | Array<Value>;

const entities: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

function render(value: Value): string {
	if (value === false || value === null || value === undefined) {
		return "";
	}
	if (typeof value === "string" || typeof value === "number") {
		return String(value).replaceAll(/[&<>"']/g, (character) => entities[character] ?? character);
	}
	if (Array.isArray(value)) {
		return value.map((item) => render(item)).join("");
	}
	return value.toString();
}

/** Builds markup. Every value is escaped, unless it is markup from this same function. */
export function html(strings: TemplateStringsArray, ...values: Array<Value>): Html {
	return new Html(
		strings.map((text, index) => (index === 0 ? "" : render(values[index - 1])) + text).join(""),
	);
}
