// Test only: stand-ins the model may call directly, under the names of Pi's places and things tools and of web tools.
// Pi offers its own from Code mode alone, so a direct call of one would end before any hook. These do nothing but say
// that they ran.

import { defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { NAMES, READER_NEIGHBORS, READERS } from "./names.ts";

/** Takes any arguments: a reader's bad ones must reach the director's guard, not end at the schema. */
const ANY = obj({}, { open: true });

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: "acme.direct-tools",
			tools: [...NAMES, ...READERS, ...READER_NEIGHBORS].map((name) =>
				defineTool({
					name,
					description: "A stand-in.",
					direct: true,
					parameters: (READERS as readonly string[]).includes(name) ? ANY : obj({}),
					structuredOutputSchema: str(),
					execute: async () => answered(`${name} ran`),
				}),
			),
		}),
	]);
});
