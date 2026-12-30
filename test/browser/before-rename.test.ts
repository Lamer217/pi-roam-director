// The page after the plugin was renamed, over a Pi that had version 0.8.0 (`roam.director`): the chips in messages sent
// and drafts written then, and what the settings show. A full page, as the plugin changes under it.
// Screenshots go to DIRECTOR_SCREENSHOTS.

import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	type ThingId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { RolesKind } from "../director-0.8.0/contract.ts";
import { PLUGIN, updatable, V080 } from "../plugin.ts";

const SHOTS = process.env.DIRECTOR_SCREENSHOTS;

it("keeps the chips and drafts of 0.8.0, and shows its settings as a row nothing uses", async () => {
	const plugin = updatable(V080);
	const page = await openPage(
		{ plugins: [plugin.folder, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, ownServer: "the plugin changes" },
		context,
	);
	const { browser, server } = page;
	const has = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
	const shot = async (name: string) => {
		if (SHOTS !== undefined) await browser.screenshot(join(SHOTS, `before-rename-${name}.png`));
	};
	/** The plugin's chips in `place`: their types and words. */
	const chips = (place: string) =>
		browser.evaluate<string[]>(
			`[...document.querySelectorAll(${JSON.stringify(`${place} [data-mention-type]`)})].map((chip) => chip.getAttribute("data-mention-type") + " " + chip.innerText.replace(/\\s+/g, ""))`,
		);
	try {
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by: page.as, name: "Main", script: ["Sure."] },
			context,
		);
		await server.host.root(async (ctx) => {
			const { thing } = await ctx.get(OneThing, { kind: ids.kind(RolesKind.name) });
			const settings = await until(thing as NativeWatchable<string>, (id) => id !== "", within("the settings", ctx));
			const params = { workspace: pi, thing: settings as ThingId as never };
			const role = {
				name: "fast",
				about: "",
				model: { provider, model: ids.model("faux-1"), thinking: "off" as const },
			};
			await withTicks(await ctx.get(RolesKind.contract, params), "edit")!.saveRole({ was: "fast", role }, ctx);
		}, context);

		// One message sent without the mode, and a draft that says the same.
		await page.open(`/w/${pi}?app=pi.coding.app`);
		await has('[data-director-button="on"]');
		await browser.type("[data-message]", "Say hello");
		await browser.click("[data-director-button]");
		await has('[data-director-button="off"]');
		await browser.click("[data-composer-send]");
		await browser.wait(`location.pathname !== "/w/${pi}"`);
		await browser.wait(`document.body.innerText.includes("Sure.")`);
		const session = await browser.evaluate<string>("location.pathname + location.search");
		const sent = await chips("body");
		assert.deepEqual(sent, ["roam.director.off @Directoroff"]);
		await page.open(`/w/${pi}?app=pi.coding.app`);
		await has('[data-director-button="on"]');
		await browser.type("[data-message]", "Another one");
		await browser.click("[data-director-button]");
		await has('[data-director-button="off"]');

		plugin.put(PLUGIN);
		await server.apply(context);
		await page.open(session);
		await has("[data-mention-type]");
		assert.deepEqual(await chips("body"), sent);
		await has('[data-director-button="off"]');
		await shot("1-sent");

		await page.open(`/w/${pi}?app=pi.coding.app`);
		await has('[data-director-button="off"]');
		assert.deepEqual(await chips("[data-composer]"), sent);
		await browser.click("[data-director-button]");
		await has('[data-director-button="on"]');
		assert.deepEqual(await chips("[data-composer]"), []);
		await browser.click("[data-director-button]");
		await has('[data-director-button="off"]');
		assert.deepEqual(await chips("[data-composer]"), ["lamer217.director.off @Directoroff"]);

		await page.open(`/w/${pi}/settings`);
		await browser.wait(`document.body.innerText.includes("Director")`);
		await shot("2-settings");
		const shown = await browser.evaluate<string>("document.body.innerText");
		// Pi's name for a thing of a kind no plugin has.
		assert.equal(shown.match(/^Director$/gm)?.length, 2);
		assert.match(shown, /^Director\nA thing$/m);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
