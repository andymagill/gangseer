import { jsonReader } from "./json-reader.ts";
import { linksReader } from "./links-reader.ts";
import type { Reader } from "./reader.ts";

/** Every kind of source, by the name in `discovery_sources.reader`. */
export const readers: Partial<Record<string, Reader>> = {
	links: linksReader,
	json: jsonReader,
};
