// The account tools' stand-ins. As Agent Reach's own, they answer only a subagent that has nothing but them, which may
// message nobody, and what they answer is marked untrusted. What a site says comes from the test's socket (SOCKET_ENV).

import http from "node:http";
import { json } from "node:stream/consumers";
import { agentKind, agentTool, contribute, defineFacet, forbidden, obj, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, SessionSettings, switchedTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { Accounts, agentReachPlugin, SOCKET_ENV, type SWITCHES } from "./contract.ts";

const NAMESPACE = agentKind(Accounts.name);
const MESSAGING = /^pi__subagents__tools__(send|answer|list)$/;

type Item = { readonly url?: string };

async function ask(path: string, body: object, signal: AbortSignal | undefined) {
	const { promise, resolve, reject } = Promise.withResolvers<http.IncomingMessage>();
	const socketPath = process.env[SOCKET_ENV]!;
	http
		.request({ socketPath, path, method: "POST", agent: false, ...(signal === undefined ? {} : { signal }) }, resolve)
		.on("error", reject)
		.end(JSON.stringify(body));
	return (await json(await promise)) as { readonly items: readonly Item[] };
}

export default defineFacet((host, self) => {
	let settings: () => SessionSettings | undefined | null = () => undefined;
	const isReader = (id: ConversationId) => {
		const now = settings();
		const tools = now?.known === true ? now.conversations.get(conversationKey(id))?.tools : undefined;
		return tools?.length === 1 && tools[0] === NAMESPACE;
	};
	const tool = (name: (typeof SWITCHES)[number], site: string, action: string, argument: string) =>
		defineTool({
			name: agentTool(Accounts.name, name),
			description: `Asks ${site} in the person's account.`,
			parameters: obj({ [argument]: str() }),
			structuredOutputSchema: {},
			execute: async (args, { conversationId }, { abortSignal }) => {
				if (!isReader(conversationId))
					throw forbidden("agent-reach: account tools work only in a dedicated account-reader subagent.");
				const { items } = await ask(`/v1/accounts/${site}/${action}`, args, abortSignal);
				const links = items.flatMap(({ url }) => (url === undefined ? [] : [url]));
				const answer = { untrusted: true, status: "ok", site, action, items, links, warning: null };
				return { output: [{ type: "text", text: JSON.stringify(answer) }], structuredOutput: answer as never };
			},
		});
	switchedTools(
		self,
		Accounts,
		[tool("x_search", "x", "search", "query"), tool("linkedin_company", "linkedin", "company", "company")],
		{ name: NAMESPACE, description: "Reads the person's accounts, in a dedicated account-reader subagent alone." },
	);
	contribute(host, agentReachPlugin.id("guard"), (scope) => {
		const chosen = scope.registry(SessionSettings);
		settings = () => chosen.value;
		scope.contribute(HarnessPlugins, [
			defineExtension({
				name: agentReachPlugin.id("guard"),
				hooks: [
					hook(ToolTask, {
						async beforeTool({ name }, { conversationId }) {
							return MESSAGING.test(name) && isReader(conversationId)
								? { block: `agent-reach: an account reader may not call ${name}` }
								: undefined;
						},
					}),
				],
			}),
		]);
	});
});
