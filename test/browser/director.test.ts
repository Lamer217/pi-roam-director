// Director mode through Pi's own pages in Chromium, on a desktop and a phone: setting up a role, starting a session in
// the mode by default or without it, several workers, debrief, turning it off, the default switched off, and a project's
// own settings. The models are Pi's scripted test ones.
// Screenshots go to DIRECTOR_SCREENSHOTS.

import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { PLUGIN } from "../plugin.ts";

const SHOTS = process.env.DIRECTOR_SCREENSHOTS;

const WORKERS = [
	["parser", "fast"],
	["renames", "fast"],
	["docs", "fast"],
	["cache-race", "good"],
	["review", "good"],
];
const START = `return await Promise.all([${WORKERS.map(
	([name, role]) =>
		`tools.lamer217__director__start({ name: "${name}", role: "${role}", task: "Look after ${name}. Report the checks you ran." })`,
).join(", ")}]);`;

for (const [size, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as [string, Viewport][])
	it(`works on a ${size}`, async () => {
		const page = await openPage(
			{ plugins: [PLUGIN, TEST_MODEL_PROVIDER], as: owner, viewport, ownServer: "its own seed" },
			context,
		);
		const folder = await realpath(await mkdtemp(join(tmpdir(), "pi-roam-director-project-")));
		const { browser, server } = page;
		const shot = async (name: string) => {
			await browser.evaluate("document.fonts.ready.then(() => new Promise((done) => setTimeout(done, 900)))");
			if (SHOTS !== undefined) await browser.screenshot(join(SHOTS, `${name}-${size}.png`));
		};
		const has = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
		const gone = (selector: string) => browser.wait(`!document.querySelector(${JSON.stringify(selector)})`);
		const says = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
		const press = async (text: string) => {
			const found = `[...document.querySelectorAll("button, a")].findLast((each) => each.innerText.trim().startsWith(${JSON.stringify(text)}))`;
			await browser.wait(found);
			await browser.evaluate(`${found}.setAttribute("data-press", "")`);
			await browser.click("[data-press]");
			await browser.evaluate(`document.querySelector("[data-press]")?.removeAttribute("data-press")`);
		};
		/** The button's state, and the one chip of ours in the composer, if any. */
		const composer = () =>
			browser.evaluate<{ state: string; pressed: string | null; text: string }>(`(() => {
				const button = document.querySelector("[data-director-button]");
				return {
					state: button.getAttribute("data-director-button"),
					pressed: button.getAttribute("aria-pressed"),
					text: document.querySelector("[data-message]").textContent.replace(/\\s+/g, " ").trim(),
				};
			})()`);
		/** Every state the button was drawn in since the page loaded. */
		const drawn = () => browser.evaluate<string[]>("window.drawn");
		const by = { kind: "person", person: page.as.person } as const;
		const pickModel = async (provider: "first" | "last") => {
			await browser.click("[data-director-role-sheet] [data-providers-model-trigger]");
			await browser.wait(`[...document.querySelectorAll("[data-providers-model]")].length > 0`);
			await browser.evaluate(
				`[...document.querySelectorAll("[data-providers-model='faux-thinking']")].at(${provider === "last" ? -1 : 0}).setAttribute("data-pick", "")`,
			);
			await browser.click("[data-pick]");
			await gone("[data-pick]");
		};
		try {
			const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
			await testModelProvider(
				server,
				{
					workspace: pi,
					by: page.as,
					name: "Workers",
					script: [callAnswer("bash", { command: "sleep 600" }), "Done."],
				},
				context,
			);
			const main = await testModelProvider(
				server,
				{
					workspace: pi,
					by: page.as,
					name: "Main",
					script: [
						callAnswer("codemode", { code: START }),
						"I split this into five pieces. Two need judgement, so they run as good; the rest are fast. I'll check each result as it comes in.",
						"Nothing held the workers up yet: all five are still working.",
						callAnswer("bash", { command: "sleep 600" }),
						"Stopped.",
					],
				},
				context,
			);

			await browser.call("Page.addScriptToEvaluateOnNewDocument", {
				source: `window.drawn = [];
new MutationObserver(() => {
	const button = document.querySelector("[data-director-button]");
	const state = button && button.getAttribute("data-director-button") + ":" + button.getAttribute("aria-pressed");
	if (state && window.drawn.at(-1) !== state) window.drawn.push(state);
}).observe(document, { subtree: true, childList: true, attributes: true });`,
			});

			// No role has a model: the button leads to the settings.
			await page.open(`/w/${pi}?app=pi.coding.app`);
			await has('[data-director-button="set-up"]');
			await browser.click("[data-director-button]");
			await has("[data-director-roles]");
			await says("Needs a model");
			await says("Start new chats in Director mode");
			await has('[data-director-default="on"][aria-checked="true"]');
			await shot("1-settings-new");
			await browser.click('[data-director-role="fast"] button, button[data-director-role="fast"]');
			await has("[data-director-role-sheet]");
			await pickModel("last");
			await browser.settled("[data-director-role-sheet]");
			await shot("2-settings-role");
			await browser.click("[data-director-role-save]");
			await gone("[data-director-role-sheet]");
			await browser.click('[data-director-role="good"] button, button[data-director-role="good"]');
			// The provider picked from last is listed first.
			await pickModel("first");
			await browser.click("[data-director-role-save]");
			await gone("[data-director-role-sheet]");
			await browser.click("[data-director-add] button, button[data-director-add]");
			await browser.type("[data-director-role-name] input, input[data-director-role-name]", "Fast");
			await browser.click("[data-director-role-save]");
			await says("There is already a role named Fast.");
			await browser.escape();
			await gone("[data-director-role-sheet]");
			await shot("3-settings");

			// The start screen is on without a chip; one press takes this chat out, one more puts it back.
			const ask = "Clean up the importer and fix the cache race.";
			await page.open(`/w/${pi}?app=pi.coding.app`);
			await has('[data-director-button="on"]');
			assert.deepEqual(
				(await drawn()).filter((state) => state !== "loading:null"),
				["on:true"],
				"no wrong state",
			);
			assert.deepEqual(await composer(), { state: "on", pressed: "true", text: "" });
			await browser.type("[data-message]", ask);
			assert.deepEqual(await composer(), { state: "on", pressed: "true", text: ask });
			await shot("4-start");
			await browser.click("[data-director-button]");
			await has('[data-director-button="off"]');
			const out = await composer();
			assert.equal(out.pressed, "false");
			assert.match(out.text, /@Director off starts the session without Director mode\W+Clean up the importer/);
			await shot("4b-start-opted-out");
			await browser.click("[data-director-button]");
			await has('[data-director-button="on"]');
			assert.deepEqual(await composer(), { state: "on", pressed: "true", text: ask });
			await browser.click("[data-composer-send]");
			await has('[data-director-line="on"]');
			await says("I split this into five pieces");
			await says("5 running");
			await shot("5-session-workers");
			await browser.wait(`!document.title.includes("@Director")`);

			await browser.reload();
			await has('[data-director-line="on"]');
			await has('[data-director-button="on"]');
			await browser.click("[data-subagents-summary]");
			await has("[data-subagents-list]");
			await shot("6-workers-list");
			await browser.escape();
			await gone("[data-subagents-list]");
			await browser.click("[data-director-debrief]");
			await says("What held you or your workers up?");
			await says("Nothing held the workers up yet");
			await shot("7-debrief");

			await browser.click("[data-director-off]");
			await has('[data-director-button="off"]');
			await gone("[data-director-line]");
			await shot("8-off");

			// The shell is back; while it runs, the mode can't be turned on, and the page says why.
			await browser.type("[data-message]", "Run it yourself.");
			await browser.click("[data-composer-send]");
			await has("[data-composer-stop]");
			await says("sleep 600");
			await browser.click("[data-director-button]");
			await browser.settled("[data-director-refusal]");
			await says("Pi is still working. Turn Director mode on once it finishes.");
			await shot("8b-busy");
			await has('[data-director-button="off"]');
			await browser.escape();
			await gone("[data-director-refusal]");

			// A chat taken out starts without the mode, and one press turns it on.
			await page.open(`/w/${pi}?app=pi.coding.app`);
			await has('[data-director-button="on"]');
			await browser.type("[data-message]", "Hello");
			await browser.click("[data-director-button]");
			await has('[data-director-button="off"]');
			await browser.click("[data-composer-send]");
			await browser.wait(`location.pathname !== "/w/${pi}"`);
			await says("I split this into five pieces");
			await gone("[data-composer-stop]");
			await gone("[data-director-line]");
			await browser.wait(`!document.title.includes("@Director")`);
			await shot("8c-session-opted-out");
			await browser.click('[data-director-button="off"]');
			await has('[data-director-line="on"]');

			// A session without a message shows what the first one will do, and a press there wins.
			const empty = await server.host.root(async (ctx) => {
				const made = await makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{
						workspace: pi,
						name: "Empty",
						input: { model: { provider: main, model: ids.model("faux-1"), thinking: "off" } },
						by,
					},
					ctx,
				);
				return made.workspace;
			}, context);
			await page.open(`/w/${pi}/${empty}`);
			await has('[data-director-line="on"]');
			await has('[data-director-button="on"][aria-pressed="true"]');
			assert.deepEqual(
				(await drawn()).filter((state) => state !== "loading:null"),
				["on:true"],
				"no wrong state",
			);
			await gone("[data-director-debrief]");
			await shot("8d-session-empty");
			await browser.click("[data-director-button]");
			await has('[data-director-button="off"][aria-pressed="false"]');
			await gone("[data-director-line]");
			await browser.type("[data-message]", "Hello");
			await browser.click("[data-composer-send]");
			await says("I split this into five pieces");
			await gone("[data-composer-stop]");
			await has('[data-director-button="off"]');
			await gone("[data-director-line]");

			// The default switched off: the chip turns the mode on, as one press each way.
			await page.open(`/w/${pi}/settings`);
			await press("Director");
			await browser.click("[data-director-default]");
			await has('[data-director-default="off"][aria-checked="false"]');
			await shot("8e-settings-default-off");
			await page.open(`/w/${pi}?app=pi.coding.app`);
			await has('[data-director-button="off"][aria-pressed="false"]');
			await browser.type("[data-message]", ask);
			await browser.click("[data-director-button]");
			await has('[data-director-button="on"]');
			assert.match((await composer()).text, /@Director starts the session in Director mode\W+Clean up the importer/);
			await browser.click("[data-director-button]");
			await has('[data-director-button="off"]');
			assert.equal((await composer()).text, ask);
			await browser.click("[data-director-button]");
			await has('[data-director-button="on"]');
			await shot("8f-start-default-off");
			await browser.click("[data-composer-send]");
			await has('[data-director-line="on"]');
			await browser.wait(`!document.title.includes("@Director")`);

			// A project's own roles.
			const [project, other] = await server.host.root(async (ctx) => {
				const make = async (name: string) => {
					const made = await makeWorkspace(
						await ctx.get(Things, {}),
						Project,
						{ workspace: pi, name, input: { folder: ids.folder(folder) }, by },
						ctx,
					);
					return made.workspace;
				};
				return [await make("Shop"), await make("Docs")];
			}, context);
			await page.open(`/w/${pi}/${project}/settings`);
			await press("Director");
			await has("[data-director-roles]");
			await has('[data-director-default="off"][aria-disabled="true"], [data-director-default="off"][data-disabled]');
			await shot("9-project-inherited");
			await press("Override here");
			await says("Starts with a copy of these settings.");
			await shot("10-project-override");
			await press("Make");
			await has('[data-director-default="off"]:not([data-disabled])');
			await browser.click("[data-director-default]");
			await has('[data-director-default="on"]');
			await browser.click('[data-director-role="good"] button, button[data-director-role="good"]');
			await browser.click("[data-director-role-remove]");
			await press("Remove");
			await gone('[data-director-role="good"]');
			await has('[data-director-role="fast"]');
			await shot("11-project-own");
			await page.open(`/w/${pi}/settings`);
			await press("Director");
			await has('[data-director-role="good"]');
			await has('[data-director-default="off"]');
			await page.open(`/w/${pi}/${project}?app=pi.coding.app`);
			await has('[data-director-button="on"]');

			// Disabled in another project, the button goes from its start screen.
			await page.open(`/w/${pi}/${other}/settings`);
			await press("Director");
			// The page before has a switch too.
			await has("[data-director-roles]");
			await browser.click('[role="switch"]:not([data-director-default])');
			await has('[role="switch"][aria-checked="true"]:not([data-director-default])');
			await page.open(`/w/${pi}/${other}?app=pi.coding.app`);
			await has("[data-composer-send]");
			await gone("[data-director-button]");
			assert.deepEqual(browser.errors, []);
		} finally {
			await page.close(context);
			await rm(folder, { recursive: true, force: true });
		}
	});
