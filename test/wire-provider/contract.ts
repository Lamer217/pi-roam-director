// A model provider for tests: one of pi-ai's providers with the models and the key a test gives it, whose requests all go
// to a server the test runs on 127.0.0.1.

import { editor, method, obj, oneOf, plugin, Server, str, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, ProviderId } from "@earendil-works/pi-roam/v1/providers";

export const wirePlugin = plugin("roam.wire-provider");

/**
 * `provider`: pi-ai's provider id; `models`: the JSON of its definitions of the models offered, classifiers too;
 * `transport`: pi-ai's of that name, which only Codex has a choice of.
 */
export const Wire = obj({
	provider: str(),
	name: str(),
	url: str(),
	apiKey: str(),
	models: str(),
	transport: oneOf("sse", "websocket", "auto"),
});

export const WireProvider = wirePlugin.thing("provider", {
	implements: ModelProvider,
	version: 2,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: Wire,
});

/** The request's environment value that tells the request code which provider it is and where its server listens. */
export const WIRE_ENV = "WIRE_PROVIDER";

/** A tool that asks the test's server for its result, so a test decides when it ends: `{ url }`. */
export const WAIT_TOOL = "wire_wait";

/** What the test of a real Pi (apply/) asks its server for in one call, where a person goes through several pages. */
export const WireSetUp = wirePlugin.remote("set-up", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Pi itself, and the one thing of `kind`, a plugin's settings, in it. */
		where: method(obj({ kind: str() }), obj({ pi: WorkspaceId, settings: ThingId })),
		provider: method(Wire, ProviderId),
		session: method(obj({ name: str(), model: ModelChoice }), WorkspaceId),
	},
	ticks: { person: { gives: ["where", "provider", "session"] } },
});
