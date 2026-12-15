# Decisions and open items

## Decided in this slice

**Deno runs the hub and its plugins.** The deciding test was whether a runtime can hold a plugin to its
declared permissions. Deno refuses, by default, every file read and write, environment read, subprocess,
outbound connection, listener, system query and native library, and grants only the addresses on the command
line. Node 22, the version tested, has a permission system for files and subprocesses but nothing for the
network, so a plugin could reach any address. The evidence is `tests/isolation_test.ts`.

**Plugins and phones use different ports.** Phones connect on a public port. Plugins connect on a second port
bound to this computer only, and a plugin's permission covers that port alone. A plugin therefore cannot pose
as a phone or read the log over HTTP.

**A one-time token ties a process to its manifest.** The hub gives each process a token at start. A hello
without it, or with an identity that differs from the manifest, is refused.

**The log records one entry per value, not per message.** A drag of 200 moves may need only a dozen commands.
It is logged as a dozen sent and a dozen confirmed entries, and each sent entry carries a count of the moves
it replaced. Every move is accounted for without 200 rows.

**People are IDs in the log.** Entries carry `person:p1`, never a name, so the log can be scrubbed or shared
later without rewriting it.

**A plugin's imports are checked before it runs.** Deno loads a program's imports without asking for file
permission, so a plugin could read any JSON or code file on the computer by importing it. The hub now lists a
plugin's imports first and refuses the plugin if any resolve outside its own folder or the hub's `sdk/`,
following links to where they really point. Found by testing, after the first version shipped without it.

**Memory, processor and message limits are enforced by the hub watching, not by the operating system.** Deno's
own memory flag covers the script heap only; a plugin held 600 MB in buffers under a 32 MB cap. The hub now
reads each plugin's real memory and processor time four times a second and stops one that is over. This is a
soft limit: a plugin can overshoot for up to a quarter of a second. On Linux a hard limit is possible
(`prlimit --data` stopped the same test), but it needs a floor of several hundred megabytes for Deno itself,
so it was left out for now.

**Three strikes, then held.** A plugin stopped for a limit three times in ten minutes is not restarted until a
person releases it. The release is logged with who did it.

**A plugin has a log budget.** Entries a plugin causes directly (events, bad messages, health changes, changes
at the device) are limited to 100 at once and 20 a second. Past that the hub writes one entry saying how many
were left out. Entries for commands the hub sent are not limited, because the hub already limits those.

**One log entry per board-side message.** A scene recall that moves 1,500 values is one entry holding all of
them.

**The hub names no capability.** A capability is a definition file. Drivers are checked against it, screens
are scoped by it, and the conformance test reads it. The first version had the soundboard written into the hub
and the contract; that was a sound hub with plugins, not a plugin hub.

**Keys carry their capability.** A value is named `console/input/3/bus/5/level`, so a driver with two
capabilities needs no extra bookkeeping and the hub can scope a screen by looking at the first part of the
key.

**A screen is a real web page in a sandbox, not a description drawn from fixed components.** This lets any web
developer contribute with any tools, and keeps the ear-mix gestures possible. The sandbox pays for it: the
page is served with a policy that gives it no origin and no network, it is framed by the hub's own page, and
the hub refuses any browser connection that is not from its own page. Screens described as data can be added
later as one more screen. The evidence is `tests/browser/screen_sandbox.py`, run in Chrome.

**A screen never says who the person is.** The hub's shell page does. A screen that tries is ignored.

**Skills are listed, never run.** A skill is a folder in the Agent Skills format with a manifest. The hub
checks its shape and puts it in the catalog.

**The conformance test is generic.** It is written against capability definitions, so a driver for a kind of
device nobody has thought of yet can be proven without new test code.

**The hub owns people and sign-in.** One list of people, read by every plugin and kept by none. Signing in
belongs to the hub's own pages; a plugin never sees a PIN, a password or a session. PINs and passwords are
stored through scrypt, sessions and invitations as hashes, so nothing in the database can be read back or
replayed.

**A new hub is claimed with a code shown only where it runs.** Whoever enters it becomes the first superuser.
The code is not in the log and stops working once used.

**The team chooses PIN or password.** A superuser sets the kind and the shortest length, and may hold
superusers to a stricter rule. Easy PINs (one digit repeated, a run) are refused. Five wrong tries start a
wait that doubles up to 15 minutes. A wrong PIN and an unknown name get the same answer.

**People join by invitation.** A superuser adds a name and hands over a one-time code. The person chooses
their own PIN or password, and that device is remembered until someone revokes it. A superuser can reset a
sign-in to a temporary one that must be changed at next use; the log records who reset whom and never the
secret.

**Superuser is the only built-in role, and a hub always has one.** Any person can be made a superuser by
another. The last one cannot be demoted, turned off or removed. Handing out roles, changing the sign-in rule,
resetting someone's sign-in and taking a device out of Listen each ask for the superuser's own PIN again.

**Every other role is data.** Plugins declare abilities; a role is a name and a set of them. An ability lists
the capabilities and values it covers, so the hub enforces it without knowing what the screen is for.

**Abilities can be limited to a person's own values.** A key such as `input/*/bus/{ears}/level` is filled from
the person's slots, set by a superuser. The hub filters what a screen is told and refuses what it may not set.
A screen is never trusted to hide or disable anything.

**A superuser gets everything a screen uses, and nothing beyond it.** Even a superuser cannot make a screen do
what its manifest did not declare.

**Access changes at once.** Changing a person's roles or slots, signing them out, or turning them off closes
their open connections.

**The hub's own API is for its own pages.** Requests must be JSON from the hub's own origin, the session
cookie is hidden from scripts and never sent from other sites, and screens, which have no origin, cannot call
it at all.

**A Companion module runs unchanged, inside the same sandbox as any driver.** The bridge and the module share
one process with the permissions on its command line: the network a superuser allowed and read access to its
own folder. No write, no environment, no subprocess. The module is shown an empty environment and its messages
to "Companion" are answered by the bridge. A test module tries all of it and is refused each time. Where
Companion would give a module the whole network, this hub makes the grant visible.

**A module is told no in a way it can take.** Modules are written for a place where they may run programs and
ask the computer about itself, and the libraries they use do both without a second thought: to learn a
device's network card, or to tell a device who is calling. The sandbox refuses all of it, and that does not
change. But it refused in the middle of the attempt, in words about something else, where no module could
catch it, and a module that only wanted to be polite to a television stopped working. So the bridge answers
first, for every module alike. Running a program fails the way it does on a computer that lacks the program,
with an error handed to the module where it expects one, and the program's name, never what was passed to it,
is noted once. Questions about the computer get the same plain answers on every hub. Whether a file outside
the module's folder is there is answered no. A refusal that still gets through is said in words about what the
module tried, and the device is called less than it could be, not down: the module is still running.

**A driver can ask the hub to keep something for it, and nothing else can read it.** A driver stores nothing:
it cannot write a file, and that does not change. But a device that is paired hands over something to show
next time, and a driver that forgot it would have to be paired again after every restart, which is every time
someone saves its settings. So a driver may send the hub one thing to keep, and is handed it back when it next
starts. It is kept apart from the device's record, because the record is shown on pages, written to the
device's file and told to anything listening, and this is where a pairing lives. The log says that something
was kept and how large, never what. It goes when the device is removed.

**A driver may fill in its own settings, and not the ones that decide what it reaches.** A module that pairs
checks its own Paired box and fills in the network card it found, and Companion shows that in the form. If the
hub did not, the form would say Unpaired about a paired device, and saving it would unpair it. So a driver may
fill in settings from its own form, held to what a person could type there. Two things a person may do and a
driver may not: fill in a secret, and change a setting that a network grant is written in terms of. A driver
that could move its own `host` would be granting itself the network. The log says which settings a driver
filled in, as it does for a person, and which it was refused.

**For a Companion module, both are what `saveConfig` becomes.** A module saves its whole settings as one
thing. The bridge keeps all of it for the module, and fills in the form with the parts a person could have
typed. When the module starts, the form's settings are the hub's and everything else is what the module kept.
What a module saves as it starts, before it has been told anything, is only its defaults, and replaces
nothing.

**An action is taken as begun, not waited on.** A press waited for the module to finish the action, and gave
up after a second and a half. An action that pairs does not finish until someone has typed a code, so pressing
it looked like a failure while it was working. Companion does not wait on an action. After that second and a
half a press is now answered as begun, and an action that fails later is noted in the log.

**A slider can do an action that takes a number.** Many devices take a volume or a level as an action with a
number in it, not as a value that can be set. A slider could only set a value, so the agent, asked for a
volume slider on a television, had to say it could not. A slider can now name the action's option its number
goes in. It does the action once, when it is let go: doing it at every step of a drag would be the device told
to do something thirty times a second. Where it rests comes from a reading it is pointed at, usually the
device's own report of what the action sets, and a number reported as words is still a number.

**Canvas has a piece for each thing a team keeps building by hand.** An agent asked for a remote, a status
board or a run sheet reached for buttons with lights to make a choice of input, a readout to show a level, and
had nothing for a countdown or for going between pages. Six pieces were added, each one small and each written
the way the others are, so an agent learns them from the same guide: a stepper (down and up by a step), a
choice (one of a few, the one in use lit), a meter (a number as a bar), a light (on air, recording), a
countdown to a time of day, and a goto button for the pages of a canvas. A stepper and a choice can do an
action, as a slider can. A countdown is the same on every phone, because it counts to a time of day and not
from when someone pressed it. The options of a choice and where a goto button goes are written by the agent or
in the canvas's file: Arrange shows them and can move, resize or remove the piece, and has no list editor.

**A canvas uses the room a wide screen has.** Canvases are drawn for a phone, a few columns of thumb-sized
pieces. On a computer's screen that was a narrow strip down the middle. A canvas is now drawn larger to fill
the room there is, everything on it together, up to one and three quarters its size, so its proportions are
the ones it was drawn with. It is never made smaller than it was drawn.

**A device that cannot be reached says why.** A module that cannot reach its device usually says only "check
the address". The reason is an error its library prints, which nothing kept, so a person had nowhere to read
it and could only guess. An error a module prints is now put beside what the module says is wrong, and noted
in the log: the kind of error and its message, and nothing else, because what a module prints as plain words
could be anything.

**A secure connection hands a module one message at a time, as where modules were written to run.** Where
modules were written to run, each record arriving on a secure connection is one "data" event. Libraries lean
on that without knowing it and take each event for one whole message. This runtime hands over whatever is
waiting joined together. A television that says four short things as a remote arrives was heard as one broken
message, nothing after it was understood, the television's "are you there" went unanswered, and it hung up:
paired, working, and gone ten seconds after the last press. The bridge now makes a module's secure connections
over a stream of its own that gives the secure layer one record at a time. This is the third place a module
met a runtime that is not the one it was written for, after files and programs. It is evidence for the
question still open: whether Companion modules should run on the runtime they were written for.

**A module's own rules for its settings are held to, in the module's process.** A module can say how a setting
must be written, as a pattern. The hub's form ignored that, so an address typed wrongly reached the module and
failed in the module's words or none. The pattern is the module's code, and a pattern can be written to take
for ever, so it is never run in the hub or sent to a page. The bridge tries it beside the module. A setting
that does not fit is not handed over, and the device says which one until it is put right. The box Companion
fills in by searching the network is not shown, because the hub does not search.

**Two wide network grants exist, and both are named.** `lan` is any private address plus the addresses devices
use to find each other, and never the internet or the hub's own computer. `listen` is ports on the hub's
computer for devices to answer on. A device added from the admin page is given neither by default: it asks for
the exact addresses it uses. The checker and the pull request report spell both out in words.

**What a module names is kept as it named it.** Keys may now carry capitals, underscores and dots in the parts
a driver chooses, because module authors already use them and renaming would make two names collide.

**A manifest asks. The hub's record grants.** There used to be two rules: a device added from the admin page
asked before reaching anything, and a driver in the plugins folder was simply given what its manifest listed.
And when a superuser allowed something, the hub rewrote the device's own `plugin.json`. Now there is one rule
and one place. Every driver is started from the hub's record of it, the manifest is only ever a request, and
the hub never writes to a plugin's folder. A plugin the hub is started with holds what it asks for the first
time it is seen, because whoever started the hub chose it. A later version that asks for more waits for an
answer, so an update cannot widen its own reach.

**One record per driver, in the hub's database.** Mode, settings, what it may reach, what it was refused and
where it came from were spread over a file beside the plugin, the plugin's manifest, and a list in the code
that put the simulators in Act. They are one record now, and the mode a superuser chooses is kept for every
driver. The simulators are put in Act by the `hub` task's `--act` flag, which only applies the first time a
hub sees a driver.

**Runtimes are named, not built in.** The hub's core had four files that asked whether a driver was a
Companion module. A runtime now says in a few fields how its plugins differ, and lives with its bridge and its
package reader under `runtimes/`. The contract takes a runtime name instead of a fixed list, and a hub refuses
a plugin that names one it does not have. A runtime cannot widen the sandbox: the hub still writes the command
line.

**The hub's own pages are files, and run only the hub's own scripts.** The admin page was nine hundred lines
of JavaScript inside a string, which nobody could lint, format or read comfortably. The pages are ordinary
files in `core/web/` now, and their policy no longer allows a script written into a page to run at all.

**A screen is given its address only once its frame is listening.** A screen says "ready" once, and the frame
opens its connection when it hears that. When the frame's script became a file of its own, a screen could
finish loading first and say "ready" to nobody, and then sat on "Connecting" for good. The frame's script now
hands the screen its address after it has started listening, so the order cannot go wrong, and a browser check
holds each side back in turn to prove it.

**One file for outside tools.** The plugin store checks and builds packages with the platform's own code, so
the two can never disagree. It used to import five internal files by path. `mod.ts` is now the whole of what a
tool outside this repository may import, and everything behind it can be rearranged freely.

**Only a signed list can answer for a superuser.** The store signs the exact bytes of its list, and a hub that
has the store's public key reads nothing from a list that was not signed with it: not unsigned, not signed by
someone else, not changed afterward. Every package's checksum is in the list, so the signature covers the
packages too. A hub with no key for a store still reads its list, as nobody's word: a device can be added from
it, because the sandbox does not depend on trusting the list, but nothing is allowed in advance and no
recommendation to allow anything is passed on. A signature file can carry two signatures, so a key can be
replaced without a day on which hubs with the old key or the new one are locked out.

**The store advises; it does not decide.** Besides "allow this in advance", a store entry can say "we expect
this" or "we advise against this" about a kind of place or one address, with a reason, and the store can say
the same about everything it lists. A hub shows that beside the question when a device asks. Advice about the
exact address comes before advice about the kind of place, and an entry's own advice before the store's
general advice. "We expect this" starts the box checked and "we advise against" starts it unchecked. Either
way the superuser confirms with their own PIN, and nothing is allowed by advice alone.

**A signed list says when it was made, and a hub does not go backward.** A hub remembers the date of the
newest signed list it has read, across restarts, and refuses one made before it. Without that, someone who
could change what the store's address serves could hand out last month's list with last month's real
signature, and bring back whatever it allowed.

