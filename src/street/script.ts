/** The address of `main.ts`. In development Vite serves it as it is, and vite.config.ts names the built file. */
export const streetScript = import.meta.env.DEV ? "/src/street/main.ts" : "/street.js";
