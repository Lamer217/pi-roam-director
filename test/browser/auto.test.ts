// Roles on Auto in Director's settings pages: the thinking menu with Auto effort, what is stored and shown beside the
// fixed level, models Auto can't use, without Auto effort, and on a phone's model drawer; and a started worker's own
// view. The models are the test's wire server.
// Screenshots go to DIRECTOR_SCREENSHOTS.

import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	type ThingId,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type Role, RolesKind } from "../../contract.ts";
import { MAIN_MODEL, MAX_MODEL, makeModels, WORKER_MODEL, XHIGH_MODEL } from "../models.ts";
import { AUTO, AUTO_080, NO_AUTO, PLUGIN, WIRE } from "../plugin.ts";
import { WireServer, wordsOf } from "../wire.ts";

const SHOTS = process.env.DIRECTOR_SCREENSHOTS;
const FAST_ABOUT =
	"Mechanical, well-specified work: small edits, renames, boilerplate, running checks, gathering facts.";
const MENU = "[data-providers-levels][data-open]";
const THINKING = "[data-director-role-sheet] [data-providers-thinking]";

const fastRole = (about: string, model: ModelChoice | null, auto = false): Role => ({
	name: "fast",
	about,
	model,
	...(auto ? { auto: true } : {}),
});

class Case {
	readonly browser: OpenedPage["browser"];
	readonly page: OpenedPage;
	readonly wire: WireServer;
	pi!: WorkspaceId;
	provider!: ProviderId;
	settings!: ThingId;

	constructor(page: OpenedPage, wire: WireServer) {
		this.page = page;
		this.wire = wire;
		this.browser = page.browser;
	}

	async init() {
		this.pi = await this.page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		this.provider = await makeModels(this.page.server, this.wire, {
			workspace: this.pi,
			person: this.page.as.person,
		});
		this.settings = await this.page.server.host.root(async (ctx) => {
			const { thing } = await ctx.get(OneThing, { kind: ids.kind(RolesKind.name) });
			return (await until(
				thing as NativeWatchable<string>,
				(id) => id !== "",
				within("the settings", ctx),
			)) as ThingId;
		}, context);
	}

	has(selector: string) {
		return this.browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
	}

	gone(selector: string) {
		return this.browser.wait(`!document.querySelector(${JSON.stringify(selector)})`);
	}

	waitText(selector: string, expected: string) {
		return this.browser.wait(
			`(document.querySelector(${JSON.stringify(selector)})?.innerText.trim() ?? "") === ${JSON.stringify(expected)}`,
		);
	}

	waitRow(name: string, part: string) {
		return this.browser.wait(
			`(document.querySelector(${JSON.stringify(`[data-director-role="${name}"]`)})?.innerText ?? "").includes(${JSON.stringify(part)})`,
		);
	}

	async shot(name: string) {
		if (SHOTS === undefined) return;
		await this.browser.evaluate("document.fonts.ready.then(() => true)");
		await this.browser.screenshot(join(SHOTS, `${name}.png`));
	}

	async press(label: string) {
		const found = `[...document.querySelectorAll("button, a")].findLast((each) => each.innerText.trim().startsWith(${JSON.stringify(label)}))`;
		await this.browser.wait(found);
		await this.browser.evaluate(`${found}.setAttribute("data-press", "")`);
		await this.browser.click("[data-press]");
		await this.browser.evaluate(`document.querySelector("[data-press]")?.removeAttribute("data-press")`);
	}

	async openSettings() {
		await this.page.open(`/w/${this.pi}/settings`);
		await this.press("Director");
		await this.has("[data-director-roles]");
	}

	async openRole(name: string) {
		await this.browser.click(`[data-director-role="${name}"] button, button[data-director-role="${name}"]`);
		await this.has("[data-director-role-sheet]");
		await this.browser.settled("[data-director-role-sheet]");
	}

	async saveRole() {
		await this.browser.click("[data-director-role-save]");
		await this.gone("[data-director-role-sheet]");
	}

