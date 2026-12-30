// The README's pictures, docs/desktop.png and docs/phone.png, on a test Pi of their own: a made-up person, Alex, and a
// made-up chat, its models played by the test's own server. Look at both after a run:
// node --import @earendil-works/pi-roam/v1/testing/register test/browser/pictures.ts

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	type ThingId,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	type OpenedPage,
	openPage,
	person,
	type TestServer,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { type Role, RolesKind } from "../../contract.ts";
import { MAX_MODEL, makeModels, WORKER_MODEL } from "../models.ts";
import { PLUGIN, WIRE } from "../plugin.ts";
import { WireServer, wordsOf } from "../wire.ts";
import { WAIT_TOOL } from "../wire-provider/contract.ts";

const WORKERS = [
	["importer", "fast", "Clean up the importer. Report the checks you ran."],
	["cache-race", "good", "Two requests can fill the cache at once. Find out why and fix it."],
	["review", "reviewer", "Review the plan for the cache before it is written."],
] as const;
const START = `return await Promise.all(${JSON.stringify(
	WORKERS.map(([name, role, task]) => ({ name, role, task })),
)}.map((worker) => tools.lamer217__director__start(worker)));`;

type Drawn = {
	readonly page: OpenedPage;
	readonly pi: WorkspaceId;
	readonly project: WorkspaceId;
	readonly has: (selector: string) => Promise<unknown>;
};

const alex = async (server: TestServer) => {
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	return person(server, { name: "Alex", in: [pi], role: "admin" }, context);
};

async function picture(name: string, viewport: Viewport, draw: (drawn: Drawn) => Promise<void>): Promise<void> {
	const wire = await WireServer.start();
	const folder = await realpath(await mkdtemp(join(tmpdir(), "shop-")));
	const page = await openPage(
		{ plugins: [PLUGIN, WIRE], as: alex, viewport, ownServer: "its models are its own" },
		context,
	);
	const { browser, server } = page;
	let started = false;
	wire.answer = (chat) => {
		if (wordsOf(chat).includes("You work for a director"))
			return { call: WAIT_TOOL, args: { url: wire.gate("work") } };
		if (started)
			return {
				say: "Three workers are on it. **importer** tidies up the import code, **cache-race** looks for the race, and **review** reads the plan for the cache first. I check each result as it comes in and run nothing myself.",
			};
		started = true;
		return { call: "codemode", args: { code: START } };
	};
	try {
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await makeModels(server, wire, { workspace: pi, person: page.as.person });
		const model = (id: string, thinking: "low" | "medium" | "max") => ({ provider, model: ids.model(id), thinking });
		const roles: Role[] = [
			{
				name: "fast",
				about: "Small edits, renames, running checks, gathering facts.",
				model: model(WORKER_MODEL, "low"),
			},
			{ name: "good", about: "Design, debugging and larger changes.", model: model(WORKER_MODEL, "medium") },
			{ name: "reviewer", about: "A second look at plans and finished work.", model: model(MAX_MODEL, "max") },
		];
		const project = await server.host.root(async (ctx) => {
			const { thing } = await ctx.get(OneThing, { kind: RolesKind.name });
			const settings = await until(thing as NativeWatchable<string>, (id) => id !== "", ctx);
			const params = { workspace: pi, thing: settings as ThingId as never };
			const edit = withTicks(await ctx.get(RolesKind.contract, params), "edit")!;
			for (const role of roles)
				await edit.saveRole({ ...(role.name === "reviewer" ? {} : { was: role.name }), role }, ctx);
			const by = { kind: "person", person: page.as.person } as const;
			const input = { folder: ids.folder(folder) };
			return (
				await makeWorkspace(await ctx.get(Things, {}), Project, { workspace: pi, name: "Shop", input, by }, ctx)
			).workspace;
		}, context);
		// Two pixels a point, so the text stays sharp on GitHub.
		await browser.call("Emulation.setDeviceMetricsOverride", {
			width: viewport.width,
			height: viewport.height,
			deviceScaleFactor: 2,
			mobile: viewport.phone,
		});
		const has = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
		await draw({ page, pi, project, has });
		await browser.evaluate("document.fonts.ready.then(() => new Promise((done) => setTimeout(done, 900)))");
		await browser.screenshot(fileURLToPath(new URL(`../../docs/${name}.png`, import.meta.url)));
	} finally {
		await wire.close();
		await page.close(context);
		await rm(folder, { recursive: true, force: true });
	}
}

await picture("desktop", { width: 1100, height: 780, phone: false }, async ({ page, pi, project, has }) => {
	const { browser } = page;
	await page.open(`/w/${pi}/${project}?app=pi.coding.app`);
	await has('[data-director-button="on"]');
	await browser.type("[data-message]", "Clean up the importer and fix the cache race.");
	await browser.click("[data-composer-send]");
	await browser.wait(`document.body.innerText.includes("I check each result")`);
	await browser.wait(`document.body.innerText.includes("3 running")`);
	// An answer fades in as it arrives, but not when the page opens on it.
	await browser.reload();
	await has('[data-director-line="on"]');
	await browser.click("[data-subagents-summary]");
	await has("[data-subagents-list]");
});

await picture("phone", { width: 390, height: 780, phone: true }, async ({ page, pi, has }) => {
	const { browser } = page;
	await page.open(`/w/${pi}/settings`);
	const row = `[...document.querySelectorAll("button, a")].findLast((each) => each.innerText.trim().startsWith("Director"))`;
	await browser.wait(row);
	await browser.evaluate(`${row}.setAttribute("data-press", "")`);
	await browser.click("[data-press]");
	await has('[data-director-role="reviewer"]');
});