**An update replaces the package and nothing else.** A device from the store is offered the version the store
lists now. Taking it asks for the superuser's PIN. The device keeps its id, its name, its settings, its mode,
the screens it was given to, and everything allowed or refused; it gains only what a signed list now allows in
advance, and that is said before the PIN is asked for. The new version is unpacked and checked beside the
running one first, so a version this hub cannot run never stops a device that works.

**A package is its source at one commit, built one way.** A hub used to decide that the store had another
version by comparing the bytes of the package. Builds do not come out byte for byte the same twice, so a store
that only built the same thing again looked like an update to every hub. A hub now compares the source commit
and the store's recipe number, which says which way of building made the package. The same commit built the
same way is the same package for good. A higher recipe for the same commit is offered, and said for what it
is: the same module, packaged again.

**A signed list may say where its packages are kept.** Packages used to have to sit beside the list. A list
the store signed may now name any https address for one, and the hub may be passed on from there to where the
file really is. What arrives is held to the checksum in the signed list either way, so it does not matter
whose computer handed it over. A list nobody signed still cannot send a hub anywhere but beside itself.

**The shelf is searched, not sent.** The store's list can run to thousands. The hub answers the admin page
with thirty at a time and finds the rest by the words typed, against a thing's name, what it does and who
makes it.

**A dropped-in module starts in Listen mode.** It connects and reports, and the hub sends it nothing until
someone decides it may act.

**Modules come from a file a person supplies, not from a catalog.** The hub does not call Bitfocus's store or
copy their list. A team downloads a module's package and adds it. A list of reviewed modules, each pinned to
its source and to the narrow permissions it needs, is the next layer and is not built.

**A screen reaches only the connections a superuser gives it.** A screen's manifest says what kinds of device
it works with; a superuser then chooses the exact drivers, confirming with their own PIN or password. Nothing
is given by default, so a new hub's screens reach nothing until someone decides. Changing the choice closes
that screen's open connections so they start again under it. The decision is in the log with who made it.

**A screen may ask for any kind of device, and the request is loud.** `any` in `uses` and in an ability stands
for every kind of device on the connections the screen is given. The checker and the pull request report spell
it out. It never covers the log, and no capability may be named `any` or `log`.

**A screen is handed the definitions of what it can see.** With them a screen can draw a value it was never
written for: a switch, a number with its range, an action with its options.

**A new owner lands where the setting up is.** A superuser with no screen that has anything to show is sent to
the admin page. Everyone else lands on their role's home screen.

**Adding a device is two steps: look, then decide.** Choosing a package sends it to the hub, which checks it
and answers with what it is and what each choice of reach would let it do. Nothing is written until the
superuser confirms with their own PIN or password. A device added this way arrives listening, lives in the
hub's data folder, and comes back after a restart with the mode and settings it was left in.

**A driver can say what settings it takes.** The contract has a `settings` message for drivers that only know
once they are running. The Companion bridge fills it from the module's own form. The words in it are shown as
text and nothing else is done with them.

**A secret setting goes one way.** It is kept and handed to the module. The admin page is told only that it is
set, a blank field means "keep it", and the log records which settings changed, never their values.

**Changing a device's settings restarts it.** What a driver may reach can depend on its settings, and its
permissions are fixed when its process starts.