	async pickModel(id: string) {
		await this.browser.click("[data-director-role-sheet] [data-providers-model-trigger]");
		await this.browser.settled("[data-providers-models][data-open]");
		await this.browser.click(`[data-providers-models] [data-providers-model="${id}"]`);
		await this.gone("[data-providers-models][data-open]");
	}

	async pickModelInDrawer(id: string) {
		await this.browser.click("[data-director-role-sheet] [data-providers-model-trigger]");
		await this.browser.wait(`document.querySelector('[data-providers-models] [data-providers-model="${id}"]')`);
		await this.browser.settled(`[data-providers-models] [data-providers-model="${id}"]`);
		await this.browser.click(`[data-providers-models] [data-providers-model="${id}"]`);
		await this.gone("[data-providers-models]");
	}

	async chooseNoModel() {
		await this.browser.click("[data-director-role-sheet] [data-providers-model-trigger]");
		await this.browser.settled("[data-providers-models][data-open]");
		await this.browser.click("[data-providers-no-model]");
		await this.gone("[data-providers-models][data-open]");
	}

	async levels() {
		await this.browser.click(THINKING);
		await this.browser.settled(MENU);
		return this.browser.evaluate<string[]>(
			`[...document.querySelectorAll("${MENU} [data-providers-level]")].map((each) => each.getAttribute("data-providers-level"))`,
		);
	}

	async chooseLevel(name: string) {
		await this.browser.click(`${MENU} [data-providers-level="${name}"]`);
		await this.gone(MENU);
	}

	async replace(selector: string, text: string) {
		await this.browser.click(selector);
		await this.browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
		await this.browser.call("Input.insertText", { text });
	}

	/** Writes `role` through the server's contract, as the settings page's save does. */
	async saveRoleOnServer(role: Role, was?: string) {
		await this.page.server.host.root(async (ctx) => {
			const params = { workspace: this.pi, thing: this.settings as never };
			const edit = withTicks(await ctx.get(RolesKind.contract, params), "edit")!;
			await edit.saveRole({ ...(was === undefined ? {} : { was }), role }, ctx);
		}, context);
	}

	/** What the server has stored for `name`, whole, read through its contract. */
	async storedRole(name: string) {
		return this.page.server.host.root(async (ctx) => {
			const params = { workspace: this.pi, thing: this.settings as never };
			const held = withTicks(await ctx.get(RolesKind.contract, params), "edit")!;
			const roles = await until(held.roles as NativeWatchable<readonly Role[]>, () => true, ctx);
			return roles.find((role) => role.name === name);
		}, context);
	}
}

const withCase = async (plugins: readonly string[], viewport: Viewport, run: (c: Case) => Promise<void>) => {
	const wire = await WireServer.start();
	let page: OpenedPage | undefined;
	try {
		page = await openPage({ plugins, as: owner, viewport, ownServer: "its model server is the case's" }, context);
		const c = new Case(page, wire);
		await c.init();
		await run(c);
		assert.deepEqual(page.browser.errors, []);
	} finally {
		await wire.close();
		if (page !== undefined) await page.close(context);
	}
};

