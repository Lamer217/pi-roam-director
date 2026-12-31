// The plugins as an install has them: their own files, in a folder outside this one. Pi's plugin build refuses Pi Roam's
// files under the plugin's own node_modules, where the dev dependency is.

import assert from "node:assert/strict";
import {
	cpSync,
	existsSync,
	globSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const folders: string[] = [];
// Once for the file: one within a hook would run at that hook's end.
after(() => {
	for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function installed(source: string): string {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "pi-roam-director-plugin-")));
	for (const file of globSync(["*.{ts,tsx,css,json}", "{api,auto-effort,vendor}/*"], { cwd: source }))
		cpSync(join(source, file), join(folder, file));
	folders.push(folder);
	return folder;
}
const fixture = (name: string) => installed(fileURLToPath(new URL(`./${name}/`, import.meta.url)));

export const PLUGIN = installed(ROOT);

/** 0.9.0, whose settings alone had another name: its settings' server side. */
export const V090 = fixture("director-0.9.0");
/**
 * The versions from before the plugin was renamed, `roam.director`: 0.8.0 whole, and the settings alone as 0.2.0 and 0.3.0
 * stored them.
 */
export const V080 = fixture("director-0.8.0");
export const V030 = fixture("director-0.3.0");
export const V020 = fixture("director-0.2.0");

/** This plugin with `was` in its file `name` replaced by `is`. */
export function edited(name: string, was: string, is: string): string {
	const folder = installed(ROOT);
	const text = readFileSync(join(folder, name), "utf8");
	assert.ok(text.includes(was), `${name} has ${was}`);
	writeFileSync(join(folder, name), text.replace(was, is));
	return folder;
}

/** A plugin's folder whose version is changed in place, for the next Apply or restart. */
export type Install = { readonly folder: string; readonly put: (version: string) => void };

export function updatable(version: string): Install {
	const folder = installed(version);
	const put = (from: string) => {
		for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true });
		cpSync(from, folder, { recursive: true });
	};
	return { folder, put };
}

const named = (folder: string, name: string) =>
	existsSync(join(folder, "plugin.json")) &&
	(JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")) as { name?: string }).name === name;

/**
 * Auto effort's source, a repository of its own: `AUTO_EFFORT`, else beside this one. Version 0.9 or later, whose name
 * Director looks for. This plugin never needs it; the tests of the two together do.
 */
export const AUTO_SOURCE = [process.env.AUTO_EFFORT, "../pi-roam-auto-effort"]
	.flatMap((path) => (path === undefined ? [] : [resolve(ROOT, path)]))
	.find((path) => named(path, "lamer217.auto-effort"));
/** Why such a test is skipped, or `false`. */
export const NO_AUTO = AUTO_SOURCE === undefined && "Auto effort 0.9 isn't here: name its folder in AUTO_EFFORT";
export const AUTO = AUTO_SOURCE === undefined ? "" : installed(AUTO_SOURCE);

/** A stand-in for Auto effort 0.8, which other plugins find under its old name alone: see its `worker.ts`. */
export const AUTO_080 = fixture("auto-effort-0.8");

/** A stand-in for Agent Reach's account tools: see its `worker.ts`. */
export const ACCOUNTS = fixture("accounts");

/** A test-only model provider whose requests go to a server of the test's: see its `contract.ts`. */
export const WIRE = fixture("wire-provider");

/** A test-only plugin: see its `worker.ts`. */
export const DIRECT_TOOLS = fixture("direct-tools");