**The store is its own repository on GitHub.** Plugins arrive at
[skillfully-plugins](https://github.com/wingsixaudio/skillfully-plugins) by pull request and are checked there
by this repository's own code. People who merge plugins cannot change the hub that confines them. A Companion
module is an entry pointing at a pinned commit of its author's source; the store builds it, completes its
license notices, and publishes the package with a checksum.

**A hub trusts the store for one thing: answers given in advance.** It reads the published list, downloads the
package a superuser picks, and throws it away unless it matches the list's checksum. What the entry allows in
advance becomes the device's starting permission. Everything else is still asked. Being in the store does not
take a device out of Listen, and does not skip the superuser's PIN.

**A grant can wait on a setting.** `{host}:9999` means the address a superuser types in. A driver can only say
what settings it takes once it is running, so it starts with such a grant giving nothing, and gets it when the
setting is filled in. That holds for every driver. It used to hold for Companion modules only, and a driver
written for the hub was not started until its address was known, which left it with no way to show the form
the address is typed into. A setting filled in with something that is not an address is still a reason not to
start.

**A driver is told when its mode changes.** The hub sends no command in Listen, whatever the driver does. The
helper now passes the change on, so a driver for a real device can hold itself to the same rule where it
matters most: nothing that changes the device leaves it while it is in Listen.

**Everything in the store's list is treated as data.** An entry whose package would be fetched from anywhere
but beside the list, whose grants are not ones the contract knows, or whose source is not a pinned commit is
left out, not repaired.

**A device a superuser adds asks before it reaches anything.** It starts with no access to the network. The
runtime keeps an exact note of everything a plugin uses or is refused, in a file the plugin cannot read. The
hub reads it and turns each refused address into a question in plain words: reach this device, open ports on
this computer, send to everything on the network, reach the internet. A superuser checks what makes sense and
confirms with their own PIN or password, and the device restarts holding exactly that. Only the ordinary case,
one device on the local network, is checked for them. A no can be remembered, and anything allowed can be
taken away. Nobody has to describe a module to the hub before it can be used safely.

**What the hub never allows is noted, not asked.** Reading files outside its folder, writing, the environment,
starting programs: these are counted and shown beside the device, and there is no way to say yes to them.

**A reviewed list is advice on top, not a gate.** The store's entries are answers given in advance: allow this
without asking. A module needs no entry to be used.

**Every change arrives as a pull request.** `main` is protected: no direct pushes, no force pushes, no
deleting it, and nothing merges until the `checks` job passes. This applies to maintainers too. The first six
commits were pushed straight to `main` before the rule existed.

**The checks run where the author has no say.** Every pull request is tested on Linux and macOS, driven
through a real browser in Chrome and WebKit, and summarized in plain words: what each changed plugin asks for,
and what it asks for that it did not before. They run with no secrets and a token that can only read, which is
what makes it safe to run them on a pull request from a stranger. A nightly run repeats the suite five times
on each system, because a test that fails one time in twenty is found by repetition and by nothing else.

**The admin is five places, each at its own address.** Home says whether everything is working and lists what
is waiting on a superuser, with the answer beside it. Devices, Screens, People and Hub hold what their names
say, and each device has an address of its own. One page draws all of them and moves between them without
loading again, so nothing a person was in the middle of is lost. On a phone the places run along the bottom,
where a thumb is; on a wide screen, down the side. Nothing was taken away: every control on the old single
page is in one of the five.

**One confirmation holds for five minutes, for one session.** A change that hands out power used to ask for
the superuser's own PIN or password every time, which in one evening of setting up was a dozen times. Now it
is asked once, the hub remembers it for that one browser for five minutes, and the page says so with a way to
lock again at once. It is kept in memory only, so a restart locks everything. It belongs to the session and
not the person: the same superuser on another device is still locked. A secret that is sent with a change is
still checked, so a wrong one is refused even while unlocked. Each unlock and lock is in the log. What this
gives up: someone who picks up a signed-in, just-unlocked laptop has up to five minutes.

**What the hub decides is also kept as text.** Each device has a JSON file under `config/devices/` in the data
folder, in one stable form (keys in order, two spaces), checked against a schema that is published with the
contract. The database is still the one place the hub acts from; the file is how a person or an agent reads a
decision, compares two versions of it, and proposes a change. Three rules hold for every file: a key that is
left out means "leave that as it is", so half a file can never take something away; no secret is written, and
a setting is written only once the device has said which of its settings are secrets; and a file is data,
checked and never followed. This follows Ignition 8.3, which moved its gateway configuration from an internal
database to readable files.

**A file edit is a proposal.** The hub says what an edited file would change, in words, and marks each change
as one that hands out power or one that does not. Letting people control a device and letting a device reach
something are power. Taking either away is not, and neither is a setting, because a device pointed somewhere
new still has to ask before it reaches it. When the hub itself changes a device, it rewrites only the part of
the file it changed, so an edit somebody is in the middle of is not lost. JSON was chosen over a format with
comments because the hub already checks JSON against schemas; every file takes a `note` instead.

**Applying is a superuser's act, and power needs a yes by name.** Nothing in a file takes effect until a
superuser who has just confirmed who they are applies it, from the Hub place. Changes that hand out nothing
are then made. A change that hands out power is made only when its exact key was said yes to: the key names
the device, the kind of change and the thing given, so a yes cannot be spent on a file that changed after it
was read. One file that cannot be read stops everything, so a hub never holds half of what somebody meant.
Every change goes through the same door the admin page uses, so the same checks run and the same lines are
logged, marked as coming from the config folder. What may be allowed from a file has the same shape a driver's
manifest asks in: an address and a port, `lan` or `listen`, and nothing else.

**Strict or trusting is a switch the files cannot reach.** A hub starts strict. A superuser can make it
trusting, where applying does everything the files say, either for an hour, after which it is strict again by
itself, or always. The choice is kept in the hub's database and each change to it is logged. It is not in any
file, because a file that could turn it could approve itself. The hour exists because a hub left trusting by
accident is the mistake most worth preventing.

**The catalog is a page, and Bitfocus Companion modules are a section of it.** "Add a device" opens the
catalog at its own address. It is searched first: one box that looks through names, makers, products and
kinds. Below it are two sections. What was written for this hub is short and shown whole. Bitfocus Companion
modules are many, so that section is browsed by maker, in order, with a count beside each, and by kind once
the store files entries under kinds. The section credits Bitfocus and says what running a module here means.
The hub never sends the whole list to the page: it sends a page of entries and the counts. Until the store's
list names a maker for each entry, the hub works the name out from the entry's id and what it says it makes.
Choosing an entry opens the same few questions as before, and adding ends at the new device's own address.

**A device has a page, not a card and five dialogs.** At a device's own address everything about it is on one
page, top to bottom in the order the work happens: whether it is connected, its settings, what it may reach,
whether people can control it, which screens use it, and where it came from. Nothing waits on anything else.
Settings are filled in on the page. What it asks to reach is answered on the page, with the store's advice
beside each request. Updating and removing still ask in a dialog, because each is one question that deserves
to be read alone. The page keeps itself current every few seconds, part by part, and never draws over a part
somebody is typing in or has checked. Something that hands out power is done at once while the superuser's
confirmation holds, and otherwise asks for it once. The admin now says "People can control it" and "watched
only" where it said Act and Listen. The contract, the log and the code keep their words.

**A device can be tried from its own page.** The page shows a few of what the device reports, as it changes,
and its plain "do this" actions. A large device has hundreds, so the page asks the hub for a handful, or for
what was typed, and is told how many there are in all. Reading needs a superuser. Telling the device to do
something needs a superuser who has just confirmed who they are, a device people can control, and an action
the device itself offers with nothing to fill in. It goes through the same door a screen's command does, so
the same checks run and it is logged with who asked and that it came from the admin. Anything with options,
and anything that sets a value, is still done from a screen.

**A module's presets become ready-made buttons, without their looks.** A Companion preset is a button for
Companion's grid: a look, and what pressing it does. The hub has no grid, so it used to drop presets whole. It
now keeps the half that is useful anywhere: the name, the heading its author filed it under, and the press,
when the press is exactly one of the module's own actions. A press that does several things, or does something
on release or after a delay, is left out, because doing half of it would be worse than not offering it. A
ready-made button is published like everything else a generic device has (`generic/ready/<id>`), so any screen
can show it, and pressing it goes through the same path as any command: same checks, same log. The device page
and the Controls screen show them first, under the author's headings, with everything else after. For a device
with hundreds of actions this is what makes the first look usable: the person who knows the device best
already chose what matters.

**A screen can keep documents, and the hub does not read them.** A screen runs in a sandbox with nowhere to
keep anything. A screen made of something a person or an agent puts together needs somewhere, so the hub keeps
small JSON documents for it, as files under `config/screens/<screen>/`. The hub checks that a document is a
JSON object of a sensible size and nothing more: what is in it is the screen's business. Who may read and who
may change them is decided the way everything about a screen is, by `documents` in what the screen uses and in
what its abilities allow, so there is no second set of rules. "any" never covers documents, as it never covers
the log. Saving one is not handing out power: a document can only ever ask the screen to do what that screen
and that person may already do.

**A screen need not be sent every document it keeps.** Asking for a screen's documents used to mean being sent
all of them, which is 200 documents of 64 KB at the most, each time the screen opened. A screen can now ask
for the names alone, or for some documents by name (`docs` with `names: true` or with `ids`). The hub answers
the names without opening a file. It is the same question with less in the answer, not a second way in: the
same abilities decide it, and a name a person may not read is answered exactly as a name nothing is kept
under, so asking by name cannot be used to find out what exists. A change to a document is still sent whole to
everyone on the screen who may read it. That is one document at the moment it changes, and a screen that has
no use for it yet can let it go by.

**Canvas is a screen like any other, and a canvas is one of its documents.** Canvas draws screens from JSON:
pages of pieces on a grid, each tied to a value or an action of any device. It got nothing the contract does
not give every screen. What a canvas is, is the Canvas plugin's business: its checker, its schema and its
format reference live in `plugins/canvas/`, and the hub still does not read a document for meaning. A canvas
is checked before it is drawn, and one that fails is not half drawn: whoever may change canvases is shown what
is wrong in words, which is what a person or an agent writing the file needs. Placement is a grid and not free
pixels, so one canvas works on a phone and on a tablet, and a group that repeats is how eight channel strips
are one strip written once.

**A canvas never widens anyone's reach.** What a canvas has on it and what a person may do are separate
things. A canvas is written by whoever may add canvases; what each person in front of it can change is still
their roles and their own slots, enforced by the hub on every command. So one ear-mix canvas with `{ears}` in
its keys is every musician's own mix, and a musician who is shown a canvas of the whole board can move nothing
on it that is not theirs.

**Arranging a canvas is a set of small changes to its file, and nothing else.** The screen draws a canvas
being arranged with the same code that draws one in use, so what is arranged is what will be seen. Every
change (move, size, add, remove, copy, group, ungroup) is a function from one canvas to the next with no page
in it, which is what makes undo simple and lets the changes be tested without a browser. Nothing reaches the
hub until Done, the result is checked the same way a hand-written file is, and what comes out has nothing in
it that says how it was made. An agent editing the file and a person dragging on the screen are doing the same
thing to the same document.

**A screen is told its person's own reach.** The hello now carries `reach`: what this person may read and may
change, as key patterns with their slots already filled in. It is theirs and nobody else's, so telling the
screen gives nothing away, and it lets any screen dim what is not a person's to touch and say why, without
trying and being refused. It decides nothing. The hub checks every command as before.

**Performance is measured, and the measurement is kept.** `deno task bench` starts a hub, puts a room's worth
of load on it from another process and reports what a person would feel and how long the hub's own loop was
held up. `docs/performance.md` has what it showed and what is still true. The rule that came out of it: what
is asked for every value, for every phone, on every change has to cost almost nothing, and anything worked out
for one person that holds for everyone like them is worked out once.

**What the hub keeps has a numbered shape.** Each part of the hub made its own tables if they were missing,
which is enough for a new hub and does nothing for one already running: the first added column would have left
every existing hub behind. The database now carries the number of the shape it is in. A change to the shape is
a step from one number to the next, a hub brings older data forward before any part reads a row, each step
happens whole or not at all, and data in a shape newer than the hub knows is refused untouched with a plain
message. It is shape 1 and there are no steps yet. This is here before the first hub is in anyone's hands,
because afterward is too late to add it cleanly. `core/shape.ts` says how to add a step.

**The agent is someone, not a second kind of permission.** It has an account like a person's, with a name of
its own, and it is given roles under People like anyone on the team. What it may see and do is worked out from
those roles by the same code that works it out for a person, so there is one set of rules and one place to
look. Two things are different, and the hub holds both: nobody can sign in as it (it has no PIN or password,
cannot be given one, and cannot be invited), and it is never a superuser. It starts with no roles, so a new
agent can see and do nothing. Everything it does goes in the log under its own ID.

**The agent's key goes one way.** The agent thinks with a model that runs somewhere else, reached with a key a
superuser pastes in. The key is kept in the database, in a table nothing else reads, and nowhere else. It is
not written to a config file, it is not in the log (which records who set it and when), and it is never sent
back to a page, not even to the superuser who typed it: the hub says only whether one is set. It is handed to
the part of the hub that talks to the model only while the agent is on, has a key and has not been turned off.
There is one other use: when a superuser opens the list of models to choose from, the hub asks the model's
service which models that key can use, at the same address, and that asking is logged. A model's name can
still be typed, for a service that has no such list. Where the model is can be changed, and since the key is
sent there, only to an address that starts with https, or one on the hub's own computer. Making the agent,
giving it a key, switching it on, letting it read the log and pointing it somewhere else each need the
superuser's own PIN. Taking any of those away never does.

**The agent's engine runs inside the hub, and the model is trusted with nothing.** A question goes to the
agent's model with the tools it may ask for. The model asks to look at something, the hub looks on its behalf
and tells it what it found, and so on until there is an answer. The model chooses what to ask for. It never
chooses what it is told: that is decided by the hub, each time, in `core/agent_tools.ts`. For now every tool
only reads: the devices, their values, and the log. A run is stopped after eight turns of the model or ninety
seconds, and two questions are worked on at once at most. The engine speaks one way of asking a model, the
Messages API, from one file (`core/model.ts`), so another way of asking is one more file and no change to the
rest. The key is sent to the address a superuser chose and nowhere that address points on to: a redirect is
refused.

**The agent is never told more than the person asking may see.** What a run may look at is what the agent's
own roles let it see, and of that, only what the person asking may see for themselves. An agent given the
whole board does not become a way around the limits of a musician who is given one mix: asked by the musician,
it sees one mix. A superuser already sees everything, so their questions are held only to the agent's own
reach. Something out of reach is answered exactly as if it did not exist. The agent has no screen in front of
it, so its reach is all its screens put together: for each screen its roles give it something on, the
connections approved for that screen, as far as its abilities there go (`core/reach.ts`). It is not another
way of being allowed something.

**What the agent reads is data.** Names typed into equipment, messages from drivers and entries of the log go
to the model as the result of a tool. What the hub itself says to the model is written by the hub and holds
nothing a device, a plugin or another person wrote, and it is the same from the first turn to the last. That
does not make a model immune to a name that gives orders. What makes it harmless is the rest: the model can
ask only for the tools it was offered, each is checked against the run's reach when it is asked for, and
asking for anything else is refused and written down. The hub's own code names no kind of device, so the
examples in the tools' descriptions are made from the kinds of value the run can see.

**People stay IDs, and names never leave the hub.** The model is told who is asking and who it is as IDs. The
log it reads has IDs. It answers with IDs, and the hub puts names in their place on the way back: every name
for a superuser, "you" and "someone else" for anyone else. Reading the log is a switch of the agent's own that
starts off. With it on, the agent reads only entries about values and devices it can already see, and a person
who asks comes by the log through the agent only if one of their own screens already shows it to them.

**What a run did is in the log. What was said is not.** Under one trace: who asked and from where, each time
the model was asked with how long it took and how many tokens it used, each thing looked at with how much came
back, and how it ended, with the reason in words when it failed. Each of those is the agent's own entry, under
its own ID. The question and the answer are not written there, and neither is anything that was read.

**Asking the agent is an ability, on a screen, like anything else.** `agent` is a name a screen may list under
`uses`, beside `log` and `documents`, and an ability may allow it. So who may talk to the agent is decided
where everything else is decided: a role switches the ability on. The screen that ships with the hub for this
is Ask (`plugins/ask`), and it is a plugin like any other: sandboxed, with no network, told only what the hub
passes it. Another screen could offer the agent too, by listing it. `any` never covers it.

**Ask opens beside the screen you are on.** Talking to the agent is mostly about what is on another screen,
and soon about changing it, so the two have to be in view together. A screen can say `"opens": "beside"`. The
hub then puts its name in the bar above every screen, as a word and not a floating button, and opens it in a
panel next to the screen: below on a phone, to the right with room. Nothing covers anything. Each is a
sandboxed frame with a connection of its own, held to its own abilities, so being beside a screen gives
neither any of the other's reach. Left open, it is open on the next screen too, and because the hub keeps the
conversation, it is the same conversation. This is the hub's doing for any screen that asks for it, not
something special about Ask.

**The conversation is AG-UI.** A screen sends a run's input and is told what happens as AG-UI events: the run
starting and ending, the agent's words as they are written, each thing it looks at. It is carried over the
connection a screen already has, not a second one, because a screen has no network of its own. The words are
passed on as the model writes them, with names put where the IDs are as they go by. What a person is told
about a look is what was looked at, in a few words, not what was found: that is the agent's to say.

**A conversation is one person's, kept in memory, and the hub's record is the one that counts.** A person has
one conversation with the agent, on every phone they are signed in on, until they start over. A second phone
opened part way through an answer is told what has happened so far and hears the rest. It is held in the hub's
memory: not in the database, the log or a file, gone when the hub restarts or after half a day untouched.
Nobody else is shown it, the superuser included. What is kept is what was asked and what was answered. What
the agent looked at is not: asked again, it looks again, as far as it may look then, so a role taken away is
not outlived by an old answer's working. Whatever history a screen sends is ignored.

**The agent changes something only after a yes, and the yes is the hub's to check.** The model never changes
anything. It may ask for one value to be set or one button to be pressed. The hub checks that against what the
agent may change and what the person asking may change, and if it could be done, stops the run and asks that
person, as an AG-UI interrupt. The question is in the hub's own words, made from the device's name, the
value's title and what it holds now, and never from anything the model wrote. Only that person's yes, from
their own screen, goes on to do it, and what is done is what was shown. It is checked again at the yes,
because what someone may do can change while a question waits. A no, an answer that is not exactly yes, a
stop, an answer after five minutes, or an answer to only some of what was asked: nothing is done. Nothing the
model read can say yes, and neither can the model: a yes can only arrive on the connection of the person who
was asked.

**Having the agent do things is a second ability, and is no new reach.** A screen says it goes that far with
`"agent": "write"`, and a role switches it on. Even then the agent can change, for a person, only what that
person could already change themselves on their other screens, and only what its own roles let it change. A
device the hub is only watching is not changed by anyone, the agent included. The change is on the record as
the agent's, made through the screen that lets the agent make it, with the person's yes beside it as theirs.

**The agent writes a screen's documents the way it changes anything: it asks, and the person sees it first.**
A canvas is a document the hub keeps for the Canvas screen, so building one is saving a document. The agent
can list and read the documents of screens in reach, and where it may act, ask for one to be kept. The hub
checks it against the schema the screen ships, and a document that is not right goes back to the agent with
what is wrong, without troubling anyone. One that is right is put to the person as a yes or no, and for as
long as the question is open the hub shows it to that person, on the screen it is for, marked as not saved and
with nothing on it able to act. With Ask open beside Canvas that is a canvas appearing next to the
conversation. Yes keeps it, as the agent's doing through that screen, and everyone looking at the screen is
told as for any save. No, or no answer, and it is gone.

**How a screen's documents are written is the screen's to say, and reaches the model as data.** A screen may
name a JSON Schema and a description in words in its manifest. The hub gives both to an agent that asks, as
the result of a tool, never as part of what the hub itself tells the model. The hub's own code still knows
nothing about canvases: the tools are about "documents of a screen", and Canvas is one screen that has them.

**A screen's documents are reached only through that screen.** To read a canvas for someone, the agent needs
an ability on Canvas that reads documents and so does that person. To save one, both need the ability that
writes them. A canvas never widens reach: a control on it works for whoever is looking only as far as their
own abilities go, so an agent cannot hand anyone a button they could not already press.

**A hub is updated by one button, and believes only what was signed for it.** A team's hub is installed, not
cloned. Every change to `main` is packed whole, with everything it needs to start, and published with a signed
note. The hub looks for a newer note a few times a day, believes it only if it was signed with a key the hub
carries, and tells a superuser what is in it. It never updates by itself: someone says when, with their own
PIN, and not during a service. The new version is unpacked beside the old one, the data is copied first, and
the hub stops with a code that tells whatever started it to start the new one. If that version will not start,
whatever started it goes back to the one before, with the data as it was. `docs/updates.md` has the whole of
it.

**What starts the hub is small, fixed, and the same on every kind of computer.** The part that is not itself
updated does three things: run the current version, move on when asked, go back when a version will not start.
Everything else about updating is in the hub, where it is tested. A Mac app, a Windows app and a script for a
computer with neither all do those three things and nothing more, so the next kind of computer is a small job.
The runtime travels with the app, and a version that needs a newer one says so.

**On a Mac the hub is an icon.** A team downloads one file, drags it to Applications and opens it. The app
starts the hub, opens it in a browser, shows a first owner their code in a window, and sits in the menu bar
saying whether the hub is running and what address phones use. Quitting it stops the hub. It is one file of
Swift with one small window: how the hub is, and Open, Stop, Start, Restart and Quit. The first version had no
window, only the mark in the menu bar, on the thought that everything a person does is in the browser. The
first person to open it could not find how to stop it. A thing that is running needs an obvious place that
says so and stops it. Closing the window leaves the hub running behind the mark in the menu bar, and the
window says that.

**A hub never outlives the app that started it.** The app holds the hub's input open and says nothing through
it. When the app is gone, however it went, that closes, and the hub stops. An app that is forced to quit
cannot tidy up, so the tidying cannot be the app's job. A hub that stops by itself is started again by the
app, up to a few times in ten minutes. It carries the runtime for both kinds of Mac and one version of the
hub, so it starts with no internet and nothing is installed first. The hub's data is kept outside the app, so
a newer app is dragged over the old one and nothing is lost. The hub keeps the port it had, since phones
remember the address. Every pull request builds the app on a Mac, starts the hub from inside it, and proves it
moves on and goes back, because nobody can click an icon in a check.

**Looking through a large board takes turns.** Going through thirty thousand values to list what a device
holds would keep everything else on the hub waiting. Whatever goes through a lot stops every few thousandths
of a second and lets a fader move. `docs/performance.md` has the numbers.

**A screen can say which values it is showing, and is then sent only those.** The hub holds every value of
every device and decides what each phone is sent, so narrowing that can only be done by the hub: a screen
could otherwise only ignore what had already crossed the wifi. A screen's manifest may say
`"values":
"asked"`. It is then sent nothing when it connects, sends a `watch` naming the values on the page
in view, and is sent those and changes to those. Asking for something that is not the person's to see gets
nothing: a watch narrows and never widens. Any screen may send a `watch`, and a screen that never does is sent
everything as before, so nothing already written breaks. The hub matches value names and knows nothing about
what a screen is. Canvas asks for exactly what the pieces it just drew are tied to. This is the platform's job
and not a plugin's for the same reason permissions are: it is the hub that sends.

**The log says where a value went, not every place it passed through.** A fader being dragged is thirty
changes a second, and each was two log entries. The log is there to say who changed what, from what to what,
when, and what went wrong, for a person or an agent asking afterward. Nobody asking that needs the forty
positions in between. So a move is written as its first step, in full and at once, and one closing entry when
the value has been still for half a second: where it started, where it rested, how many steps reached the
device, how many were overtaken, and how long it took. The first step is written as it happens so that a hub
that stops mid-move still has a record that it began. Only steps by the same person through the same screen
are one move. Anyone else touching the value, a failure, a switch to watched-only or the device stopping ends
it at once, and what ended it is written in full after it. A move longer than five seconds is written and
begun again, so the log is never far behind. Actions are never folded: every press counts. A fader ridden at
the desk is written the same way. What screens are told has not changed: every step still reaches every phone.

**A device is paced from its first command, not by a clock.** A device is still sent commands no faster than
it said it can take them. But the first change after a quiet moment goes at once and the pacing starts from
it, so a press is not held for the rest of a tick it had no part in.

**A screen is told which document changed, not sent all of them again.** When anyone keeps or removes a
document, everyone on the screen who may read it gets `doc` with that one document. Sending everything again
was the simplest thing and grew with the number of documents times the number of phones.

**The colors are written down once, and a screen loads them from the hub.** The same nine values had been
copied into five stylesheets, and two more wrote them as bare colors because they had no copy. They are now in
`core/web/tokens.css` and used everywhere by name. Each name says what a color is for, such as `--accent` and
`--on-accent`, so a theme can be another set of values for the same names: plain data that the hub can check,
with no code and no stylesheet in it. A shade between two names is mixed from them where it is used, so it
follows whatever values are in force. A screen may load that one file from the hub and nothing else of the
hub's; before this a screen could load only its own files, so each kept its own copy and would not have
followed a change. A test fails if any stylesheet, page or script here holds a color of its own.

**A value can say it holds a time, and says nothing more.** A plan's times arrived as text and were shown as
text: `2026-11-29T15:00:00Z` on a screen in a room where that is nine in the morning. A definition can now
mark a text value `"format": "date-time"`. The hub then takes a date and time with its offset, or nothing, for
that value, so whatever reads it can count on it. What a time is for is left to the reader: Canvas and
Controls show it in the words and the time zone of whoever is looking, a countdown counts to it, a rule runs
before or after it. Nothing here is about plans, and a screen has no list of which values are times. What is
shown never depends on which day today is ("Sun 9:00 AM", never "tomorrow"), so it stays true while it sits on
a screen.

**A list is a kind of value, not a second channel.** A plan has an order and people on it, and one value at a
time cannot hold either. The first design gave lists their own messages, their own copy in the database and
four abilities of their own (see the plan, see who is scheduled, and so on). That would have put the shape of
one provider's data into the hub. Making a list a kind of value needs none of it: it has a key, so the say
over who reads which key already covers it, a screen is sent it the way it is sent any value, and a role that
should not see who is scheduled is simply not given that key. The definition names every field and a longest
length for each text, a row with anything else is left out, and the log records only how long a list is. Three
things were given up on purpose. A list is sent whole each time it changes, which is fine at a few hundred
rows and would not be at many thousand. A person is given a whole list or none of it, not some of its fields,
so what only some may see goes in a list of its own. And the hub keeps no copy across a restart: a driver that
wants one keeps it itself, as it keeps anything else.

**Canvas has one list piece, and it knows nothing about what is in a list.** The first sketch had a piece for
the order of a plan and another for who is on it. Each would have been Canvas learning one provider's data.
The one piece draws any list from its definition: the fields a row has, with the canvas choosing which to
show. The row that is on now stands out because a canvas can say "mark the row whose `number` is the same as
`plan/now/item/number`": a field of the list held against a plain value beside it. Nothing in the piece knows
what an item is, so the same piece marks the active scene in a list of scenes or the input in use in a list of
inputs.

**A list can gain a field without anything falling out.** The first cut of lists took a row only if it held
exactly the fields named. That made every later field a break: a newer plugin's rows would all be left out by
an older hub, and an older plugin's by a newer one, and the store and the hub are updated apart. So a field
the definition does not name is now left out of its row rather than held against it, and a field can be marked
optional so rows without it still fit. Nothing unnamed gets through either way. The conformance suite stays
strict: against the definition it is tested with, a driver's rows name only what the list names.

**A plan can say what happens in each item, for a driver that says it does.** The first plan was titles, kinds
and lengths, and the people running a service read more than that: what happens in the item, and for a song
its tempo and meter. A plan now has those, for the item that is on, the one after it, and each row of the
order. They sit behind an option a driver declares, `details`, because a driver is held to every value it
promises: one written before this promises what it always did and still passes, and its rows may leave the new
fields out. A description in a row may be up to 500 characters, which raised the most a list's text field may
be from 200; the size any list may be is unchanged and still what protects the hub. A plugin that declares an
option the hub's definition does not have is now told it needs a newer hub, in those words: that is the usual
reason, and before it read as a schema error.

**A board's own settings travel under the board's own names.** A channel strip has hundreds of settings: an EQ
model and its bands, a gate, a compressor and what it listens to. Boards do not agree on them, and one board
does not agree with itself once a channel is given a different EQ model. A shared vocabulary for all of that
would be the hub deciding what each board's settings mean, and being wrong for the next board. So the
definition of a board has one place for them, `input/3/own/eq/1g`: a group and a setting the driver names as
the board does, holding text written the way the board writes it. The hub passes it on, checks who may read
and set it like any value, and does not say what it means. A screen can show them grouped, save them and put
them back, on any board, without knowing one from another.

What does have a shared name stays small, and is what a screen needs to work on every board: a name, a mute, a
fader, and each send's level, pan and switch. A setting with a shared name is offered under that name and not
a second time as one of the board's own. Each is an option a driver declares, so a board that offers only
names and send levels promises exactly what it did before.

Values under names a driver chooses are reported, not promised, and the conformance test now welcomes them
wherever the definition has a place for one. The simulated board has mutes, faders, send switches and six
settings of its own, enough to show a board writing a value its own way.

**A value can be there for some inputs and not others, and can say that setting it needs care.** Preamp gain
and phantom power mean the same on every board, so they have shared names: `input/3/preamp/gain` and
`input/3/preamp/phantom`. Two things about them were new. Not every input has a preamp: one fed from a
computer has none. A definition can now mark a value `sometimes`, and a driver then reports it where it exists
and leaves it out where it does not, with nothing made up for the rest. And setting either can do harm: 48
volts into the wrong microphone, or a gain change heard on every bus at once. A definition can now say why a
value needs care, in a sentence (`caution`). It is a fact about the value, said once. The agent is told it
with the value. Whatever comes to set many values at once has it to show those apart.

**Many values can be set as one act, and asked about first.** Putting a saved sound back on a channel is two
hundred values, and a screen could only ask for them one message at a time, with no way to see first what
would change. A screen can now send them together (`set-many`). Each value is held to exactly the checks one
value is held to, and one that fails does not stop the rest. They reach the device in one message, which a
driver can make good use of: the WING driver writes all of an input's settings back in one message of its own.
They share one trace in the log, and the answer says what each value was before, which is what undoing the act
needs. The hub keeps no restore point of its own: the screen that asked has it in the answer and keeps it if
it wants to.

Asked about first (`try`), nothing is sent. The answer is what each value holds and would become, which could
not be set and why, and which the kind of device says need care. In Listen it is still answered, and says once
that nothing would be sent, so a team can look at what a recall would do to a real board before allowing
anything. What a value holds is told only to someone who may read it. One act is at most a thousand values:
more is done in parts, which is also what lets a screen show how far it has got and stop.

**A profile is a document of the Team screen, and the screen does not know what a setting means.** The Team
screen keeps how a channel sounds. It reads whatever a board reports for one input, in the groups the names
already give (the board's own groups for the board's own settings), and keeps the checked groups as a
document, each setting under its name without the input in it. That is what lets a sound read from input 12 go
on input 9. Putting one back asks the hub first what would change and shows it: what each setting is and would
become, what cannot be set, and what the board says needs care. Apply sends exactly what the preview showed,
as one act, and what each value was before is kept with the profile as the way to undo it. None of this is in
the hub: the hub gained values a board reports under its own names, and many values set as one act. The screen
names no board and no setting, so it works with any board whose driver reports its settings.

Mutes, faders, sends and the preamp are offered and not checked to begin with: a profile is how a channel
sounds, not how loud it is, unless someone says otherwise. A person and a part are words on a profile for now.
They become places in a tree when the tree is built.

**The team is one tree, drawn two ways, and who is on is a list of profiles.** The Team screen keeps one
document for the team: parts as a tree (Guitars, and inside it Electric), people, and a queue. A profile is a
save slot under a person and carries a part as a tag. Those two facts are all there is, so the tree is drawn
from them either by part, with a person under every part they have a profile for, or by person, with all of a
person's profiles together. Nothing is kept twice to make the second view.

Who is on is not a flag on a person. It is the list of profiles that are queued, at most one for a person and
a part, each with the input it is headed for. That is what lets someone playing guitar and singing have both
queued, lets another of their guitars take the first one's place, and lets the same profile go on a different
input this week. Checking a person under a part queues their usual profile for it. The lineup is previewed
against the board as a whole and nothing is sent, then applied one profile after another, with what each value
was kept with its profile so the whole of it can be undone.

People are names in the team document for now. They become the hub's accounts, and positions on a plan become
parts, when the lineup is proposed from a plan.

**What a profile holds can be changed by hand, and that is a version like any other.** A value is typed over
or a switch turned, or settings are copied from an input, a bus or a section and pasted on another of the same
kind. Either way the changes wait, marked, until they are kept as a new version or dropped. So the version
before is still there to go back to, one version is spent however many values were changed, and Preview and
Apply only ever go by something that was saved. A version made this way says so, because everything else a
profile holds is what a board really had.

The screen does not know what a setting means, so it holds a typed value to the kind of thing that was there:
a number stays a number, and the board's own settings stay words written the board's way. Whether the board
will take it is found out where it always is, in the preview.

There is no button to send one value to the board. Preview already shows exactly what differs, and Apply sends
exactly that, with the same checks and the same way back.

**A plan proposes the lineup, and a person accepts it.** A plan says someone is down for a position. The Team
screen has people with profiles for parts. So a part says which positions it stands for, and a person says who
on the plan they are, and then each position that is filled is that person's usual profile for that part.
Someone down for two positions gets two profiles. Where nothing has been said, the same name is taken to mean
the same thing, which is right for most teams on the first day and is shown before anything is done with it.

The screen reads a plan through the hub's definition of one, so it works with any device that follows a plan,
and what it keeps for a person is whatever that plan's keeper knows them by, never a name. It is told who is
scheduled only when the person looking has been given that, which is an ability of its own.

Filling from the plan shows the lineup it would make and changes nothing. A press makes it the lineup. A
profile already on for the same person and part is kept, because swapping one guitar for another by hand is
the kind of choice a plan knows nothing about. Nothing here sets anything on the board: that is still Preview
and Apply.

People are still names in the team document. Tying them to the hub's accounts, so that someone sees their own
mix, is separate from this and not built.

**A profile holds what is one person's for a part, by its place in the profile and not by its number on the
board.** A profile was one input. It is now any number of inputs and any number of buses that person hears: a
keyboard on two inputs, a guitar and the mix in its player's ears, or a mix alone. Each setting is kept under
a name that says which of the profile's inputs or buses it belongs to: `in/1/…` for the first input,
`in/1/ear/1/…` for that input's send into the first bus they hear, `ear/1/from/12/…` for input 12's send into
it. Where each of them is on the board is chosen when the profile is put back, and the lineup keeps it for
each queued profile, so the same profile goes on inputs 13 and 14 and bus 6 this week.

A person's own input's send into their own ears goes with them. When two kept settings land on one value
because a profile was put somewhere else, the one that is more the person's own stands, and one that is
unchecked still keeps the others off that value.

The screen recognizes a send by its shared name and nothing else. Which bus is somebody's ears is something a
person says when reading a profile, not something a board reports. A board's own settings of a send, such as
whether it is taken before the fader, are kept only for the profile's own inputs, under the board's names, and
do not move with the bus. What a bus itself holds was not kept, because no board reported it. It is now: see
below.

The way back from a recall is a document of its own beside the profile. It was inside the profile, where a
large recall could push the profile past what a document holds, and where every recall rewrote the profile. A
profile written before this is read as one input and no buses, and is written the new way the next time it is
saved.

A profile was one document, so one version of it was about sixty kilobytes at most: several whole channels of
a large board and a mix, not ten channels of a drum kit. That limit is gone: see the pages below.

**A level in somebody's ears is kept against the person it is a level of.** The send from another input into
the bus a person hears was kept by that input's number, which is right only while the same thing is on that
input. It is now kept against whoever the lineup has on that input when the mix is read: the person and part
of the profile headed there, and which of that profile's inputs it is. Put back, it goes to the input that
person is on now. So the lineup is what a mix is read against, and nothing new is asked of anyone: there is no
second list of who is where.

Each such level is kept once more for the part alone, as last kept for anyone on it. Someone new to a part
starts from that and not from silence. A level kept by number is for an input nobody was on, and goes back
only while nobody is on it: with somebody there it was a level for something else, and the board is left as it
is. The preview says so when that leaves a send with nothing to go by.

Saving a mix again does not forget who is away. What was kept for people who are not on this time is carried
into the new version, so a level set with one drummer is there when that drummer is next on, whoever has
played since. What was kept for a person or a part that is no longer in the team is let go.

A team that keeps no lineup gets what it had before: every send by number.

**Everyone who is on is kept in one step.** Compare all reads the board where each queued profile is headed
and says which differ from what is saved, and one button keeps each of those as a new version. Keeping levels
against people only pays off if mixes are saved, and opening each profile to save it is the step that would be
skipped after a rehearsal. A profile the board reports nothing for is not offered: nothing read is the board
not answering, not every setting being gone, and saving that would keep an empty version.

**A board reports what each bus has of its own, and its other sections under its own names.** A bus has a
name, a mute and a fader as an input does, and settings of its own, so the board's definition gives it the
same four places an input has. They mean the same on every board, which is why they have shared names.

Effects, DCAs, matrices and mains are different. Boards do not agree on what there are, how many, or what they
are called, and the hub has no use for knowing. So there is one place for all of them:
`section/{sort}/{which}/{group}/{setting}`, where the board says what sort of section it is, which one, and
how the setting is named and grouped. The hub passes it on. Giving each sort a place of its own would have put
one maker's idea of a board into the definition, and the next board would not have fitted it.

The Team screen uses only what the names already say. A bus a person hears carries its own settings with it,
beside the sends into it. Another section can be part of a profile, and goes back on any section the board
reports of the same sort, because two sections of one sort are the only ones the screen can know are alike.
The screen learns what sections a board has by asking for all of them once.

**A version too big for its profile's document is kept in pages.** A document is 64 KB at most, one channel of
a large board is about eight, and a profile with a mix kept against people is more again. A drum kit did not
fit at all, and a keyboard with a stereo mix kept two versions and not five. Now, while a profile is too big
for one document, its biggest version is moved out into documents of its own, its pages, and the profile names
them. A profile that fits is still one document. The way back from a large recall is kept the same way, so the
largest recalls are no longer the ones with no undo.

The other ways were to let documents be bigger, or to make every version a document of its own. Bigger
documents make every save of a profile, such as unchecking one setting, send all of its versions again to
everyone looking. A document for every version would use up the two hundred a screen may keep on small
profiles that do not need it. Pages are written once and never changed, so only the small document that names
them is sent again.

Pages are kept before the document that names them, and let go only after a document that no longer names them
has been kept, so the hub never holds a profile that names a page it does not have. If a page is missing all
the same, the version is shown as it is with a note that part of it could not be found, and keeping the
profile again leaves its pages named as they were.

**The Team screen asks for a profile's pages when it is about to use them.** Opening the screen used to bring
every document it keeps, pages and all. It now takes the names, then every document that is not a page, a few
at a time, and a profile's pages when that profile is opened, previewed, compared or undone. The tree and the
lineup need only what a profile's own document says: its name, whose it is, and what each version was read
from. A page is written once under a name of its own, so one that has arrived is never asked for again. Until
every page a profile names is here, the profile shows as loading and nothing on it can be pressed, and nothing
is sent to the board from part of a profile. Saving one is safe either way, because a version that is in pages
is kept by their names and not written again. A profile small enough to be one document is unchanged: it
arrives whole with the rest.

What this does not change: every profile's own document still arrives when the screen opens, and one of those
can be most of 64 KB when its versions fit inside it. Moving every version's values out would make them light,
at the cost of several documents for each small profile out of the two hundred a screen may keep.

**Saves of one document are kept in the order they were asked for.** Keeping a document takes several steps on
the disk. Two saves of the same document asked for one straight after the other could finish the wrong way
around, and the earlier one was then the one that stayed. It showed when the Team screen began showing a
change at once and telling the hub behind it: add a part, type its name, and the name was sometimes lost. The
hub now takes changes to one document one at a time, in order. The Team screen also sends one save of a
document at a time and lets only the newest wait behind it.

**A device says who it knows; the hub decides they are accounts.** A plan has people on it, and so does a
directory or a group chat. A list can say its rows are about people and which field is the person. Nothing in
the hub is about any one of those devices: it looks for lists that say so, and offers each person to a
superuser to add as an account or link to one. The account is the hub's own and everything kept for a person
is kept against it. A link is a row beside it, one for each device that knows them, and taking it away, or the
device, leaves the account as it was. So someone no device has heard of is an account like any other, and the
same person known to two devices is one account with two links. A plugin never makes an account, never learns
which account a person is, and is not told a link exists.

**Someone a device knows can be hidden, and the hidden can be seen.** A planning service lists everyone
scheduled, and many of them will never use the hub. Each person offered on the People page has Hide, which
only stops them being offered: nothing about any account changes. Whoever is hidden is listed under one line
that says how many, with Show to offer them again, so hiding is never a way to lose someone. The hub keeps the
name the device gave when they were hidden, because a list of the hidden that could not name someone the
device no longer lists would be no use. Hiding is kept by the device and what it knows the person by, so
someone hidden stays hidden when they are scheduled again. Linking someone to an account unhides them, since
it says they are wanted. The log records that someone was hidden, on which device and by whom, and not who.

**A theme is data, and reaches every page through the file they already load.** Once the colors had names, a
theme could be another value for each name. It is a small JSON file (`contract/v1/theme.schema.json`): an id,
a title, which way around it is, and a color for each name it changes. A color is `#` and hex digits and
nothing else, so there is no way to write a `url()`, a second declaration or the end of a rule into one, and a
theme from a stranger can do nothing but recolor. The hub writes only the id, the names and the colors into
the stylesheet, never the title. It also measures the result the way WCAG does and refuses a theme whose words
could not be read: text on each surface, words on the accent and on each state, and the accent and each state
on each surface. A theme is measured laid over the hub's own values, because that is what a person would see.
The one chosen in Settings is served from `/_hub/tokens.css` after the hub's own values, so no page and no
screen changed to make themes work, and a screen in a sandbox follows along with nothing new allowed to it.
The choice is the hub's, not each person's: one place to set it, and a screen on a wall looks like the phone
beside it. Three things were left out on purpose. The typeface is not part of a theme, because a typeface has
to be loaded from somewhere and a color does not. A page that is already open changes the next time it loads,
not at once, except the Settings page the choice was made on. And a theme cannot yet be added from the store:
the format and the check are what that needs, and they are here.

**A theme from a file is held to the rules of one that ships, and kept apart from them.** A superuser can add
a theme from a file. It goes through the same check and nothing of it is kept unless it passes. One that ships
with the hub is a file in `themes/` and a mistake in it stops the hub from starting, because that is a mistake
in the hub. One that was added is in the database and is checked again at each start, because the hub's own
colors or the marks may have changed under it: if it no longer passes it is left out, the log says why, and
the hub starts. Adding one does not choose it, an id that ships with the hub cannot be taken, and removing the
one in use puts the hub back in its own colors. A theme also has to be the way around it says it is: the
browser draws its scroll bars and controls by that word, so a theme that says dark over a light page is
refused.

**The typeface ships with the hub.** Every page asked for Montserrat and nothing loaded it, so a device that
happened to have it showed one thing and every other device showed another. The hub now carries the font: two
files in `core/web/fonts/`, declared in `tokens.css`, which every page and screen already loads. Nothing is
fetched from outside, so a hub with no internet looks the same as one with it, and no font service learns that
a hub exists. One file holds every weight; the second holds the less common Latin letters and is fetched only
by a page that shows one. A screen is allowed to load from that one folder and nowhere else of the hub's. A
screen's sandbox has no origin of its own, so the font files are served for anyone; they are a public typeface
and say nothing about the hub. A file's name carries its version, and a browser is told it may keep it for
good, so a phone fetches it once. Other scripts fall back to the device's own typeface. The font is under the
SIL Open Font License, whose text sits beside it.

**The hub uses the look of its landing page.** The landing page set the direction: Geist, a smaller and denser
scale, near-black surfaces with a hairline round each, and the accent kept for the one thing to press. The hub
now has the same. Geist and Geist Mono replace Montserrat; each is one file with every weight. The name in the
bar is set in Nunito, as on the landing page, from a file cut down to the letters of that name. Sizes of
words, the height of a control and the corners are names in `tokens.css` beside the colors, so a screen that
links that file reads at the same scale as the hub's own pages. A theme still changes colors only. With a
mouse a control is 34 px tall; on a touch screen it is still 44 px.

**An approved rule shows its steps.** The Automations page said each rule in one sentence. A rule with a few
triggers and steps made a long one, and the landing page shows a rule the way people think of it: what sets it
off, then each thing it does. The hub now sends the same words in parts beside the sentence (`parts` on each
rule), and the page draws an approved rule as a card with each part on a line of its own. The words are the
sentence's own, made in the same place, so the two cannot say different things. A rule waiting for approval is
still shown as its sentence, which is what the person approving it reads.

**Each admin page says what it is, and rows carry only what is done most.** A page opens with its name, a line
on what it is for, and its one main action at the right (Add a device, New automation), rather than a small
heading inside its first card. A person's row keeps Roles and Assign, and Invite until they have signed in;
the rest is under More, so the row is not a wall of eight buttons. A device is one line that opens it.
Settings puts each part's name and purpose down the left and its controls on the right, so each part is as
tall as its controls: in a grid of cards, the long Agent card had stretched the short ones beside it.

**With a mouse, a phone's canvas is drawn the size of a phone.** A canvas's mobile layout fills a wide screen
by design, which suits a tablet or a wall display. At a desk with a mouse it made one phone fader 600 px tall.
There it is now drawn at a phone's width in the middle, when looked at and when arranged, so what is built at
a desk is what a phone will have. A touch screen is unchanged.

**An invite has a QR code, made on the page.** Inviting a team meant reading out an address and a code. The
invite dialog now also shows a QR code of the invite link, which opens the join page on a phone with the code
filled in. The code is made by the hub's own script (`core/web/qr.js`), with no library and nothing fetched,
so an invite is never sent anywhere to be drawn. It was checked by reading its codes back with a reader this
project did not write, at every size it makes, and the tests hold it to those codes. It is dark on light in
every theme, because that is what a camera reads. A hub opened at an address that only means "this computer"
shows no code and says why: the hub does not know its address on the network, and finding out would mean
letting it read the machine's network interfaces, which it has no other need for.

**A device can be turned off, which is not the same as having stopped.** The simulated devices come with the
hub so that a first run has something to move, and there was no way to be rid of them: a hub with real devices
kept a pretend console, a pretend switch and a pretend plan, and the plan's pretend people sat on the People
page for good. Removing a device that came with the hub would leave nothing to bring back, so the answer is to
turn it off. Its program is stopped and stays stopped, whatever would otherwise start it: the hub starting, a
setting changing, a newer version. Everything decided for it is kept, it stays in every list saying "Turned
off", and what it offered (its values, the people it knows) goes with it and comes back with it. Home does not
count it as a device that should be connected and does not list it as needing anyone, which is the difference
from a device that stopped by itself. It works for any device, not only the simulated ones. Turning one off or
on is confirmed like enabling control, since either changes what screens and rules can reach. It is in the
device's config file as `on`: a file can turn a device off, and turning one on from a file is asked about.

**Meters are not values.** A board's meters change twenty times a second on every channel, for as long as it
is switched on. As values they would have been logged, kept, sent to every screen and handed to every rule,
none of which a meter is for. So the contract has a second thing beside a value. A capability's definition
lists its meters apart from its values, each with a range, and a driver reports them in a message of their
own. The hub checks each reading against what the driver's capabilities say it has, takes one outside its
range as the nearest end of it, and holds only the newest of each until they are next passed on, at most every
50 milliseconds. A driver that sends faster is thinned. Nothing of a meter is logged or kept, and nothing sets
one. (A rule could not read one either, until "A rule can compare a meter" below.) A screen is sent a meter
only while it names it in its watch, whole or with a star: asking for every value of a device is not asking
for its meters, since a screen that lists a device's values is not drawing them. What a person may read holds
for meters as for values. A late reading is never sent again, so a screen that stops being sent a meter should
stop showing it. Left for later: telling a driver that nobody is looking so that it can stop asking its
device, and a rule that waits for a level.

**A canvas draws a meter, and never one that has stopped.** A meter piece can be tied to one of a device's own
meters. Nothing of a meter is among a device's values, so Canvas learns of them from the definitions the hub
hands a screen and from what the device says it has. That is how the piece knows its range, how arranging
offers a device's meters by name, to a meter and to no other piece, and how a device without one says "No
meter" and does not show a bar that never moves. A canvas asks for the meters it draws by name, also while it
is being arranged and is asking for every value. A reading is drawn and kept nowhere. The bar jumps up to a
reading and falls away over about a second. The highest reading of the last second and a half stays marked,
and is the number shown, so that the number is something a person can read. One painter draws every meter on
the page once a frame, and changes only what a browser can draw without laying the page out again. With no
reading for a second and a half the meter is empty: the hub never sends a late reading again, so a bar left
standing would show something nobody measured. A meter is one color. Where too loud starts is the device's to
say, and a meter's definition has no place for it yet. There is a canvas of input meters to start from,
offered when a device says it has them. Not done: that place in the definition. The real-browser test sees a
meter move and fall. That it empties when readings stop was checked by hand.

**The agent is told a device has meters.** The agent learned what a device has from what the hub holds of it,
and the hub holds nothing of a meter. On the first real board, asked to build a screen, it said the hub does
not receive the board's meters, which was wrong: it could not see them. Its list of devices now names a
device's meters apart from its values, from what the device says it sends: what each measures, its unit and
range, and how many. It is told with them that none is kept, so it cannot say what one reads right now, and
that a screen can show one by its name. Not done: a way for the agent to learn what a meter has been reading,
which is the summary by the minute still to be built.

**The hub reads and writes files through `node:fs`.** The people who make Deno have said its development ends
about a year after October 2026, so the hub has to be able to leave it. Leaving in one step would mean
changing the web server, the way drivers are started and held to their limits, and every file call at once,
with nothing to show which change broke what. So it goes a piece at a time, each piece working on the runtime
the hub has now. Files are the first and the largest: 107 calls. `node:fs` is the same on every runtime the
hub could move to, and on this one it is held to the same permissions as before. What the hub still uses of
its runtime alone is listed by name in `tests/runtime_test.ts`, with what each waits for. A new use fails that
test, and so does a name left on the list that nothing uses, so the list only gets shorter. How the program
reads its arguments, its environment and its signals, and how it ends, went next, to `node:process`. What is
left, in the order it can go: the web server and its open connections, and starting drivers, which waits on
how a driver is held to its limits once that is not this runtime's flags. Which runtime the hub moves to is
not decided by this. Drivers, the tests and the tools that build a release are not on the list yet.

**The hub moves to Node, and what holds a driver is built apart from the runtime.** The project's owner
decided this on December 12, 2026, on one condition: Mac, Windows and Linux are held equal. Node 26 is the
long-term release and Node publishes it for all three, so the hub itself is not the hard part. The hard part
is what Deno gave for nothing: a driver held to the addresses it was granted, the same way on every system.
Node has permission flags, and says itself that they do not protect against malicious code, so they cannot be
what holds a driver. Four things follow.

The runtime and what holds a driver never change in the same step. The hub moves first. Drivers go on starting
under Deno, whose flags hold on all three systems today, until what replaces them passes the same isolation
tests there. That has to be before Deno's support ends, about October 2027.

What replaces them is one box, the same everywhere: no network of its own, only its own folder in view, a
memory cap, and one pipe to the hub. The hub opens every connection a driver asks for, and checks the address
against what a superuser granted. Operating systems disagree on how to allow one address and refuse the rest,
and all three can refuse the network whole: bubblewrap on Linux, a Seatbelt profile on a Mac, and AppContainer
with a Job Object on Windows. So the rule that matters is written once, in the hub, and each system holds only
the simple part. A driver then asks the hub for its connections and opens none itself, which is an addition to
the contract and is carried by the SDK. Windows is the least proven of the three, so it is not the one left
for last. Its Job Object is also what will hold a driver to its memory there, which nothing does today.

A condition nobody checks is not held. The Windows tests have passed on every run on main this month that was
not cut short, and from here they decide whether a change can merge, as the Linux and Mac tests do. A feature
is done when it passes on all three.

The hub ships the plain Node program beside its own files on each system. Node has a way to pack a program
into a single file, and still marks it as in active development.

Not decided by this: when a driver can also be a WebAssembly component, which can only call what the hub hands
it and needs nothing from the operating system. The box does not wait for it. And not done: any of the above.
This entry is the plan the remaining steps are held to.

**The web server is `node:http`, and the WebSocket protocol is the hub's own.** The second step off the
runtime. `core/serve.ts` is now the one place the hub meets a server: a request comes in as the web's own
Request, an answer goes out as its Response, and a connection that stays open is a small Socket with the six
things the hub ever did with one. The same file was run by Node itself, unchanged, as a check that it is tied
to no runtime.

No runtime the hub could run on has a WebSocket server the others share. The library everyone uses for one was
tried first and taken out again. As it loads it reads two settings from the program's surroundings, and a hub
is started by a small program that is not itself updated, with a fixed list of what the hub may read there. A
hub that used the library could not be started by a launcher already installed, and the tests that update an
installed hub said so. So the protocol is in `core/websocket.ts`: the handshake, and frames in and out, with
no compression and nothing on top. It has not changed since 2011. It is tested a byte at a time, on its own,
and against this runtime's own client and against bytes no real client would send.

Four things the old server did without being asked are now written down and tested, because the hub leaned on
each of them. What a connection hears is handed over one message at a time, each in a turn of its own: three
messages that arrive together used to be dealt with one after another, and a test of the agent failed when
they were not. A connection whose other end has gone quiet is asked every half minute whether it is there, and
closed when it does not answer. A request whose host could be read as somewhere else, or as part of a path, is
refused before the hub sees it. And stopping the hub tells every open connection that it is going.

Measured once each way with the load tool, the hub is no slower on it. Not done: holding back what is sent to
a screen too slow to take it, which the old server did not do either, and running the protocol's public test
suite against it. What the hub still uses of its runtime alone is starting a driver, asking which version the
runtime is, and one scratch folder.

**The hub starts programs in one place, which already works the other way under Node.** `core/run.ts` is now
the only file in the hub that starts a program: a driver, and the few small tools the hub leans on. A test
fails if anything else does. The plan was to put it on `node:child_process` and be done. On the runtime the
hub has today that cannot be used: each time it starts a program it reads a setting from the hub's
surroundings that an installed launcher does not let the hub read, the same wall the WebSocket library hit. So
the file starts programs this runtime's own way while it is on this runtime, and the Node way otherwise, and
both are held to the same promises. The Node way is not left as untested code for the day of the move: a new
check, `tests/node_test.ts`, runs the files that have already moved under Node itself, unchanged, where Node
is on the computer. Today that is the web server, its open connections and starting programs. Each file that
moves is added to it. Not done: the launcher, which stands alone and is replaced whole when the runtime is.
What a driver is started with is still this runtime's flags.

**A team never edits a file or sets a variable to run the hub.** The project's owner set this on December 12,
2026: every permission and every setting is asked for and given on a screen, and if that takes a small program
beside the hub to hold what the operating system wants held, then there is one. It is already how the hub
works: what a driver may reach is approved on its device's page, a device's secrets are typed there, and the
program that starts the hub is given no settings by the team. It rules out, for what is still to be built, a
certificate dropped in a folder, a service installed by hand, and a box for a driver that somebody has to set
up. What is chosen today by whatever starts the hub, and not yet on a screen, is the port it listens on and
whether other computers on the network can reach it.

**What a device found is set out to be chosen.** A driver can already offer choices for a setting a person
types, such as an address it saw on the network, and the hub already knows a broadcast for what it is and asks
a superuser before allowing one. So a driver finding its own device needed nothing new in the contract. What
it needed was to be seen: the choices were only a list that opens once someone starts typing. Up to eight are
now also set out as buttons under the field, each with what it would fill in, and the one that matches what is
typed is lit. More than eight stay a list to type into, since a module can offer hundreds. A person still
chooses, and what a driver may reach is still the address a person chose and a superuser allowed. Checked by
hand in a browser at desk and phone widths with a driver that finds its board. The real-browser test has no
device that offers choices on a typed setting, so it does not cover this yet.

**A rule can compare a meter.** The first team to see meters from a real board asked for the obvious thing
within the hour: turn the music down while someone is talking, and bring it back after. No rule could, because
a rule read only what the hub holds and a meter is held nowhere. Now a rule may name a meter where it
compares: in a condition, and in "rises past" and "falls past". That is all of it. A meter cannot be set,
saved, copied, followed or linked, and "becomes" and "changes" are refused for one, each with a reason that
says what a meter is for. The engine notes the newest reading of each meter a live rule names, in memory and
nowhere else, and looks at those rules again when one arrives. A hub with no such rule does one lookup for
each batch of readings and nothing more. A meter not heard from for two seconds is unknown, and unknown never
sets a rule off, so a driver sends every meter it has each time, changed or not. The reading a rule fired on
is in the log line that says it fired, as every value a rule reads is. No other reading is logged. A rule
written to fire on every syllable is stopped by the limit every rule has, ten runs in ten seconds. Where
someone chooses what a rule reads, a device's meters are offered among its values and marked as meters. The
agent is told the same, and how to write such a rule. Checked by tests against the simulated board. Not
checked against a real one.

**A rule that acts while something is true can hold on.** Sound is never steady. Speech drops below any level
between words, so "while the microphone is loud" ends several times a second. The while form takes `hold`, in
seconds: once true, its condition counts as true until it has stayed false that long, and only then are the
steps for when it stops run. The same could be spelled with `for` and two `not`s, and was not left at that for
a reason beyond how it reads. Written that way, a rule runs its "when it stops" steps a few seconds after the
hub starts, because having been quiet for three seconds since the hub began looks the same as having stopped.
A hold only ever counts from a condition that was true. The automations page has it as a field of the form.

**A value on its way somewhere is saved as where it is going.** A rule that saves a level, turns it down, and
later brings it back over a few seconds can be set off again before the level is back. Saving what the board
holds at that moment would save somewhere on the way up, and the level would end a little lower each time
someone spoke over the tail of the last time. A value the hub itself is moving is saved as the end of that
move. The test breaks if this is taken out: the level never gets back to where it began.

**A fade is not ended by the fade it took over from.** A fade ends the moment anyone else sets its value, so
that a person's hand always wins. It told its own steps from anyone else's by the run they belonged to. But a
board takes a moment to answer, and when one fade of a level takes over from another, the first one's last
step is still on its way there and back. The new fade took that for someone else's hand and stopped where it
stood. On the simulated board, which answers at once, this was rare. On a real one it would have been the
usual case, and it is exactly what turning something down and bringing it back does. For two seconds after a
fade ends, its steps are still known as the hub's own to whatever fades that value next. A person's hand still
ends a fade at once. The test has the simulated board answer slowly, and fails without this.

**A superuser can read the log on a page.** Everything is in the log, and until now the only ways to read it
were to ask the agent or to type an address that answers in JSON. The first person to run a real board asked
where the log was. It is at `/admin/log`: part of Home, which shows the last six lines and the way to the
rest. Each entry is one line in words, newest first, a day under its date: what happened, to what, who asked
and through what, and the heart of it, which is the change made or the reason it was not. A line opens to the
entry itself, whole, so the words can always be checked against what was written. The words are made in the
hub (`core/log_view.ts`) from the names it already has for devices, values, people, rules and screens. The
kinds of entry people meet most are named there. Any other kind is said from its own type, so an entry added
to the hub later is still shown, and none is hidden for want of a name. It narrows to changes, problems,
automations, devices, people or the agent, to one device, to one automation with what that automation did, and
to one request. The address says what is shown, so a device's page and each automation link straight to their
own part of it. A request is one line, what became of it: the line that only says it was asked is shown with
the rest of its own request and nowhere else. It reads a page of fifty at a time, the newest thousand from
memory and the rest from the disk, and never more than twenty thousand entries for one page. It keeps itself
current while it is looked at, and a line someone has open stays open. Nothing here writes to the log or takes
anything out of it. Not built: searching the log for words, and choosing a date.

**Three things the first day with a real board tripped on.** None is new work. Each is a place where the hub
knew what was wrong and did not say it, or let two things stand where there should be one.

- _Two copies of the Mac app._ A newer copy was downloaded and opened with the old one still running. Each
  kept a hub going and stopped the other's, and the page in the browser was answered by whichever was up. The
  app now keeps its own process number in its folder. A copy that starts while another is open on the same
  folder asks that one to quit, the way the Mac asks, which stops its hub first, and waits for it to go. It
  checks that the number is a copy of this app before it asks. A check on GitHub's Mac opens the app twice and
  holds that there is one app and one hub afterwards.
- _"It needs a newer version of Skillfully."_ A driver written for a later hub was refused with the reason
  first and nothing to do about it. It now says to update Skillfully in Settings and try again, and the detail
  comes after.
- _"Preamp" twice._ A profile's settings are grouped, and the hub's group for a preamp's gain and phantom
  power sat above a group a board calls "preamp" itself, which is trim and low cut. The hub's group is now
  called what it holds: "Gain and phantom power".

**What a meter read is kept as a short summary.** The first team with meters asked whether the agent could
tell that one keyboard patch is louder than another, or that a singer has been running hot for a month. Not
from readings: there are twenty a second from each of seventy meters, and none is kept. What is kept is three
numbers for each half minute a meter was playing: the most it read, the mean of what it read while it was
playing, and for how many of the thirty seconds it played. A mean over silence says nothing about how loud
something is when it is used, so silence is left out of it, and a half minute with nothing playing keeps
nothing at all. A silent board costs no space.

"Playing" is a reading above a level the meter's definition gives (`playing`, new, optional). A mixing
console's meters say -60 dB. A meter whose definition says nothing counts anything above the least it can
read. The hub's code names no level and no kind of device. A reading stands for the time since the one before
it, and for no more than a second after a gap, so a board that stopped sending is not counted as playing
through the gap.

The summaries are rows in the hub's own database (`core/meter_history.ts`), written once each half minute for
each device, in one go. They are kept 35 days and never more than a million, about 95 megabytes, oldest
dropped first. Measured: a row is 93 bytes, and taking in one batch of 64 readings costs 6 millionths of a
second, writing included. One input playing through a two-hour rehearsal is 240 rows. The agent reads them
with `meter_history`: every meter of a device over a stretch of time as one line each, to compare inputs, or
one meter step by step. It sees a meter's history only where it may see the meter. It is told what the numbers
are not: a mean of meter readings is not loudness as an ear hears it, and a gap is silence or a hub that was
not running, which this cannot tell apart.

Thirty seconds and three numbers were the team's call, over one summary a minute or one a song. A song is not
something the hub knows the edges of, and the agent can lay the half minutes against a plan's times itself.
Not built: a screen that draws the history, a setting for how long it is kept, and anything from a real board,
which the first week of use will show.

**A meter is colored by what its kind of device says is high.** Every meter was one color from end to end, and
a level two decibels from clipping looked like any other. A meter's definition may now give two marks: `high`,
above which a reading is worth a look, and `over`, above which it is too much. A mixing console's say -12 and
-3 dB. Canvas paints a live meter's length once: its own color up to `high`, a warning color to `over`, and
the color for trouble above it. What moves is a cover over the part above the level, so twenty times a second
the browser still only moves one thing. The highest of the last moment takes the color of where it got to, in
its mark and, past `over`, in its number, and says "high" or "too much" to a screen reader, since not everyone
reading a meter sees its color. A meter whose kind gives no marks is one color as before. Nothing else in the
hub acts on the marks. The agent is told them, so that it can say a peak was near the top from the summaries
it reads. Checked in a real browser against the simulated board. The marks for a console are a judgment, in
one file (`capabilities/console.json`), and easy to move.

**What the first real log showed about the log.** A team pasted a page of it from a real board, and three
things in it were the page's own doing. A single value changed at the device was printed as the data it was
kept as, where every other change reads "what it was → what it is": it reads that way now, and is about the
value, not just the device. A level was given to a hundredth, so a fader the board settled a hair away from
where it was asked was flagged as "asked for" something else on every step: a number of ten or more is now
given to a tenth, as a fader is read, and the flag shows only when the two still differ. And every fade began
by setting the value to what it already was, which cost a message to the board and a line that said "-11.5 →
-11.5". A fade's first step is now one step's time in.

**The hub has its signing key, and the release step checks it as a hub would.** The key was made on the
maintainer's computer. Its public half is in `HUB_KEYS`, and its private half is a secret of the `release`
environment and is nowhere else: not in the repository, not in a log, and not on the computer it was made on.
From the first version that has the key, a hub updates itself. A hub from before it is replaced by hand once.
The release step used to take any failure to sign as "no key yet" and quietly publish nothing. It now tells
three things apart: no key, which is still quiet; a key it cannot sign with; and a key whose signature
`HUB_KEYS` does not accept. The last two fail the step, because the other way to find out is a team waiting
for an update that every hub is refusing.

**A section of a board may have a name, a mute and a fader of its own.** A board's mains, matrices and DCAs
had one place, `section/{sort}/{which}/{group}/{setting}`, and everything in it was text the hub passed on
without knowing what it was. That is right for an effect's parameters. It was wrong for a main fader: a rule
could not fade it, a canvas could not put a fader on it, and the agent told a team their board had no main
control. So a section may now have three things itself, `section/{sort}/{which}/name`, `mute` and `fader`,
which mean on it what they mean on an input or a bus, and are a text, a switch and a number in dB with a
range. What stays as it was decided is who names the sections. The definition still names no sort: the board
says it has a `main` called `st` or a `dca` called `3`, and how many of each is whatever it reports. Giving
mains, matrices and DCAs a place each was looked at again and left alone, for the reason given then: the next
board has mute groups, or four mains, and would not fit. A board says which of the three its sections can have
(`section` in its options, beside `sections` for their other settings), and not every section need have each:
an effect has no fader and reports none. Where a value is read back to people, a part of its name the device
chose is now said as the device wrote it, "Section fader (dca 3)", not "sort dca, which 3". The simulated
board's two DCAs have a name, a mute and a fader this way. Not built: a meter on a section, which needs the
hub to learn the names of meters it is not promised; and the Team screen does not keep a section's own mute
and fader in a profile, only its other settings.

**A section of a board may have a meter, and the hub learns of it by hearing it.** A meter was always counted:
input 1 to 48, bus 1 to 16, so the hub could list every meter a board has from what the board declares. A
main's meter is under names the board chooses, `section/main/st/meter`, and cannot be counted. So a meter's
name may now have parts the driver chooses, as a value's may, and such a meter is not promised. The first time
a driver sends a reading for one, the hub remembers its name, and from then on the agent, a rule's list of
what it can read and a screen's list of meters all include it. The name is all that is kept: a reading is
still shown and summed up and never stored. Screens are told the names with the rest of what they are told
about a device, and again when there are more, for the ones the person looking may read. The other way was for
a driver to declare its sections in its manifest, which would have had every board's sorts written down twice
and kept in step by hand. The simulated board has a main with a meter. Not built: the Team screen still does
not keep a section's own mute and fader in a profile.

**The agent uses the hub's skills, and a skill adds no reach.** A skill was a kind of plugin the hub loaded
and listed, and its agent never read one. Now the agent is told, in the hub's own words, that the hub keeps
skills, and has two tools: one lists them and one reads one whole. Three things were decided. First, no word
of a skill is in what the hub itself says to the model. Everything a tool gives the model is data and not an
instruction, and that stays true of everything but this: a skill is the one thing the model is told it may
follow, because whoever runs the hub chose to keep it here, and only as a way of doing what the person asked.
Where a skill asks for anything else, the model is told to leave that out and say so. Second, a skill cannot
widen anything. What a run may see and change is settled by the agent's roles and the person asking before a
skill is read, and the tools refuse the same things with a skill as without. Third, a skill is offered only to
a run that can already do what its `uses` says it needs, so the agent is not handed a way of doing something
it would be refused: one that needs the log is for a run that may read the log, one that needs a kind of
device is for a run with one in reach, and one that changes things is for a run that may ask for changes. The
log says which skill was read and which version, never what it said. A skill is at most 20,000 bytes, handed
over whole or not at all.

**A skill is added from the store, and the store lists skills apart from devices.** A hub took only drivers
from the store, so a skill could reach a team only inside a hub release. A package may now be a skill: one
folder with its `plugin.json`, its `SKILL.md`, and at most other text. No runtime has to recognize it, since
nothing in it runs, so it is read in the hub's own code, and anything in one that is not words is refused. A
skill keeps the id and the name it came with: there is no second copy of a skill as there is of a device.
Adding one asks a superuser to say who they are and nothing else, because a skill reaches nothing and is
allowed nothing. Before that they are shown what it is for, what it needs, and every word the agent would be
handed, as text. It is kept under the hub's data like an added device, is there for the agent's next question
with nothing started again, and is replaced or removed from the same place. Where it came from is a record in
the hub's database, and a skill with no such record came with the hub and stays. The store's list has its
skills under a key of their own, `skills`, beside `modules`. A hub from before this reads only `modules`, so
it is shown nothing it would then refuse. Whatever a list says a skill may reach is dropped when the list is
read. In the log a skill that is added, updated or removed is said to be a skill. Not built: screens from the
store, which need the same and more, since a screen has roles and permissions to decide; and telling a
superuser, beside a skill, that their agent cannot use it yet and why.

**A definition can say a value is one of a few fixed words, and a board says what kind of thing each of its
sections is.** The contract was neutral about a board's shape: how many inputs, what ranges, which sections
there are and what the board calls them. It had no way to say what a thing means. A main was known as a main
only by its name, "main st" on one board and whatever the next maker writes on another. A model reading the
name usually guesses right. A rule, a screen and a skill cannot be built on a guess, and the hub is meant for
any board. So the contract's language gains one thing: a text value may have `choices`, the words it can be,
each with what a person is shown for it and what it means. The hub refuses any other word, set or reported,
and whatever lists a value says what it can be. With that, a section reports its `kind`: main, matrix, group,
mute-group, effect or other. The board keeps its own names for its sorts, and the kind is what code goes by.
The words are few on purpose. A kind is added when a board has something none of them fits, not when a maker
has another name for one of them. A board also says which of its inputs, buses and sections are tied as a
stereo pair (`linked`: the other one's number, or its name among sections), so that a screen or a rule can
treat a pair as one thing on any board. A driver used to cope with pairs alone, and nothing else could know.
Boards make stereo in two ways, and the contract has both: some tie two mono strips together, which is
`linked`; others have strips that are stereo in themselves, which is `width` (mono, stereo or mid-side). A
board says whichever is true of it. Not yet in the contract, and next: where a send is taken, before or after
the fader; and what feeds what, which is whether an input goes to a main, what is in each control group, and
what each matrix is fed from. Left as the board writes it, on purpose: EQ and dynamics, which a shared
vocabulary across makers would be a large design of its own.

**Where a send is taken, what goes to what, and what is in which group.** These are the parts of a board's
routing that every board has and each maker writes its own way: one keeps a channel's control groups as a
number with a bit for each, another as tags in a line of text; one sends an input to its main with a switch,
another with a switch and a level for each of four mains. Left as each board's own settings, an agent or a
skill that sets up a mix would have to be written again for every make. So the console definition gains them,
in three shapes. Where a send is taken is one of six words (at the input, before or after the EQ, before or
after the fader, or as a group), for an input's send to a bus and for anything that goes to a section. What
goes to what is `to`: an input, a bus or a section goes to a section the board names, with a switch, and a
level and a tap where the board has them, which covers an input into a main, a bus into a matrix and a main
into a matrix alike. What is in a group is `in`: an input, a bus or a section is in a control group or a mute
group, or is not. No board has all six taps, so the contract's language gains `offered`: the option in which a
driver lists the choices its device has. The hub offers and accepts only those, which keeps the refusal in the
hub and out of each driver. Both real boards the store has drivers for were read for this, and each has
something the other lacks; the shapes above hold both. The Team screen keeps whatever a send has, so a profile
now holds where each send is taken along with its level, with no change to the screen. Not in the contract: a
bus sent to another bus, which one of the two has and stays among its own settings, and where a board's
outputs are patched, which is a different question from what a mix is made of.

**A driver ships its documentation, as data.** A driver's author reads the device's protocol to write the
driver and then throws away most of what they learned: what the device's own settings mean, their units and
ranges, which setting moves another with it. The agent was left to guess a meaning from a name such as
`eq/1g`, and so was a person on the Controls screen. The contract's definitions cannot hold this: it is true
of one make of device, and often of one model. So a driver may name a file of notes, each about the values
whose names fit a pattern: a title, a description, and for a value the device writes as text, its unit and
range or the words it can be. Three choices in this were weighed. First, where the text lives. Words a driver
sends while it runs would be somebody else's writing arriving at the model unseen, changing as it pleased. A
file in the package is checked and signed with the package and is the same for as long as that version runs.
It reaches an agent as a tool's answer, marked as the driver author's, under the rule every tool's answer is
under: data, never an instruction. Nothing about it is in the agent's standing instructions. Second, what the
hub holds a write to. A word that is not one of a note's choices is refused, as a word outside a definition's
choices is. A number past a note's range is not: the hub has never refused a fader past its range either. It
sends it, the device holds what it can, and what the device then says is what is reported. A note's range is
there so that whoever asks knows it beforehand. Third, what an agent is shown. A note is given only when it is
the note for some value the asker may see, so the notes say nothing about what is not theirs to see. Not done
yet: showing a driver's notes to a superuser when it is added and to a person on the Controls screen, handing
them to screens so a canvas can draw a slider for a setting the board writes as text, and checking a rule
against them before it runs.

**What else moved, and notes for people.** Two things followed from a driver's notes. First, a device ties
values together and nothing in a name says so: a board keeps one tap for a pair of buses, two strips are
linked, a preamp feeds two inputs. A note can say so, and the agent reads notes, but a note is only as good as
its author. So the hub also says what it saw. When the agent has set a value, the hub tells it which other
values on that device changed while it was being set and for a quarter second after, as far as the asker may
see them. It needs nothing from the driver and holds on any device. A change someone else asked for at that
moment is left out, by its trace. One made at the device in the same quarter second cannot be told apart, so
the agent is told these changed at the same moment, which usually means the device ties them, and not that the
one caused the other. A listener that listens for a moment can now stop listening. Second, the notes are not
only for the agent. A screen is handed the notes that are about values it may read, and the Controls screen
shows them: the driver's name for a setting above the device's own spelling of it, what the driver says it
does, a list to pick from where it is one of a few words, and its range and unit where it is a number written
as text. The hub's own pages are not sent notes with their list of devices, which they ask for often. Not
done: showing a driver's notes to a superuser before it is added, what else moved for a person's own change on
a screen and for a rule, and a Canvas control drawn from a note.

**What a real model could not do on a real board, and what was done about it.** On Dec 13, 2026 the agent was
asked on a real X32 whether it understood the whole board, and to rename an input. It read the driver's notes
and gave a fair account of what it could and could not see. It could not rename the input: a name was
read-only in the definition, for every board, because the first board's driver could not set one. That is the
wrong place for it. Whether a value can be set is sometimes a fact about the device and not about the kind of
value, so a value may now say `writableWhen`, the option in which a driver says its device can set it. A
board's names say so, each sort apart, and a driver sets `rename`. Everything that asks whether a value can be
set is answered for that device, so nothing else changed. The agent also said it could not see what feeds an
input, or what a meter reads now. So an input says its `source`, in the board's own words and read-only, since
patching a board from here is a larger thing than a value. And the agent can read a device's meters as they
are at this moment. The hub keeps the newest reading of each meter in memory for that, and nothing of it is
logged or kept past the next reading: the log says a meter was read and never what it read. A reading is one
moment, and the tool says to read twice before calling something silent. A Team profile is put on other
inputs, so it leaves out what says which input this is and not how it sounds: its name, what feeds it, and
whether it is stereo or tied to another. The last of those had been getting into profiles since the X32 driver
began to report it. Still outside what a driver shows: how a board's outputs are patched, its scenes, its
monitor and talkback, and its effects.

**A list the agent was shown as whole and was not.** A note can say a value is one of up to 100 words. The
agent was handed the first 40 of them with nothing to say there were more, and a search of the notes did not
look inside them. An X32 has 74 icons, and the one a person asks for by name, a handheld mic, is the 50th: the
agent would have been certain there was no such icon. Now the note itself, read with `device_notes`, lists
every word it has. Beside a value that was found the list is still cut at 40, since the same note stands
beside every input's icon, and it says how many more there are and where all of them are. A note shared by
several found values is given once, and the others name the value it is beside. What was searched for is kept
in a cut list and is also given by itself as `matches`, because a list of numbers comes out in the numbers'
order whatever order it was made in. A value says what the driver calls the thing it holds now (`which_is`),
and is found by that: "handheld" finds the strip that shows one. A value is found by something it could be set
to as well, after everything found by what it is, so that a channel called "Vocal mic" is never crowded out by
every label that could show a mic. A number in a search is never looked for among what a value could be: it
says which thing is meant.

**What a strip's label looks like, on any board.** A label on a board has a color and a picture beside its
name, and a screen that draws a strip has to show them. Both are the board's own: an X32 has sixteen colors
and 74 icons, a WING twelve colors, and no two makers number them alike. So the console gets shared names for
them, `color` and `icon` on an input, a bus and a section, and the value under each is the board's own word.
What a word looks like is the driver's to say, in its notes, where it already says what the word means: a
choice can carry a color, and the path of a picture in the driver's package. A picture is not put in the notes
themselves, which go to every screen with every device and to the agent's tools. A screen asks the hub for the
pictures it is about to show, by path, and is handed only ones that a note it was given names, each written
out so that a sandboxed page can show it as an image with nowhere to fetch it from. Nothing new can be learned
by asking, and no address on the hub serves a driver's files. A picture comes from whoever wrote the driver,
so it is held to plain shapes when the driver is checked, and again by only ever being shown as an image. Only
its shape is used, so one drawing reads on any theme and on any label color. A color and a picture are for
people: the agent is given names. Whether a label can be set is the board's to say, as with a name
(`relabel`). A Team profile leaves the label out with the name: it says which strip this is, not how it
sounds. The X32 driver uses the shared names and ships a picture for each of its icons. The WING driver uses
them too, with a color for each of its eighteen and no picture for an icon, since nothing this project may
read says which icon is which.

**A strip on a canvas.** A fader on a canvas had its name over it, and a meter was a piece of its own with a
name of its own. A person asked for what a board has: the label, with its color and its picture, across the
top of both. A canvas knows nothing of consoles, so a strip is not a new kind of piece. A slider and a meter
can each name the value that holds a label's color (`tint`) and the one that holds its picture (`icon`), and a
slider can name a meter to stand beside its track. What a color or a picture looks like comes from the
device's driver, by way of the notes and pictures the hub hands a screen, so the same canvas draws an X32's
labels and a simulated board's. The name is written in whichever of the hub's own two inks reads on the color.
Nobody adding a fader should have to know those are four values. So a slider or a meter added on the page
takes them by itself, from the nearest thing above its value that has a name: the level of input 3's send to
bus 2 belongs to input 3. That rule is about how devices name things, not about consoles: an outlet's
brightness takes the outlet's name the same way. The canvases Canvas offers to start from are strips too. A
canvas written before this is unchanged, and its sliders can be made strips in the panel. Not done: the label
drawn the other way round, which some boards have, and a label on pieces other than a slider and a meter.

**A change of color or picture is shown, not only said.** The agent set a label's icon on a real board, and
the question the person approved read “25” (Guitar Amp). They could not see what they were agreeing to. The
question now carries how the word looks, where the driver's notes say: what the value shows now and what it
would show, each with the driver's name for it, its color and its picture. It rides on the interrupt that
asks, in its metadata, so any screen that asks can draw it, and Ask draws it under the question. The hub
writes the picture out itself, because the screen that asks may have been given no notes for that device and
so could not ask for the picture. That is no wider than what the person was already allowed: they are asked
only about a value they may set. The question still says everything in words, and the yes is still to exactly
what the words say. The look is not what would be done, so it plays no part in checking that a yes is to the
same thing. It is for people: the agent is told names as before, and the log holds none of it.

**A screen is added like a driver, and gets nothing by being added.** The hub took drivers and skills from the
store and refused a screen, so every screen shipped inside the hub and changed only with it. A screen is code
a browser runs, and the question was what adding one should be allowed to mean. It means the least it can. A
package is read here and nothing in it is run by the hub: it may hold only the kinds of file a hub serves for
a screen, and words. Its pages are served the way every screen's are, shut in a frame with no origin and no
network, so what it can do is what the hub will do for it, and that is settled as it always was: by what its
manifest says it uses, by the devices a superuser chooses for it, and by the abilities a role switches on.
Adding one decides none of those. It has no devices, and nobody but a superuser can open it. A superuser reads
what it can ever use and what it offers a role before saying yes, in words the hub writes from the manifest
and never the screen's own account of itself.

A newer version is the delicate part. A role names an ability by its id, so a version that keeps the id and
has it allow more would hand more to everyone with that role, and nobody would have been asked. So a newer
version is fetched and read first, and what it could do that the one here cannot is set out before the yes:
anything more under `uses`, and each ability that would allow more. An ability that is new does nothing until
a role switches it on, and one that allows less is said and is no cause for care. That is the same whether the
newer one comes from the store or from a file. Whoever has the screen open is sent the new one: the hub says
which version it has when a page connects, and a page showing another loads again.

Removing a screen takes away what was decided for it: its devices, and what every role allowed on it, so that
something added later under the same name starts with nothing. The same is done when one is added, for
whatever a folder removed by hand left behind. The documents people saved with it are their work, kept where
they are, and there again if the screen is. The five screens that come with the hub are not the hub's data:
they are replaced with the hub, and a package under one of their names replaces nothing. (That changed: see
"The hub's repository holds no screens and no skills" below.) From here on a new screen goes in the store and
not in this repository. Not done: showing a screen's pages to a superuser before it is added, and telling them
when the store has a newer one without their opening the page.

**A screen can ask how loud things were.** The hub has kept a summary of each half minute a meter was playing
since it first heard one, and only the agent could read them. The first screen meant for the store is one that
draws them, and a screen in the store can use only what the contract gives every screen. So a screen may ask:
every meter of a device that played in a stretch of time, each as one summary, or one meter in steps. It is
told of the meters its person could watch through it now, and of no others, so the past is no wider than the
present. What it is sent are the summaries. A reading is still never kept and never sent this way.

**What a screen is given is chosen where it is added.** The first version of adding a screen gave it nothing
and sent the superuser to two other pages afterward: one for its devices, one for the roles. The project's
owner said what other platforms taught him: the moment to ask is while installing the thing that is asking. So
the page that sets out what a screen can use is also where its devices are ticked, where each thing it offers
is given to the roles that are here, and where a role it suggests can be made. Nothing is ticked to begin
with, so the rule holds: a screen gets what a superuser chose and nothing else, and one yes covers the screen
and those choices together, since they are read on one page. Every choice is checked against the screen's own
manifest before anything is kept, so a choice that cannot be made leaves no screen behind, and each is then
done and written to the log as the thing it is, the way it would be from its own page. A role of the suggested
name that is already here is given the abilities and not made twice. Giving a role to people stays on the
People page. A newer version is not asked about this way: what was decided stays, and anything new it offers
does nothing until a role is given it.

**The hub's repository holds no screens and no skills.** The project's owner kept coming back to one worry:
apps were still being built into the platform's repository. Five screens and a skill lived here because the
hub's tests used them and because a new hub has to have something to open. Neither is a reason for them to be
the hub's code. They are plugins like any other, so they are the store's now, and this repository names them
and holds none of them.

What it names is exact. `starter.json` lists each by the package the store published for it: the store's
repository, the change that package was built from, how it was built, and the checksum of its bytes. The list
is a file in this repository and is reviewed like any change to it. A package is trusted because its bytes
match the list, and for no other reason, so where the bytes came from does not matter: the store, a mirror, a
folder. `deno task starter` fetches them for someone working here and for every check. A release carries them
beside the list, which keeps the promise that a hub works on its first day with no network.

A hub puts in place any of them it has never had when it starts, and records each exactly as if a superuser
had added it from the store. That one choice is what makes the rest fall out with no second mechanism: the
store's newer version is offered for it, a superuser can remove it, and the log says where it came from. Three
things a hub never does on its own: put back one a superuser removed, touch one that came from a file or from
another store, or let a newer one that could do more than the one here take its place. A newer one that asks
for nothing more does take its place when a newer hub starts, as it always did when screens were the hub's.
One that could do more waits, and is shown to a superuser the way one from the store is, whether or not the
hub can reach a store.

A hub from before this had the same screens in its own folder, with devices chosen for them and roles allowed
on them. When it is updated they come from its release under the same names, and everything decided for them
stays. Adding a screen from the store wipes whatever was decided for a screen of that name, and this is the
one place that is not done, because here the name really is the same screen.

The rule that a screen names no color of its own was a test in this repository over the screens kept here.
With the screens gone it would have held nothing, so it moved into the plugin checker, which the store runs on
every screen and an author runs on their own. A hub still shows a screen that breaks it: it is a rule for
being in the store, not for being added from a file.

The other way considered was a frozen copy of the screens left here, updated from the store. It was turned
down because it is still apps in the platform's repository, and two places for one thing. Not done: the hub's
own tests still start some of the real screens, from the copies the list names, where a made-up screen would
do. The checks that are about a screen, not about the hub, belong with the screen, and the store cannot yet
start a hub to run them.

**A plugin's tests are written with a kit the platform gives, not with the platform's insides.** With the
screens in the store, the tests that ask what a hub lets someone do on a screen had nowhere to go: they were
written with helpers that lived among the hub's own tests. Those helpers are the kit now, `testkit/mod.ts`: a
hub started in the test's process with the simulated devices and claimed, roles made from a screen's own
abilities, people, and a phone that plays the hub's page with the screen open. The hub's tests use the same
kit, so there is one of each thing and it cannot drift from what the hub does. The kit says nothing of any
screen: the role for the one-fader screen that the hub's tests lean on stays with those tests. It is the
second file something outside this repository may import, with `mod.ts`, and changes the same way: with a note
here. A hub can also be started with a plugin folder from anywhere (`--plugin=<folder>`), which is how a
plugin is now tried while it is written, and a folder with the name of something the hub came with is the one
that runs. Not done: the store running these tests, moving Canvas's there, and a way for a screen's
real-browser checks to live with it.

**The hub's tests use stand-in screens, and the real screens' tests are run against every change to the hub.**
With the screens in the store, the hub's tests were still started with copies of the real ones, fetched by the
list. That tied every test of the platform to whatever version of an app was pinned: a screen renaming an
ability would have failed tests that were never about that screen. The tests needed a screen with abilities on
a person's own bus, one that uses any device, one for the agent and one made of documents, so those are what
they have now: a manifest each and a page that does nothing (`tests/fixtures/screens`). They keep the names of
the screens they stand in for, because several hundred assertions say those names, and a note in the folder
says they are not those screens. Every test passed unchanged against them.

That leaves the hub's tests saying nothing about a real screen, which is half of what is wanted. The other
half is the store's: each screen is tested beside itself, against the hub the store pins. But the store finds
out a hub change broke a screen only when it next moves its pin, which is after the change was released. So
the hub's checks run the store's tests too, against the change being made, with the hub's own folder as their
platform (`tools/downstream.ts`). Which tests is pinned like everything else: `starter.json` names one change
to the store as its `source`, and the tool refuses to run unless each plugin the hub ships is, at that change,
the very package the list names. Otherwise the tests would be about some other version. Breaking the hub's
permission check on purpose failed two of the store's tests, which is the proof that it catches what it is
for.

It is a required check. The cost is that a change meant to alter what a screen's test expects takes three
steps: the store's test accepts both, the hub's pin moves, the hub changes. That was chosen over a check that
only reports, because a report nobody has to read is how a hub ships with a broken screen.

The kit's phone now gives up on a request the hub does not answer, and says so (`unanswered`). Writing the
store's test for One fader found that a hub says nothing at all to a request for the log from someone who may
not see it, and the test waited for good. The hub's silence is left as it is. A test should not hang on it.
Not done: Ask has no test against a hub, because the kit has no pretend model, and a screen's real-browser
checks still live in this repository.

**The kit reaches the agent and a real browser.** Two kinds of test still had to be written inside this
repository. A screen that talks to the agent needs a model to talk to, and the pretend model lived among the
hub's tests; it is part of the kit now, with one call that gives a hub an agent that thinks with it. And the
page of a screen is only really tested in a browser, where all of those checks were one long story in this
repository, most of it about Canvas and Team. So the kit has a browser half: a launcher that starts a fresh
hub from the platform with the simulated devices and a plugin folder from anywhere, and a small Python module
a story is written with. The story is handed a claimed hub with its superuser signed in, and the few things
every story needs: giving a screen its devices, opening a screen and waiting until the hub has told it who it
is for, reading what a device holds, asking as the superuser, keeping a picture. Python, because the checks
that are to move are written in it and move nearly as they are. Team's whole story, a hundred checks, was
lifted out and run this way against this change before it was proposed, and all of them passed. Not done: that
story still lives here until the store has it, Canvas's is larger and other stories lean on it, and the
launcher starts no pretend model or store yet, which Ask's page and a screen from the store would need.

**One launcher for every browser test, and Team's story lives with Team.** The hub's browser test and a
plugin's had a launcher each, which would have drifted. The kit's is the one now: it starts the hub, and on
request a pretend store, a pretend lamp and a pretend model beside it, and the hub's own test is that launcher
with all three. Team's story, a hundred checks, is in the store, run there in both browsers against the hub
the store pins, and run here against every change by the same required check that runs the store's other
tests: the browser job fetches the store at the change `starter.json` names and runs its stories against the
hub being changed. What is left of the hub's own browser test is the hub's first hour and the stories of Ask
and Canvas, which are next. Canvas's leans on a device added from the pretend store, a second person and files
written into the hub's data, all of which a story can now reach.

**Home says when a screen or a skill has a newer version.** Every screen is the store's now, so a newer one is
the ordinary way a screen changes, and the only place that said so was the Screens page, to whoever happened
to open it. A device's newer version was already listed on Home under what needs attention. A screen's and a
skill's are listed there the same way, each leading to the place it is looked at and taken: nothing is taken
from Home, because before a newer screen takes an older one's place a superuser is shown what it could do that
theirs cannot, and that is shown there. The same line appears for a newer one that came with a hub's release
and waits, since the page is told of both the same way.

**What the hub's browser test is for, now that screens have their own.** It is the product's first hour: a hub
with exactly the screens and the skill its release carries, claimed, set up and used, in a real browser. That
is the platform's to prove, because a release is the hub and those packages together. A screen's own page, on
its own, is the screen's to prove, beside it in the store, and Team's is there. What is left in the hub's test
of Canvas and Ask is woven through the hub's own story (a device added from the store drawn on a canvas, rules
written against its values, the agent drawing a canvas that waits for a yes), and lifting it out means
building that state again somewhere else. The parts that are only about Canvas's page (every kind of piece,
arranging, a layout for a desk) have since moved to the store: see the two entries below.

