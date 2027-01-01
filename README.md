# Director mode

A [Pi Roam](https://pi.dev) plugin. In Director mode Pi plans, hands out the work and checks it, while workers on the models you choose do it. Pi can't write files or run commands itself while the mode is on.

It is a community plugin, not an official Pi Roam or Earendil plugin.

![A chat on a desktop in Director mode: Pi says what its three workers do, and the Subagents list shows them running on the models of their roles](docs/desktop.png)

<img src="docs/phone.png" width="300" alt="The Director settings on a phone: the switch Start new chats in Director mode, and the roles fast, good and reviewer, each with its model, thinking level and what it is for">

The person and the chat in the pictures are made up.

## Install

You need Pi Roam 1.12 or newer (tested on 1.12.0). On the machine it runs on, from GitHub:

```sh
pi-roam plugin install git:github.com/Lamer217/pi-roam-director
```

That follows the repository. To stay on one version, name its tag:

```sh
pi-roam plugin install git:github.com/Lamer217/pi-roam-director@v0.10.0
```

Or from npm:

```sh
pi-roam plugin install npm:@lamer217/pi-roam-director
```

**Add plugin** on the Plugins page takes the same `git:` and `npm:` sources.

In Pi Roam the plugin's name is `lamer217.director`. The code is at [github.com/Lamer217/pi-roam-director](https://github.com/Lamer217/pi-roam-director). If you had it under its old name, `roam.director`, see [Updating from 0.8](#updating-from-08) first.

## Set it up once

Open **Settings → Director** and choose a model and thinking level for at least one role.

A role is a kind of worker: a name, what to use it for, and a model. It starts with `fast` (mechanical work) and `good` (work that needs judgement), both without a model. Change, add or remove roles as you like; Pi picks one for each worker by its description. A role may use the same model as Pi itself.

Once a role has a model, new chats start in Director mode. To start them without it, switch off **Start new chats in Director mode** at the top of the same settings. Chats that already have a message stay as they are either way.

The settings apply to the whole Pi. For other roles or another default in one project, open **Director** in the project's settings and press **Override here**. **Disable here** takes the button away there, and new chats there start without the mode.

## Use it

The forked arrow beside Send shows whether Director mode is on, and a press changes it.

- **On the start screen** a press is for this one chat: it puts a `Director off` mark in your message, and the new session starts without the mode. Where new chats start without it, the mark is `Director` and turns it on. Press again to take the mark out.
- **In a session** it turns the mode on or off. While it is on, the line under the composer says so. Only that session changes, and it stays that way after a reload or restart.
- With no role ready to use, the button opens the settings.

Your first message settles the mode of a chat; after that only the button or **Turn off** changes it. Chats that an agent or a plugin starts are never switched on by themselves.

Then write as usual. Pi decides how many workers to start, up to 12 working at once; idle, paused and finished ones don't count. It can steer, pause and resume each one. They show in Pi's own **Subagents** list, where you can watch, stop or message them yourself.

Pi is told to write only when it has something for you: an answer, a finding you can use now, a question, a blocker, a refused role, an approval it needs, or the status you asked for. Otherwise its turn ends without text, for example after it starts a worker. Workers may then still be working: the **Subagents** list shows them.

Pi reads text files and images you attached or mentioned itself. It is told to give work on other files, such as a PDF or a spreadsheet, to a worker and to check its answer against what you asked.

**Debrief** sends Pi an ordinary message asking what held the work up, what was missing and what one thing to change, with the exchanges behind it.

**Turn off** gives Pi its tools back. It has to wait until Pi finishes its turn.

## What Pi may still do itself

While it directs, Pi can read files, search and read this conversation's history, read Pi Roam's docs, and start, message, pause and list its workers. It can ask you for Admin at a place in Pi, which you approve or decline, and give that role back. Every other tool is refused, also from Code mode.

Its workers have their usual tools. The limits are for Pi alone, and hold only while the plugin is on: turn the mode off before you turn off or remove the plugin.

## Optional: other plugins it works with

Director needs none of these. It names their tools to Pi only while they are there, and works the same without them.

### Auto effort: a judge picks the thinking level

With [Auto effort](https://github.com/Lamer217/pi-roam-auto-effort) 0.9 or later installed and on, a role's thinking menu also has `auto`. A judge then reads each task Pi gives a worker of that role, before the worker starts, and picks the level for it. Pi's next message to a worker that isn't working is judged the same way. One that is working keeps its level until it is done.

What workers write to each other isn't judged: the one that gets it answers at the level Auto effort chose last for it.

- The settings show such a role as `auto`. It keeps its fixed level beside that. Workers run at it while Auto effort is off, not installed or older than 0.9, and the settings then say, for example, `medium (auto is off)`.
- Picking a fixed level takes the role off `auto`. Changing the model doesn't.
- A model with no level Auto effort can pick, such as Kimi K3 with `max` alone, has no `auto` in its menu. A role already on `auto` then says `max · auto unavailable`, and its workers run at that level until you choose another model.
- Auto effort goes up to `xhigh` and never picks `max`. A role at the fixed level `max` runs at `max`, also on a model that has no other level.
- The words of the task or message go to the judge's provider; Auto effort's own README says which. If the judge fails or takes over 4 seconds, the work starts anyway: a new worker at `high` or the nearest level below it, another at the level Auto effort chose last. A start Pi is refused, for a taken name or because 12 are working, sends the judge nothing.
- A worker on `auto` says so in its own view, for example `auto · high`. Pick a level in that menu and it stays, whatever Pi sends next. What you write there yourself is judged too; a level you pick, or `auto` turned off, while the judge still reads that counts from the next request.
- Use that menu to turn `auto` off. Choosing the level the worker already has as its own somewhere else, such as with a slash command, leaves it on `auto`.

Judging holds up only the worker it is for. Pi can meanwhile start, message, pause and list the others, and several tasks or messages are judged at the same time. A worker being judged counts as working. If Pi pauses it, you press Stop or leave Director mode, or others fill all 12 places before the judge answers, that task or message isn't sent.

Install, turn off or remove either plugin first, as you like.

### Private plugins: Firecrawl, Agent Reach, SearXNG

These are plugins of the author's own Pi. They aren't published, aren't part of this one and aren't needed. Where plugins with their tools are installed:

- **Firecrawl and Agent Reach:** Pi can read a web page, GitHub repository, issue or pull request, or YouTube video itself when you put its URL in one of your messages. Links in the page, searches and any other URL go to a worker. Without them every URL goes to a worker.
- **Agent Reach's account tools:** Pi can start an account reader. It looks up one thing in your X, LinkedIn, Facebook or Instagram account with those tools alone, hands its answer back marked as untrusted, and is archived. It takes no second message, counts toward the 12, and is stopped if it hasn't answered after 10 minutes. It runs on the session's own model and level, and Auto effort never judges its task.
- **SearXNG:** its search stays with the workers.

## Good to know

- Turning the mode off, or pausing a worker, asks workers to stop. One may still finish a step, or start again from a message already on its way. The page says so while it isn't sure.
- If Pi can't read the settings and models within 5 seconds of a chat's first message, that chat starts without Director mode. Press the button to turn it on.
- A role without a model, or with one the session can't use, is refused and Pi tells you. A worker never runs on Pi's own model instead.
- A worker keeps the model it started with when you change its role, and stays on `auto` or off it.
- With Auto effort turned off, workers that were on `auto` go back to their role's level, also in the middle of their work. Turned on again, they are on `auto` again. In a session that isn't running when you turn it off, a worker may keep the level Auto effort chose last until you pick one.
- The limit of 12 holds for what Pi starts. A message from you or from another worker can go over it.
- Workers share the session's folder. Pi is told to give parallel writers separate files or Git worktrees; nothing enforces it.
- Pi can only open files by path while directing: it has no search of its own and asks a worker instead.
- There is no `/direct`: Pi Roam 1.12 doesn't let a plugin add its own slash commands. A prompt template of that name works, but doesn't turn the mode on.
- It needs Code mode and Subagents switched on. Without them the mode still restricts Pi, which then can't start workers.

## Updating from 0.8

Up to 0.8 the plugin was named `roam.director`. For Pi Roam it is another plugin since, so the old one goes in the same Apply that brings this one. Nothing has to be set up again:

- The settings are the same ones as before, for the whole Pi and for every place with settings of its own: the roles, those on `auto` too, **Start new chats in Director mode**, where Director is disabled, and whom you gave a role on them. Archived projects have theirs when you restore them.
- Each chat's mode carries over: on stays on, off stays off, with the same workers under the same names.
- The marks in messages you sent and in drafts still show and still count.

### Do it

It takes one Apply and no restart. Workers may be working meanwhile: they go on and report to Pi. The best moment is while Pi itself isn't in the middle of an answer: a worker it is just starting on `auto` can be refused then, and has to be started again.

1. For a copy to fall back on, stop Pi, copy the folder that `pi-roam paths` names as `data`, and start Pi again.
2. **Installed from a folder:** put the files of 0.10.0 in that same folder, in place of all the old ones (`git checkout v0.10.0` does it in a clone). Then run `pi-roam apply`, or press **Apply** on the Plugins page. That page may say the plugin needs an install; it doesn't.

   **To install from GitHub or npm instead:** install 0.10.0 first, with a command from [Install](#install). It says `not rolled out yet` and `served twice`, as the old one is still there. Then run `pi-roam plugin remove <the old folder>`, which brings 0.10.0 in. Between the two Pi keeps its limits but can't reach its workers. **Keep to this order:** with the old one removed first, Pi has no limits until 0.10.0 is installed.
3. Update Auto effort to 0.9 or later as well, if you use it. Both can go in the same Apply. Until then roles on `auto` run at their fixed level.
4. Look at **Settings → Director** for your roles, and at a chat that was in Director mode: the line under the composer still says so. Ask Pi there to list its workers.

A chat that isn't open is carried over when it is next opened.

Pi's tools have new names, `lamer217__director__start` and so on, instead of `roam__director__start`. Pi learns them by itself. Change them in prompts of your own that name them.

### Go back to 0.8.0

The same way: put the files of 0.8.0 back in the folder and apply, or install that folder first and then remove this one. Update Auto effort back too, as 0.8.0 finds only its version 0.8 or older.

The settings stay as they are, with everything you changed since, in both directions. Each chat's mode and workers are kept apart, so 0.8.0 has those from the update:

- Chats that were in Director mode at the update are in it again, also those you turned off since. Chats you started since are not.
- Workers Pi started since stay in the **Subagents** list, but Pi doesn't list them as its own.
- Marks in messages sent since show as plain words.

When you come forward again, each chat has the mode and workers it had here. What you changed about them on 0.8.0 isn't taken over, except in chats you never opened here.

### From 0.9.0

0.9.0 was out for a few hours and kept its settings apart from the older ones. The first start of 0.9.1 or later takes over what you set there, for the whole Pi and for every project that isn't archived, and it counts instead of what 0.8 had. Projects archived at that moment are not imported, and the row marked "A thing" that 0.9.0 leaves in Settings stays, as Pi lets nobody remove it. Where you disabled Director on 0.9.0, or whom you gave a role on its settings, isn't taken over: do that again.

## Develop

Node 26.15.1 or newer.

```sh
npm install --ignore-scripts --no-package-lock
npm run format
npm run check       # types, Biome, pi-roam plugin check
npm test
npm run test:page   # needs Chrome or Chromium (CHROMIUM_BIN names one)
npm run test:apply  # updates and rolls back a real Pi in a temporary folder
```

The tests start Pis of their own in temporary folders, with Pi Roam's test models or a model server of their own on 127.0.0.1. They need no other plugin. `DIRECTOR_SCREENSHOTS=<folder>` saves screenshots of the page tests, and `APPLY_LOG=<file>` what the commands of `test:apply` said.

Tests with the real Auto effort need its source, version 0.9 or later: in the folder `AUTO_EFFORT` names, else in `pi-roam-auto-effort` beside this one. Without it they are skipped. `auto-effort/` is a copy of its `api/`; when that changes, a test fails until you copy it again.

- The settings keep the names of `roam.director` for good: `contract.ts` and `stored-settings.ts` say why, and a test fails when one changes.
- What an older install keeps, and how: `mode-before.ts`, `import-0.9.0.ts`, and the tests `mode-before` and `settings-before`. The old versions they start from are in `test/director-0.2.0`, `-0.3.0`, `-0.8.0` and `-0.9.0`.
- The pictures above: `test/browser/pictures.ts`.

## License

[MIT](LICENSE)
