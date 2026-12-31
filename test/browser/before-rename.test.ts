// The page after the plugin was renamed, over a Pi that had version 0.8.0 (`roam.director`): the chips in messages sent
// and drafts written then, and what the settings show, there and on a new install. A full page, as the plugin changes
// under it.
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
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { RolesKind } from "../director-0.8.0/contract.ts";
import { PLUGIN, updatable, V080 } from "../plugin.ts";

const SHOTS = process.env.DIRECTOR_SCREENSHOTS;

/**
 * The rows named Director on the settings page of `pi`, opened from its start screen: what each says, and whether its icon
 * is the one the plugin's button has there.
 */
async function directorRows(page: OpenedPage, pi: string): Promise<readonly { says: string; own: boolean }[]> {
	const { browser } = page;
	const icon = await browser.evaluate<string>(
		`document.querySelector("[data-director-button] svg path").getAttribute("d")`,
	);
	await page.open(`/w/${pi}/settings`);
	await browser.wait(`document.body.innerText.includes("Director")`);
	return browser.evaluate(`[...document.querySelectorAll("li")]
		.filter((row) => row.innerText.startsWith("Director"))
		.map((row) => ({
			says: row.innerText.trim(),
			own: row.querySelector("svg path")?.getAttribute("d") === ${JSON.stringify(icon)},
		}))`);
}

it("keeps the chips and drafts of 0.8.0, and shows its settings as the one row there is", async () => {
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

		assert.deepEqual(await directorRows(page, pi), [{ says: "Director", own: true }]);
		assert.doesNotMatch(await browser.evaluate<string>("document.body.innerText"), /A thing/);
		await shot("2-settings");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shows the settings of a new install as one row with the plugin's title and icon", async () => {
	const page = await openPage({ plugins: [PLUGIN], as: owner, viewport: DESKTOP, ownServer: "its own seed" }, context);
	const { browser, server } = page;
	try {
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await page.open(`/w/${pi}?app=pi.coding.app`);
		await browser.wait(`document.querySelector('[data-director-button="set-up"]')`);
		assert.deepEqual(await directorRows(page, pi), [{ says: "Director", own: true }]);
		assert.doesNotMatch(await browser.evaluate<string>("document.body.innerText"), /A thing/);
		if (SHOTS !== undefined) await browser.screenshot(join(SHOTS, "new-install-settings.png"));
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