**Every screen has its own tests, found by their names, and a story says what it needs.** The project's owner
put it plainly: every screen should have its own tests that get run, and which ones is up to the screen. That
is how it works: a screen brings `*_test.ts`, `*_hub_test.ts` and `*_browser_test.py` in its folder and the
runners find them, here and in the store, with nothing registered anywhere. What was still missing was a story
being able to set up more than a claimed hub. Canvas's needs a device nobody wrote a driver for, a second
person on a phone of their own, and the folder a change is proposed in as a file. The kit gives those now
(`role`, `person`, `add_from_store`, `config_folder`), with a set from inside a frame and the probes that try
every way out of one, so any screen's story can prove it is shut in. A hub started for a plugin's story has
only the plugins named, and not the screens a hub comes with, so it is the same hub on every computer: before
this it depended on whether those happened to have been fetched. Canvas's page story, eighty checks, was built
in the store from the hub's test with a setup of its own and passes there against this change. On an SDK: the
shape of a plugin, how a screen talks to the hub, the look and the test kit are settled enough to be wrapped
in one. What it would add is a library for a screen's side of the messages, which every screen writes by hand
today, a package with a version in place of a path into this repository, and one language for tests. None of
that is built.

**Canvas's own page checks have left the hub's browser test.** They are in the store beside Canvas, 81 checks
that pass in Chromium and WebKit there, and every change to the hub still has to pass them, because the hub's
browser job runs the store's stories. What the hub's test keeps of Canvas is what runs through the hub's own
story, and no more: a device added from the store is put on a screen from the buttons its author gave it and
one of them is pressed; the bar's full screen is tried on that screen; the agent draws a canvas that waits for
a yes; a canvas written as a file shows a plan's times and its list; and the look is checked on a screen that
draws a board. The canvases the hub's browser test used to copy from `tests/fixtures/canvas` went with them,
all but one that the test of saved documents still reads. One thing the moved part did quietly had to stay: it
turned Sam back on and signed Sam in again, which later parts of the story rely on, so that is now a step of
its own with a check. The hub's test went from 412 checks to 336, and Canvas's look can now be reworked in one
pull request to the store. Moving where the store's tests are taken from was the last step here and had no
command of its own: `deno task starter --pin` reads the store's whole signed list to do it, which is more than
is needed when only a plugin's tests changed. `deno task starter --source` moves that one line and touches
nothing else, and it is what moved it in this change.

