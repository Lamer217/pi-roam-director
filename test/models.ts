// The models of the tests with Auto effort: pi-ai's definitions of five OpenCode Go models, one of them the judge Auto
// effort asks until someone chooses another. A test's wire server answers for all of them.

import assert from "node:assert/strict";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PersonId,
	type PiRoamPrincipal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import type { TestServer } from "@earendil-works/pi-roam/v1/testing";
import { loadProvider } from "@earendil-works/pi-roam/v1/worker";
import type { WireServer } from "./wire.ts";
import { WireProvider } from "./wire-provider/contract.ts";

/** The main agent's: Low, High and Max. */
export const MAIN_MODEL = "deepseek-v4.1-flash";
/** The roles': Off to High. */
export const WORKER_MODEL = "longcat-2.5";
/** Low to Max with `xhigh`. */
export const XHIGH_MODEL = "step-5";
/** Max alone: no level Auto may pick. */
export const MAX_MODEL = "kimi-k3";
const JUDGE = "gemini-decision-2";

/** What makes a model provider whose requests go to `wire`. */
export async function wireInput(wire: WireServer) {
	const real = await loadProvider("opencode-go");
	assert.ok(real);
	const all = real.getAllModels?.() ?? real.getModels();
	const models = [MAIN_MODEL, WORKER_MODEL, XHIGH_MODEL, MAX_MODEL, JUDGE].map(
		(id) => all.find((model) => model.id === id) ?? assert.fail(id),
	);
	return {
		provider: "opencode-go",
		name: real.name,
		url: wire.url,
		apiKey: "sk-test",
		models: JSON.stringify(models),
		transport: "sse" as const,
	};
}

/** Makes them a model provider in `workspace` of a test server. */
export async function makeModels(
	server: Pick<TestServer, "host">,
	wire: WireServer,
	{ workspace, person }: { readonly workspace: WorkspaceId; readonly person: PersonId },
): Promise<ProviderId> {
	const input = await wireInput(wire);
	return server.host.root(async (ctx: Ctx<PiRoamPrincipal>) => {
		const made = await makeThing(
			await ctx.get(Things, {}),
			WireProvider,
			{ workspace, name: input.name, input, by: { kind: "person", person } },
			ctx,
		);
		return made.thing;
	}, context);
}