it("saves and clears Auto in a role's form", { skip: NO_AUTO }, async () => {
	await withCase([PLUGIN, AUTO, WIRE], DESKTOP, async (c) => {
		const longcat = (thinking: ModelChoice["thinking"]): ModelChoice => ({
			provider: c.provider,
			model: ids.model(WORKER_MODEL),
			thinking,
		});
		const deepseek = (thinking: ModelChoice["thinking"]): ModelChoice => ({
			provider: c.provider,
			model: ids.model(MAIN_MODEL),
			thinking,
		});

		await c.openSettings();
		await c.openRole("fast");
		await c.pickModel(WORKER_MODEL);
		await c.waitText(THINKING, "medium");
		assert.deepEqual(await c.levels(), ["auto", "off", "minimal", "low", "medium", "high"]);
		await c.shot("auto-1-levels");
		await c.chooseLevel("auto");
		await c.waitText(THINKING, "auto");
		await c.saveRole();
		assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, longcat("medium"), true));
		await c.waitRow("fast", "LongCat-2.5 · auto");
		await c.shot("auto-1-row-auto");

		await c.openRole("fast");
		await c.waitText(THINKING, "auto");
		await c.pickModel(MAIN_MODEL);
		await c.saveRole();
		assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, deepseek("medium"), true));
		await c.waitRow("fast", "· auto");

		await c.openRole("fast");
		await c.waitText(THINKING, "auto");
		assert.deepEqual(await c.levels(), ["auto", "low", "high", "max"]);
		await c.chooseLevel("high");
		await c.waitText(THINKING, "high");
		await c.saveRole();
		assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, deepseek("high")));
		await c.waitRow("fast", "· high");
		await c.shot("auto-1-row-high");

		await c.openRole("fast");
		await c.levels();
		await c.chooseLevel("auto");
		await c.waitText(THINKING, "auto");
		await c.saveRole();
		assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, deepseek("high"), true));
		await c.waitRow("fast", "· auto");

		await c.openRole("fast");
		await c.waitText(THINKING, "auto");
		await c.levels();
		await c.chooseLevel("high");
		await c.waitText(THINKING, "high");
		await c.saveRole();
		assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, deepseek("high")));
		await c.waitRow("fast", "· high");

		await c.openRole("fast");
		await c.levels();
		await c.chooseLevel("auto");
		await c.waitText(THINKING, "auto");
		await c.chooseNoModel();
		await c.saveRole();
		assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, null));
		await c.waitRow("fast", "Needs a model");
		await c.shot("auto-1-row-no-model");
	});
});

// The picker of Auto effort 0.8 looks for its old name, which Director's form no longer says: it offers no `auto` there.
for (const [beside, auto] of [
	["without Auto effort", []],
	["beside Auto effort 0.8", [AUTO_080]],
] as const)
	it(`shows Auto off ${beside}, keeps it on a description change, and clears it with a level`, async () => {
		await withCase([PLUGIN, ...auto, WIRE], DESKTOP, async (c) => {
			const longcat: ModelChoice = {
				provider: c.provider,
				model: ids.model(WORKER_MODEL),
				thinking: "medium",
			};
			await c.saveRoleOnServer(fastRole(FAST_ABOUT, longcat, true), "fast");

			await c.openSettings();
			await c.waitRow("fast", "LongCat-2.5 · medium (auto is off)");
			await c.shot(`auto-2-row-auto-off-${auto.length}`);
			await c.openRole("fast");
			await c.has("[data-director-auto-off]");
			assert.deepEqual(await c.levels(), ["off", "minimal", "low", "medium", "high"]);
			await c.shot(`auto-2-levels-${auto.length}`);
			await c.browser.escape();
			await c.gone(MENU);

			await c.replace("[data-director-role-sheet] [data-director-role-about]", "Edited description");
			await c.saveRole();
			assert.deepEqual(await c.storedRole("fast"), fastRole("Edited description", longcat, true));

			await c.openRole("fast");
			await c.has("[data-director-auto-off]");
			await c.levels();
			await c.chooseLevel("high");
			await c.waitText(THINKING, "high");
			await c.saveRole();
			assert.deepEqual(await c.storedRole("fast"), fastRole("Edited description", { ...longcat, thinking: "high" }));
			await c.waitRow("fast", "LongCat-2.5 · high");

			await c.openRole("fast");
			await c.gone("[data-director-auto-off]");
			await c.waitText(THINKING, "high");
			await c.shot(`auto-2-fixed-${auto.length}`);
		});
	});

