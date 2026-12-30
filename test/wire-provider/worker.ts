// The test provider's request code: pi-ai's own provider, whose every request goes to the test's server instead of the
// address it names. Nothing else is changed, so what arrives there is what pi-ai would have sent.

import { defineFacet, obj, type Provider, str } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, lazyStream, loadProvider, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { WAIT_TOOL, WIRE_ENV, WireProvider } from "./contract.ts";

type Route = {
	readonly provider: string;
	readonly url: string;
	readonly transport: "sse" | "websocket" | "auto";
};

/** The provider and options a request with environment `env` runs with. */
async function routed(env: Readonly<Record<string, string>> | undefined) {
	const { provider, url, transport }: Route = JSON.parse(env?.[WIRE_ENV] ?? "{}");
	const real = await loadProvider(provider);
	if (real === undefined) throw new Error(`wire: pi-ai has no provider ${provider}`);
	const send: typeof fetch = (input, init) => {
		const to = new URL(input instanceof Request ? input.url : input);
		const here = `${url}/${to.host}${to.pathname}${to.search}`;
		return fetch(input instanceof Request ? new Request(here, input) : here, init);
	};
	// A WebSocket takes no `fetch`: its address is the model's own, pointed at the test's server.
	const at = (address: string) => (transport === "sse" ? address : address.replace("https://", `${url}/`));
	return { real, provider, at, options: { fetch: send, transport } };
}

const wire: Provider = {
	id: "wire",
	name: "Wire",
	auth: {},
	getModels: () => [],
	stream: () => {
		throw new Error("wire: Pi Roam asks with streamSimple");
	},
	streamSimple: (model, context, options) =>
		lazyStream(
			model,
			async () => {
				const { real, provider, at, options: more } = await routed(options?.env);
				const { baseUrl } = model;
				return real.streamSimple({ ...model, provider, baseUrl: at(baseUrl) }, context, { ...options, ...more });
			},
			undefined,
			options?.signal,
		),
	classify: async (model, context, options) => {
		const { real, provider, options: more } = await routed(options?.env);
		return real.classify!({ ...model, provider }, context, { ...options, fetch: more.fetch });
	},
};

export default defineFacet((_host, self) => {
	thingHarness(self, WireProvider);
	self.contribute(ModelProviderCode, [{ kind: WireProvider.name, load: async () => wire }]);
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: "roam.wire-provider.tools",
			// A native start or send whose text names a gate of the test's server waits there right before it runs.
			hooks: [
				hook(ToolTask, {
					async beforeTool({ name, arguments: args }, _api, { abortSignal }) {
						if (!name.startsWith("pi__subagents__tools__")) return undefined;
						const [gate] =
							/http:\/\/127\.0\.0\.1:\d+\/gate\/[\w-]+/.exec(String(args.task ?? args.message)) ?? [];
						if (gate !== undefined) await fetch(gate, abortSignal ? { signal: abortSignal } : {});
						return undefined;
					},
				}),
			],
			tools: [
				defineTool({
					name: WAIT_TOOL,
					description: "Waits for the test.",
					direct: true,
					parameters: obj({ url: str() }),
					replay: "safe",
					execute: async ({ url }, _api, { abortSignal }) => ({
						output: [
							{
								type: "text",
								text: await (await fetch(url, abortSignal ? { signal: abortSignal } : {})).text(),
							},
						],
					}),
				}),
			],
		}),
	]);
});