## Open, and worth deciding before the next stage

- **How long the log is kept.** It is append-only and nothing is removed. Now that a move is written as two or
  three entries and not sixty a second, it grows by what people do, not by how long a thumb is down, and a
  year is far smaller than it was (`docs/performance.md` has the measure). It still has no end. Starting a new
  log file each month, with older months as files that can be moved off the hub, would give it one. Not done:
  it is no longer pressing, and it touches every reader of the log.
- **Giving a role one canvas and not another.** Canvas's abilities are for the whole screen: "use everything
  on a canvas" reaches every connection Canvas was given, and a person is shown every canvas that has
  something of theirs on it. A video volunteer who should have the switcher canvas and nothing else cannot be
  given exactly that yet. It needs a role to be able to name a canvas, and the hub to hold that person to what
  the canvas is tied to.

- **Plugin dependencies.** Plugins run with no access to the internet or npm at start. The in-repo plugins
  import the SDK by relative path. A real install step must copy a plugin's dependencies into place first.
  This is also where Companion modules, which are written for Node, need testing.
- **UDP.** A WING driver using OSC needs to send and listen on UDP. Deno gates this with the same network
  permission, including the local address it binds, so the manifest format may need a way to declare a
  listening port.
- **Hard limits.** Memory and processor limits are soft (see above). Whether to add operating-system limits on
  Linux, and what to do on Windows, where neither is read yet.