it("saves Auto on a phone from the model drawer", { skip: NO_AUTO }, async () => {
	await withCase([PLUGIN, AUTO, WIRE], PHONE, async (c) => {
		await c.openSettings();
		await c.openRole("fast");
		await c.pickModelInDrawer(WORKER_MODEL);
		await c.waitText(THINKING, "medium");
		assert.deepEqual(await c.levels(), ["auto", "off", "minimal", "low", "medium", "high"]);
		await c.shot("auto-3-phone-levels");
		await c.chooseLevel("auto");
		await c.waitText(THINKING, "auto");
		await c.saveRole();
		assert.deepEqual(
			await c.storedRole("fast"),
			fastRole(FAST_ABOUT, { provider: c.provider, model: ids.model(WORKER_MODEL), thinking: "medium" }, true),
		);
		await c.waitRow("fast", "LongCat-2.5 · auto");
		await c.shot("auto-3-phone-row");
	});
});

it(
	"offers no Auto on Kimi K3, keeps Auto while its model changes, and shows Auto unavailable",
	{ skip: NO_AUTO },
	async () => {
		await withCase([PLUGIN, AUTO, WIRE], DESKTOP, async (c) => {
			const model = (id: string, thinking: ModelChoice["thinking"]): ModelChoice => ({
				provider: c.provider,
				model: ids.model(id),
				thinking,
			});
			const kimi = model(MAX_MODEL, "medium");
			const longcat = model(WORKER_MODEL, "medium");

			await c.openSettings();
			await c.openRole("fast");
			await c.pickModel(MAX_MODEL);
			await c.waitText(THINKING, "max");
			assert.deepEqual(await c.levels(), ["max"]);
			await c.shot("auto-5-kimi-levels");
			await c.browser.escape();
			await c.gone(MENU);
			await c.saveRole();
			assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, kimi));
			await c.waitRow("fast", "Kimi K3 · max");

			await c.openRole("fast");
			await c.pickModel(WORKER_MODEL);
			await c.levels();
			await c.chooseLevel("auto");
			await c.waitText(THINKING, "auto");
			await c.shot("auto-5-longcat-auto");
			await c.saveRole();
			assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, longcat, true));
			await c.waitRow("fast", "LongCat-2.5 · auto");

			await c.openRole("fast");
			await c.pickModel(MAX_MODEL);
			await c.waitText(THINKING, "max · auto unavailable");
			await c.has("[data-director-auto-unavailable]");
			assert.deepEqual(await c.levels(), ["max"]);
			await c.shot("auto-5-kimi-unavailable");
			await c.browser.escape();
			await c.gone(MENU);
			await c.saveRole();
			assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, kimi, true));
			await c.waitRow("fast", "Kimi K3 · max · auto unavailable");
			await c.shot("auto-5-row-unavailable");

			await c.openRole("fast");
			await c.pickModel(WORKER_MODEL);
			await c.waitText(THINKING, "auto");
			await c.gone("[data-director-auto-unavailable]");
			assert.ok((await c.levels()).includes("auto"));
			await c.shot("auto-5-longcat-auto-again");
			await c.browser.escape();
			await c.gone(MENU);
			await c.saveRole();
			assert.deepEqual(await c.storedRole("fast"), fastRole(FAST_ABOUT, longcat, true));
			await c.waitRow("fast", "LongCat-2.5 · auto");
		});
	},
);

it("shows Auto unavailable on a phone and brings Auto back with a suitable model", { skip: NO_AUTO }, async () => {
	await withCase([PLUGIN, AUTO, WIRE], PHONE, async (c) => {
		const kimi: ModelChoice = { provider: c.provider, model: ids.model(MAX_MODEL), thinking: "max" };
		await c.saveRoleOnServer(fastRole(FAST_ABOUT, kimi, true), "fast");
		await c.openSettings();
		await c.waitRow("fast", "Kimi K3 · max · auto unavailable");
		await c.shot("auto-6-phone-row-unavailable");
		await c.openRole("fast");
		await c.waitText(THINKING, "max · auto unavailable");
		await c.has("[data-director-auto-unavailable]");
		assert.deepEqual(await c.levels(), ["max"]);
		await c.shot("auto-6-phone-levels");
		await c.browser.escape();
		await c.gone(MENU);
		await c.shot("auto-6-phone-note-unavailable");
		await c.pickModelInDrawer(WORKER_MODEL);
		await c.waitText(THINKING, "auto");
		await c.gone("[data-director-auto-unavailable]");
		assert.ok((await c.levels()).includes("auto"));
		await c.shot("auto-6-phone-auto");
		await c.browser.escape();
		await c.gone(MENU);
		await c.saveRole();
		await c.waitRow("fast", "LongCat-2.5 · auto");
	});
});

