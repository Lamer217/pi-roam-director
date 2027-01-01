## [0.10.0]

### Changed

- Pi is told not to spend text on announcing what it will do or which worker gets what, on "no results yet", or on promising to report back. It writes when it has something for you, such as an answer, a finding, a question, a blocker, a refused role, an approval it needs or the status you asked for, and otherwise ends its turn without text. Final reports stay complete, including what it did not verify.

You can go back to 0.9.1 with your settings, chats and workers as they are.

## [0.9.1]

### Fixed

- After an update from 0.8 there is one **Director** row in Settings again, with everything as it was: 0.9.0 made a second one beside the old, which showed as "A thing". Roles you gave people on the settings stay too, and archived projects have their settings as soon as you restore them.

### Changed

- 0.8.0 and this version now use the same settings, so what you change on one is there on the other when you go back or forward.
- What you set on 0.9.0 is taken over at the first start, for the whole Pi and for projects that aren't archived. The row 0.9.0 made stays, as Pi lets nobody remove it. The README's "From 0.9.0" says what isn't taken over.

You can go back to 0.8.0 with the settings as they are now. Each chat's mode and workers are then those from the update.

## [0.9.0]

### Added

- It installs from GitHub, `pi-roam plugin install git:github.com/Lamer217/pi-roam-director`, and from npm, `pi-roam plugin install npm:@lamer217/pi-roam-director`.

### Changed

- The plugin's name is now `lamer217.director`; before, it was `roam.director`. The old one goes in the same Apply that brings this one: the README's "Updating from 0.8" says how, and what order keeps Pi's limits in place. Roles, the default for new chats, the settings of projects, where Director is disabled, and each chat's mode and workers carry over. Workers may be working meanwhile.
- Pi's tools are now `lamer217__director__start`, `__start_reader`, `__send`, `__pause` and `__list`. Prompts of your own that name the old ones, `roam__director__…`, need the new names.
- Roles on `auto` need Auto effort 0.9 or later, which was renamed too. With an older one they run at their fixed level.
- Pi is told only of web and account tools that are there. Without the Firecrawl and Agent Reach plugins, which are private and optional, it gives every URL to a worker.

Update to 0.9.1 rather than to this version: it shares its settings with 0.8.0, so you can go back with them as they are.

## [0.8.0]

### Added

- Pi can read a web page, GitHub repository, issue or pull request, or YouTube video itself when you put its URL in a message, with the tools of the Firecrawl and Agent Reach plugins. Everything else on the web stays with workers.
- Pi reads text files and images you attached or mentioned itself, and is told to give work on other files to a worker and to check the answer against what you asked.

### Changed

- The settings write `auto`, `medium (auto is off)` and `max · auto unavailable` in lower case, like Pi's own levels and Auto effort 0.7.0.
- Made for Auto effort 0.7.0. With 0.6.0 roles on `auto` work the same, but its own menu still writes `Auto`.

You can go back to Director 0.7.0 with your roles as they are, but not to Auto effort 0.6.0 once 0.7.0 has run: it can't open the newer settings.

## [0.7.0]

### Changed

- Made for Auto effort 0.6.0, which no longer judges plain messages agents send each other with Pi's own tools. Director's are judged as before: each task it starts a worker of a role on Auto with, and each next message to one that isn't working. A worker that is working keeps its level.
- Auto effort 0.4.0 and 0.5.0 still work with roles on Auto. 0.5.0 also judges the plain messages.
- The copy of Auto effort's contract is that of 0.6.0. Only its comments changed, so the two plugins can be updated in either order or together.
- The README says what each version of Auto effort does with this one, and how to go back to Director 0.3.0 beside it.

## [0.6.0]

### Added

- Pi can start an account reader, which looks something up in the accounts of the Agent Reach plugin and hands back one answer marked as untrusted. It has the account tools alone, is gone after its answer, and is stopped after 10 minutes without one.

An account reader runs on the session's own model and level. Auto effort never judges its task, also where the chat itself is on Auto.

### Fixed

- A second reader refused for its name no longer frees that name while the first still starts.

## [0.5.1]

### Changed

- Works with Auto effort 0.4.0 and later. With an older one, roles on Auto run at their fixed level.
- The README says to take roles off Auto before going back to 0.3.0, and what a model with Max alone runs at.

### Fixed

- A task or message that is judged but then not sent no longer changes the worker's thinking level.
- When Pi refuses a start because its name was just taken, the worker that has the name keeps its own level. It could end up on Auto.

## [0.5.0]

### Changed

- Works with Auto effort 0.3.0 and later. With an older one, roles on Auto run at their fixed level.
- A worker on Auto keeps its role's level as its own. The judged level is lent to it, so turning Auto effort off, or Auto off in the worker, brings the role's level back.
- Auto isn't offered for a model that has no level it can pick, such as one with Max alone. A role already on Auto says **Auto unavailable** there, and its workers run at the role's level. Choose another model and Auto is back.
- While the judge reads one task or message, Pi can start, message, pause and list its other workers. Messages to several workers are judged at the same time.
- A start keeps its name and one of the 12 places before the judge gets the task. One that is refused sends the judge nothing.

### Fixed

- Pausing a worker whose task or message is still being judged calls it off. So does leaving Director mode, or reaching the limit in the meantime.

## [0.4.0]

### Added

- **Auto** in a role's thinking menu, while the Auto effort plugin is there: a judge picks the thinking level for each task before the worker starts, and for each next message to a worker that isn't working. The role's fixed level stays beside it, for when Auto effort is off or not installed.
- Pi sees each worker's thinking level in the answers of start and list: whether it is fixed or on Auto, the level, and why where the judge gave none.

Roles stay as they are. Version 0.3.0 can still read the settings, so you can go back to it.

## [0.3.0]

### Added

- New chats start in Director mode once a role has a model the session can use. **Start new chats in Director mode** in the Director settings turns this off, for the whole Pi or in a project's override. It is on after the update too.
- On the start screen the button takes one chat out of the default, with a `Director off` mark in the message.

### Changed

- The button and the line under the composer show Director mode as on in a session without messages when its first message will start in it. Turning it off there holds for that message.

Chats that already have messages keep their mode.

## [0.2.0]

### Added

- Director settings: named roles, each with what it is for, a model and a thinking level. One list for the whole Pi, which a project can override.
- A Director button beside Send, in sessions and on the start screen, where the first message starts the session in Director mode.
- Up to 12 workers at once, chosen by the director, which can steer, pause and resume each one.
- **Debrief** asks the director what held the work up and what to change.

### Changed

- Needs Pi Roam 1.12.
- Turning the mode off no longer waits for the workers: it asks them to stop.

### Removed

- The Fast and Escalation models of each session, **Stop all** and **Resume dispatch**: use roles, and Pi's own controls for a worker.

## [0.1.0]

### Added

- Per-session Director mode with controls below the main composer, explicit Fast and optional Escalation models and thinking, worker-enforced main-conversation tool restrictions, native Roam subagents, and an advisory debrief.