- **A very large single message.** The hub drops a message over 8 MB, but only after receiving all of it.
- **The hub itself.** Nothing restarts the hub if it stops. That belongs to how it is installed (a system
  service).
- **Log retention.** The log grows forever. No rule yet for how long to keep what.
- **HTTPS.** Sign-in crosses the network unprotected, and phones hold back their best features (a proper
  install, keeping the screen awake) from pages that are not served securely. The domain `skillfully.live` is
  registered, which makes one option possible: each hub gets a name under it with a real certificate.
- **The storage interface.** The log and the people list share one SQLite file on the hub's own disk. Pointing
  a hub at a database on the network, or copying between two hubs, needs storage behind one interface first.
- **A place for plugins to keep data.** The team roster and saved mixes need it. Nothing a screen does today
  outlives the page.
- **A ceiling on what others can do to your ears.** A superuser can raise a send into anyone's bus without
  limit. Hearing safety needs a cap and a ramp that apply to everyone but the bus's owner, and a limiter at
  the board itself.
- **The People page is part of the hub, not a plugin.** That keeps PINs and the power to grant roles away from
  plugin code. Whether a plugin should ever be able to ask for people to be added or granted, with a superuser
  approving, is undecided.
- **Slots are flat.** A person has one `ears`. A team with two boards, or a person with two mixes, needs slots
  that say which device they belong to.