it("shows Auto unavailable without Auto effort instead of Auto off", async () => {
	await withCase([PLUGIN, WIRE], DESKTOP, async (c) => {
		const kimi: ModelChoice = { provider: c.provider, model: ids.model(MAX_MODEL), thinking: "max" };
		await c.saveRoleOnServer(fastRole(FAST_ABOUT, kimi, true), "fast");
		await c.openSettings();
		await c.waitRow("fast", "Kimi K3 · max · auto unavailable");
		await c.shot("auto-7-row-unavailable-off");
		await c.openRole("fast");
		await c.has("[data-director-auto-unavailable]");
		await c.gone("[data-director-auto-off]");
		await c.shot("auto-7-note-unavailable-off");
	});
});

it("names xhigh as Pi does, with Auto effort and without it", { skip: NO_AUTO }, async () => {
	for (const plugins of [
		[PLUGIN, AUTO, WIRE],
		[PLUGIN, WIRE],
	])
		await withCase(plugins, DESKTOP, async (c) => {
			const step: ModelChoice = { provider: c.provider, model: ids.model(XHIGH_MODEL), thinking: "xhigh" };
			await c.saveRoleOnServer(fastRole(FAST_ABOUT, step), "fast");
			await c.openSettings();
			await c.waitRow("fast", "Step 5 · xhigh");
			await c.openRole("fast");
			await c.waitText(THINKING, "xhigh");
			const levels = await c.levels();
			assert.deepEqual(levels, [
				...(plugins.includes(AUTO) ? ["auto"] : []),
				"low",
				"medium",
				"high",
				"xhigh",
				"max",
			]);
			const shown = await c.browser.evaluate<string>(`document.querySelector("${MENU}").innerText`);
			assert.deepEqual(
				levels.filter((level) => !shown.split("\n").includes(level)),
				[],
				shown,
			);
			await c.shot(`auto-8-xhigh-${plugins.length}`);
		});
});

it("shows a started worker on Auto at its level in the worker's own view", { skip: NO_AUTO }, async () => {
	await withCase([PLUGIN, AUTO, WIRE], DESKTOP, async (c) => {
		const longcat: ModelChoice = { provider: c.provider, model: ids.model(WORKER_MODEL), thinking: "medium" };
		await c.saveRoleOnServer(fastRole(FAST_ABOUT, longcat, true), "fast");
		const start = `return await tools.lamer217__director__start({ name: "parser", role: "fast", task: "Find the race." })`;
		let started = false;
		c.wire.judge = () => ({ choice: "high" });
		c.wire.answer = (chat) => {
			if (started || wordsOf(chat).includes("You work for a director")) return { say: "Done." };
			started = true;
			return { call: "codemode", args: { code: start } };
		};
		await c.page.open(`/w/${c.pi}?app=pi.coding.app`);
		await c.has('[data-director-button="on"]');
		await c.browser.type("[data-message]", "Fix the importer.");
		await c.browser.click("[data-composer-send]");
		// The worker's row moves to another group as it finishes, away from a press.
		await c.has('[data-subagents-summary-state="resting"]');
		await c.browser.click("[data-subagents-summary]");
		await c.browser.settled("[data-subagents-list]");
		await c.browser.click('[data-subagents-row="parser"] button');
		await c.waitText("[data-subagents-pane] [data-providers-thinking]", "auto · high");
		await c.shot("auto-4-worker");
		assert.deepEqual(
			c.wire.judged.map(({ text }) => text),
			["Find the race."],
		);
		assert.deepEqual(
			c.wire.chats.filter((chat) => wordsOf(chat).includes("You work for a director")).map(({ level }) => level),
			["high"],
		);
	});
});
