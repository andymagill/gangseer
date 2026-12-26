// Vite turns these imports into the address of the built file.
declare module "*.png" {
	const url: string;
	export default url;
}

declare module "*.mp3" {
	const url: string;
	export default url;
}

declare module "*?url" {
	const url: string;
	export default url;
}

declare module "*?raw" {
	const text: string;
	export default text;
}

/** Set by Vite. */
interface ImportMeta {
	readonly env: { readonly DEV: boolean };
}