- **Sign-in tries are counted per person and per network address.** Behind a shared address, one person's
  mistakes could make others wait.
- **Capabilities from outside this repository.** Definitions live in `capabilities/`. There is no rule yet for
  a plugin that brings its own, or for naming them so two authors do not collide.
- **Browser coverage.** The screen sandbox was proven in Chrome only. Safari on a phone matters most and has
  not been run.
- **Record and replay.** The spec calls for recording plugin traffic and replaying it as tests. Not built.
- **The store's key has one keeper.** The private half is a secret of the store repository's publishing
  environment, made on its owner's computer. Nobody else can sign a list, and if it is lost a new key has to
  reach every hub through a new version of the hub.
- **Advice is about where, not what.** The store can advise on a kind of place or one address. It cannot yet
  say "this action is the dangerous one".
- **Updating is one device at a time, by hand.** A hub notices a newer version and offers it. Nothing updates
  by itself, and a device added from a file has no update except adding it again.
- **A version cannot be gone back to.** The hub keeps no copy of the version it replaced. If the store lists
  an older one again, that can be taken; otherwise the newer one stays.
- **The first real download has not happened.** The tests use a stand-in store on the same computer.
- **A question an admin cannot judge.** "Send to every device on your network, port 9999" is worded plainly
  and carries a warning, but someone still has to decide. The reviewed list is what will answer it for them.
