import {
	allow,
	type Context,
	type Ctx,
	constant,
	defineFacet,
	deny,
	invalid,
	type JsonValue,
	type KindName,
	type PiRoamPrincipal,
	type Static,
	ThingId,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelsRefreshedAt,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	type ClassifierApi,
	type ClassifierModel,
	type Model,
	makeThing,
	makeWorkspace,
	OneThing,
	People,
	ServerRuntime,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	ModelDefinitions,
	ModelRows,
	modelInfo,
	modelRows,
	setPromptCache,
	typedModelInfo,
} from "@earendil-works/pi-roam/v1/server/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { WIRE_ENV, Wire, WireProvider, WireSetUp, wirePlugin } from "./contract.ts";

const Wires = wirePlugin.thingValue(WireProvider, "wire", {
	version: 1,
	schema: Wire,
	empty: { provider: "", name: "", url: "", apiKey: "", models: "[]", transport: "sse" as const },
});

const Cache = wirePlugin.thingValue(WireProvider, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** One provider's data for this plugin's server code. */
const Provided = wirePlugin.local("provided", {
	version: 1,
	params: { thing: ThingId },
	members: { wire: Wire, rows: ModelRows },
});

/** The models are pi-ai's own definitions, which the test read from its catalog. */
const modelsOf = ({ models }: Static<typeof Wire>) =>
	JSON.parse(models) as (Model<Api> | ClassifierModel<ClassifierApi>)[];

export default defineFacet((host, self) => {
	host.serve(Provided, ({ thing }, object) => {
		const wire = Wires.at(object, thing as never).value;
		const infos = object.derive([wire], ([now]) =>
			modelsOf(now).flatMap((model) => (model.type === "classifier" ? [] : [modelInfo(model)])),
		);
		return { wire, rows: modelRows(object, infos) };
	});
	thingServer(host, WireProvider, {
		values: [Wires, Cache],
		implement: ({ thing, self: object }) => {
			const provided = object.get(Provided, { thing });
			const cache = Cache.at(object, thing);
			return {
				info: object.derive([provided.wire], ([{ provider, name }]) => ({
					providerType: provider as ProviderTypeId,
					providerName: name,
					method: "api_key" as const,
					status: "signedIn" as const,
					catalog: { kind: "listed" as const },
				})),
				models: object.list("models", provided.rows).value,
				authorize: async () => {
					const { provider, url, apiKey, transport } = provided.wire.value;
					return { auth: { apiKey }, env: { [WIRE_ENV]: JSON.stringify({ provider, url, transport }) } };
				},
				signInAgain: async () => {
					throw invalid("args", "wire: nothing to sign in to");
				},
				modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
				refreshModels: async () => {
					throw invalid("args", "wire: nothing to refresh");
				},
				promptCache: cache.value,
				setPromptCache: (change, ctx) => setPromptCache(cache, change, ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Wires.start(thing, input, ctx);
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: WireProvider.name,
			definition: async (thing, model, ctx) =>
				modelsOf((await ctx.get(Provided, { thing })).wire.value).find(({ id }) => id === model) as unknown as
					| JsonValue
					| undefined,
			typed: async (thing, ctx) =>
				modelsOf((await ctx.get(Provided, { thing })).wire.value).flatMap((model) =>
					model.type === "classifier" ? [typedModelInfo(model)] : [],
				),
		},
	]);
	host.serve(
		WireSetUp,
		(_params, _principal, _admitted, object) => {
			const runtime = object.registry(ServerRuntime);
			/** Runs `work` as the server, for the machine's owner. */
			const asServer = <T>(
				work: (made: Awaited<ReturnType<typeof making>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
				context: Context,
			) => runtime.value.host.root(async (ctx) => work(await making(ctx), ctx), context);
			return {
				where: ({ kind }, context) =>
					asServer(async ({ workspace }, ctx) => {
						const { thing } = await ctx.get(OneThing, { kind: kind as KindName });
						return { pi: workspace, settings: (await until(thing, (id) => id !== "", ctx)) as ThingId };
					}, context),
				provider: (input, context) =>
					asServer(async ({ things, workspace, by }, ctx) => {
						const made = await makeThing(things, WireProvider, { workspace, name: input.name, input, by }, ctx);
						return made.thing;
					}, context),
				session: ({ name, model }, context) =>
					asServer(async ({ things, workspace, by }, ctx) => {
						const input = { model, location: null };
						return (await makeWorkspace(things, SessionWorkspace, { workspace, name, input, by }, ctx)).workspace;
					}, context),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ granted: ["person"] }) : deny("wire: people only")),
		},
	);
});

async function making(ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(Things, {});
	const { person } = await (await ctx.get(People, {})).owner({}, ctx);
	return { things, workspace: await things.pi({}, ctx), by: { kind: "person", person } as const };
}
