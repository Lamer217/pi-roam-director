// A Pi of its own from the installed `pi-roam` command: its server and session workers are the processes a person's Pi
// has, its plugins are installed, applied and switched by the command, and the test reaches it as its owner through the
// link the command prints. Everything of it is in a temporary folder, its home and config too: no other Pi is seen or
// touched.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	type Host,
	type PiRoamPrincipal,
	webSocketLink,
} from "@earendil-works/pi-roam/v1";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "pi-roam-director-pi-")));
export const FOLDER = join(ROOT, "pi");
/** Beside it, as a plugin's source may not be in a Pi's own folders. */
export const SOURCES = join(ROOT, "sources");
const COMMAND = fileURLToPath(new URL("../../node_modules/.bin/pi-roam", import.meta.url));
const HOME = join(FOLDER, "home");

const env = {
	...process.env,
	PATH: `${dirname(process.execPath)}:${process.env.PATH}`,
	HOME,
	XDG_CONFIG_HOME: join(HOME, ".config"),
	XDG_DATA_HOME: join(HOME, ".local/share"),
	XDG_STATE_HOME: join(HOME, ".local/state"),
	XDG_CACHE_HOME: join(HOME, ".cache"),
};

/** Runs `pi-roam <args>` on this Pi; its output, also of one that failed. */
async function piRoam(...args: readonly string[]): Promise<{ readonly ok: boolean; readonly text: string }> {
	try {
		const { stdout, stderr } = await promisify(execFile)(COMMAND, [...args, "--dir", FOLDER], { env });
		return { ok: true, text: stdout + stderr };
	} catch (error) {
		const { stdout, stderr } = error as { stdout: string; stderr: string };
		return { ok: false, text: stdout + stderr };
	}
}

/** Signs in through the owner's link in `text`, which `start` and `restart` print, and connects as a page does. */
async function connect(text: string): Promise<Host<PiRoamPrincipal>> {
	const link = /http:\/\/(127\.0\.0\.1:\d+)(\/\S+)#(\S+)/.exec(text);
	assert.ok(link !== null, text);
	const [, at, path, token] = link;
	assert.notEqual(at, "127.0.0.1:8799", "never the person's own Pi");
	const answer = await fetch(`http://${at}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: `http://${at}` },
		body: JSON.stringify({ token }),
	});
	const { token: signIn } = (await answer.json()) as { token: string };
	const host = createHost<PiRoamPrincipal>({ onError: () => {} });
	// Node's own WebSocket takes headers, which its types leave out.
	const options = { headers: { authorization: `Bearer ${signIn}` } } as unknown as string[];
	const socket = new WebSocket(`ws://${at}/chord`, options);
	host.connect(webSocketLink(socket), { principal: { kind: "server" } }, context);
	await host.load([], context);
	return host;
}

export class RealPi {
	#host: Host<PiRoamPrincipal>;
	/** What was done to it and what the command said, in order. */
	readonly log: string[] = [];

	private constructor(host: Host<PiRoamPrincipal>) {
		this.#host = host;
	}

	/** The owner's link to it. */
	get host(): Host<PiRoamPrincipal> {
		return this.#host;
	}

	static async start(): Promise<RealPi> {
		mkdirSync(HOME, { recursive: true });
		const { ok, text } = await piRoam("start", "--port", "0");
		assert.ok(ok, text);
		return new RealPi(await connect(text));
	}

	/** Restarts it: its sessions' workers start again only once they are needed. */
	async restart(): Promise<void> {
		await this.#host.close(context);
		this.#host = await connect(await this.run("restart"));
	}

	/** Stops it and removes all of it; fails unless the command says it is gone. */
	static async remove(): Promise<void> {
		await piRoam("stop");
		const { text } = await piRoam("status");
		assert.match(text, /^not running/);
		rmSync(ROOT, { recursive: true, force: true });
	}

	async close(): Promise<void> {
		await this.#host.close(context);
		await RealPi.remove();
	}

	async run(...args: readonly string[]): Promise<string> {
		const { ok, text } = await piRoam(...args);
		this.log.push(`$ pi-roam ${args.join(" ")}`, text.trim());
		assert.ok(ok, `pi-roam ${args.join(" ")}: ${text}`);
		return text;
	}

	/** As `run`, for a command that is expected to say something is wrong. */
	async failing(...args: readonly string[]): Promise<string> {
		const { text } = await piRoam(...args);
		this.log.push(`$ pi-roam ${args.join(" ")}`, text.trim());
		return text;
	}

	/** Puts the plugin in `source` in folder `name` of the sources, in place of what is there. */
	put(name: string, source: string): string {
		const folder = join(SOURCES, name);
		rmSync(folder, { recursive: true, force: true });
		cpSync(source, folder, { recursive: true });
		return folder;
	}

	install(name: string, source: string): Promise<string> {
		return this.run("plugin", "install", this.put(name, source), "--yes");
	}

	/** How many sessions have a worker. */
	async sessions(): Promise<number> {
		const { text } = await piRoam("status");
		const pids = /^\s+workers\s+(.+)$/m.exec(text)?.[1] ?? assert.fail(text);
		return pids === "none" ? 0 : pids.split(/[\s,]+/).length;
	}

	/** The process ids `status` names: the server's, and each session worker's. */
	async processes(): Promise<string> {
		const { text } = await piRoam("status");
		return text
			.split("\n")
			.filter((line) => /^\s+(pid|workers|session)|pid \d+/.test(line))
			.join("\n");
	}
}
