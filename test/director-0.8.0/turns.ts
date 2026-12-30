// In what order the director's calls take effect. What changes who works happens one by one in the session, each a short
// turn. The starts and sends of one worker also stay in a line of their own, and only that line waits while Auto effort's
// judge reads one of them, up to 4 seconds: the turn is given back meanwhile and what was checked in it is checked again.

import { awaitWithContext, type Context, forbidden, withAbortSignal } from "@earendil-works/pi-roam/v1";

/** A start or send that may go ahead: with `judge`, that is asked first, and `go` gets its answer. */
export type Admitted<J, T> = {
	readonly judge?: ((ctx: Context) => Promise<J>) | undefined;
	readonly go: (judged?: J) => Promise<T>;
};

/** A start or send until its last turn ended. `judged`: the judge has it, and a slot is kept for its worker. */
type Pending = { readonly name: string; readonly off: AbortController; judged: boolean };

export class Turns {
	#last: Promise<unknown> = Promise.resolve();
	/** The end of each worker's line, by name. */
	readonly #lines = new Map<string, Promise<unknown>>();
	readonly #pending = new Set<Pending>();

	/** Runs `work` after every earlier turn, so parallel starts are counted one by one. */
	inTurn<T>(work: () => Promise<T>): Promise<T> {
		const mine = this.#last.then(work, work);
		this.#last = mine.catch(() => {});
		return mine;
	}

	/** The workers a slot is kept for while the judge reads what they are to do. */
	get kept(): readonly string[] {
		return [...this.#pending].flatMap(({ name, judged }) => (judged ? [name] : []));
	}

	/**
	 * Starts worker `name` or sends to it, after every earlier such call for it. `admit` refuses or answers how it goes on.
	 * It runs in turn, and once more after a judgement, as anything may have changed: only then does `go` run.
	 */
	inLine<J, T>(name: string, admit: () => Promise<Admitted<J, T>>, ctx: Context): Promise<T> {
		const mine: Pending = { name, off: new AbortController(), judged: false };
		this.#pending.add(mine);
		const before = this.#lines.get(name);
		const done = this.#run(mine, before, admit, withAbortSignal(mine.off.signal, ctx));
		// Also after one that was cancelled in line, those before it come first.
		const end = Promise.allSettled([before, done]).then(() => {
			if (this.#lines.get(name) === end) this.#lines.delete(name);
		});
		this.#lines.set(name, end);
		return done;
	}

	/**
	 * The starts and sends of worker `name` pending now; the answer calls off those still pending when it is called, in
	 * turn, and says whether there were any. They reject with `why`.
	 */
	pending(name: string): (why: string) => boolean {
		const now = [...this.#pending].filter((each) => each.name === name);
		return (why) => {
			const left = now.filter((each) => this.#pending.delete(each));
			for (const { off } of left) off.abort(forbidden(why));
			return left.length > 0;
		};
	}

	async #run<J, T>(
		mine: Pending,
		before: Promise<unknown> | undefined,
		admit: () => Promise<Admitted<J, T>>,
		ctx: Context,
	): Promise<T> {
		const admitted = () => {
			ctx.abortSignal?.throwIfAborted();
			return admit();
		};
		try {
			// Without one, its turn is asked for at once: a pause called after it comes after it.
			if (before !== undefined) await awaitWithContext(before, ctx);
			type First = { readonly answer: T } | { readonly judge: (ctx: Context) => Promise<J> };
			const first = await this.inTurn<First>(async () => {
				const { judge, go } = await admitted();
				if (judge !== undefined) {
					mine.judged = true;
					return { judge };
				}
				return { answer: await this.#ending(mine, go) };
			});
			if ("answer" in first) return first.answer;
			const judged = await first.judge(ctx);
			return await this.inTurn(() => this.#ending(mine, async () => (await admitted()).go(judged)));
		} catch (error) {
			// A call called off says so, whatever the judge made of it.
			throw mine.off.signal.aborted ? mine.off.signal.reason : error;
		} finally {
			this.#pending.delete(mine);
		}
	}

	/** Runs the last of `mine` and ends it within the turn: the next turn no longer finds it. */
	async #ending<T>(mine: Pending, work: () => Promise<T>): Promise<T> {
		try {
			return await work();
		} finally {
			this.#pending.delete(mine);
		}
	}
}