- **Several rounds.** A device may ask, restart, get further, and ask again. Each round is a restart.
- **Starting another program shows up as reading the environment.** The runtime stops it one step earlier than
  the attempt itself, so that is what is noted.
- **Updating a device's module.** A newer package can only be added as a new device. There is no update that
  keeps the settings, and no way back to the version before.
- **Secrets on disk.** A device's settings, secrets included, are kept as plain text in the hub's data folder.
  They are out of the log and off the page, and they are not encrypted at rest.
- **Parts of a module's settings form.** A setting that picks several things at once is not shown, and a
  module's rule for when to show a setting is ignored: every setting is always shown.
- **The agent sets values, presses buttons and writes screens' documents, and that is all it does.** It cannot
  remove a document, propose a change to a device's settings, add a device, or do several things as one step.
- **A canvas the agent writes is checked against the schema, not against the screen's own deeper rules.** One
  that passes the schema and still cannot be drawn is shown as such in the preview, with what is wrong, and
  the person can say no. The agent is not told why unless the person tells it.
- **Every yes is asked for, every time.** There is no "yes to this kind of thing from now on".
- **Nothing limits what the agent spends.** Every use of its model is in the log with its tokens, and one
  question is at most eight turns. There is no cap by the day or the month.
- **Skills are not yet given to the agent.** A skill is text that teaches an agent one procedure, and the hub
  loads them. The engine does not offer them to the model yet. When it does, a skill will be something the
  agent can read, and never a way to reach more.
- **An agent that guides a contributor.** Checking a plugin, proving a driver, reporting what it asks for and
  adding it are each one command. A skill that chains them, from an idea to a pull request on the store, is
  the intended way in for someone who has never contributed.
- **Roles cannot name a connection.** A person allowed to operate Controls can operate every connection
  Controls was given. An ability can be limited to certain values, but not to one device among several of the
  same kind.
- **Controls shows the first 150 values of a connection.** A soundboard has thousands. The search box narrows
  them, and that is all the organizing there is.
- **Automations.** "When this reading becomes that, do this action" needs something that watches and acts with
  nobody at a screen. It would be a new kind of plugin with its own approved connections. Not designed yet.
- **Packages of several plugins.** A screen and the driver it was written for cannot ship as one thing yet.
- **Newer Companion modules.** The bridge runs modules built on `@companion-module/base` 1.x. Modules built on
  2.x load differently and are refused at install with a plain reason.
- **What Companion does on a module's behalf.** Sending OSC and sharing a UDP port are asked of the host, not
  done by the module. The bridge refuses both and records that the module asked.
- **A module's upgrade scripts.** Companion upgrades a module's saved settings between versions of the module.
  The hub keeps what a module saves and hands it back, but starts every module as new, so its upgrade scripts
  never run. A module whose settings changed shape between versions may need them filled in again.
- **The Mac app is not signed.** Without an Apple developer account, a Mac has to be told once to open it
  anyway, under Privacy & Security. Signing is in the build already. Having Apple check each build, which is
  what removes that step, needs the account and is not wired up.
- **A Windows app.** The same three things in another language. Not started.
- **License.** Not chosen.

## Not tested

- Any real soundboard. Everything here runs against the simulated board.
- The Mac app, beyond what a check can do. Every check builds it on a Mac, opens it the way a person does,
  takes a picture of its window, claims the hub, reads the real store through it, quits it and forces it to
  quit. No check presses a button in the window, starts it at login, or sees what the Mac asks the first time
  an unsigned app is opened. One person has run it, on an Intel Mac.
- Windows, on a real machine. The tests pass on Linux, macOS and Windows on GitHub's machines, and the
  real-browser test passes in Chrome and WebKit there. On Windows the hub cannot yet read a plugin's memory or
  processor use, so those limits are not enforced and their tests are skipped. A change that fails on Windows
  cannot merge.
- Safari on a real phone. WebKit on Linux is the same engine, not the same browser.
- More than a few Companion modules. A module written for the tests runs in every check. Two real ones are
  built from their source in a check that reports and does not block: the TP-Link Kasa module drives a pretend
  plug, and the Android TV module, whose library asks a great deal of the computer it is on, is shown to start
  and report for itself on Linux and on a Mac, and is paired with a pretend television that speaks a
  television's own messages: a code read off its screen and typed in, a key sent, the hub stopped and started,
  and still paired. No module has driven real equipment through the hub in a check, and nobody has yet paired
  the Android TV module with a real television through the hub.
- More than a handful of phones at once.
- A rule reading a real board's meter. Canvas has drawn the meters of one real board, a Behringer X32, and the
  rest is against the simulated board.
