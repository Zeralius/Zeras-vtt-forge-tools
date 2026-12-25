const MODULE_ID = 'dice-ledger';

// Everything recorded lives in one world setting: the sessions, each with its counts, and which
// one is running. Counts, not single rolls: a session is about 4 KB, a hundred of them some 400 KB.
// Foundry sends a changed world setting to everybody, so the counts of the running session have a
// small setting of their own, `live`, and the big one is only written when a session starts, ends
// or is deleted. `live` holds that session's whole counts, not a difference, so putting it into the
// ledger twice changes nothing.
//
// {
//   version: 1,
//   active: 'session id' | null,
//   names: { userId: 'name when last seen' },   // so a deleted user still has a name
//   sessions: [{ id, name, started, ended, public: Tally, private: Tally, blind: Tally }]
// }
//
// public: rolled in the open. private: whispered or self, seen by the roller and the GM.
// blind: blind rolls, whose result even the roller doesn't see, so only the GM's.
// Tally: { userId: { faces: { rolled: { face: count }, dropped: { face: count } } } }
// `rolled` holds every die that was thrown, `dropped` the ones the roll set aside again (the
// lower d20 of advantage, a rerolled 1), so the window can count them or leave them out.
const LEDGER_VERSION = 1;
const EMPTY_LEDGER = { version: LEDGER_VERSION, active: null, names: {}, sessions: [] };

// Bigger dice are left out: a chart of `1d1000000` says nothing, and drawing one would freeze the
// window for good, since the roll stays in the ledger.
const MAX_FACES = 1000;

// A session still running after this long was most likely forgotten.
const STALE_AFTER_MS = 12 * 60 * 60 * 1000;

// How long the recording GM collects rolls before writing them, so a fireball's eight dice and
// the next attack go to the server as one save instead of a save per message.
const FLUSH_DELAY_MS = 1500;


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/**
 * The plain dice in a message's rolls: every d-something with a whole number of faces, each
 * result as its face and whether the roll set it aside. Fate dice, coins and anything that isn't
 * a numbered die are left out, and so are bonuses, since they are not dice at all.
 * @returns {{faces: number, results: {face: number, dropped: boolean}[]}[]}
 */
export function diceOf(rolls) {
    const dice = [];
    for (const roll of rolls ?? []) {
        for (const die of roll?.dice ?? []) {
            const denomination = die.constructor?.DENOMINATION ?? die.denomination;
            const faces = Number(die.faces);
            if (denomination !== 'd' || !Number.isInteger(faces) || faces < 2 || faces > MAX_FACES) continue;
            const results = (die.results ?? [])
                .filter(r => Number.isInteger(r?.result) && r.result >= 1 && r.result <= faces)
                .map(r => ({ face: r.result, dropped: r.active === false }));
            if (results.length) dice.push({ faces, results });
        }
    }
    return dice;
}

/** Adds one message's dice to a tally, under the user who rolled them. Returns the tally. */
export function addDice(tally, userId, dice) {
    for (const { faces, results } of dice) {
        const entry = ((tally[userId] ??= {})[faces] ??= { rolled: {}, dropped: {} });
        for (const { face, dropped } of results) {
            entry.rolled[face] = (entry.rolled[face] ?? 0) + 1;
            if (dropped) entry.dropped[face] = (entry.dropped[face] ?? 0) + 1;
        }
    }
    return tally;
}

/** Sums tallies into a new one, e.g. every session of the campaign, or public and private. */
export function mergeTallies(...tallies) {
    const out = {};
    for (const tally of tallies) {
        for (const [userId, sizes] of Object.entries(tally ?? {})) {
            for (const [faces, entry] of Object.entries(sizes)) {
                const target = ((out[userId] ??= {})[faces] ??= { rolled: {}, dropped: {} });
                for (const kind of ['rolled', 'dropped']) {
                    for (const [face, n] of Object.entries(entry[kind] ?? {})) {
                        target[kind][face] = (target[kind][face] ?? 0) + n;
                    }
                }
            }
        }
    }
    return out;
}

/**
 * One die size for one or more users, ready to show: how often each face came up, how many
 * dice, the lowest and highest face (nat 1 and nat 20 on a d20) and the average against the
 * average a fair die would give.
 * @param {number} faces
 * @param {{rolled: object, dropped: object}[]} entries  one per user to count together
 */
export function summarize(faces, entries, { includeDropped = true } = {}) {
    const counts = Array.from({ length: faces }, () => 0);
    for (const entry of entries) {
        for (let face = 1; face <= faces; face++) {
            const rolled = entry?.rolled?.[face] ?? 0;
            const dropped = includeDropped ? 0 : (entry?.dropped?.[face] ?? 0);
            counts[face - 1] += Math.max(0, rolled - dropped);
        }
    }
    const total = counts.reduce((a, b) => a + b, 0);
    const sum = counts.reduce((acc, n, i) => acc + n * (i + 1), 0);
    return {
        faces,
        counts,
        total,
        lowest: counts[0],
        highest: counts[faces - 1],
        average: total ? sum / total : null,
        expected: (faces + 1) / 2,
        // Dice picked out of several (the higher one of advantage) aren't meant to come out even.
        fair: includeDropped || !entries.some(entry => Object.keys(entry?.dropped ?? {}).length)
    };
}

/**
 * Who may see a message's dice: 'public' for everyone, 'private' for the roller and the GM
 * (whispered and self rolls), 'blind' for the GM alone (blind rolls the roller never saw).
 */
export function visibilityOf({ whisper, blind } = {}) {
    if (blind) return 'blind';
    const whispered = Array.isArray(whisper) ? whisper.length > 0 : (whisper?.size ?? 0) > 0;
    return whispered ? 'private' : 'public';
}

/** The parts of one session a user may see: the GM everything, a player the open rolls and their own. */
export function visibleTallies(session, userId, isGM) {
    if (isGM) return [session.public, session.private, session.blind];
    const own = session.private?.[userId];
    return own ? [session.public, { [userId]: own }] : [session.public];
}

/** A ledger as this version expects it, whatever was stored (nothing, an older shape). */
export function normalizeLedger(raw) {
    const ledger = foundryClone(raw && typeof raw === 'object' ? raw : EMPTY_LEDGER);
    ledger.version = LEDGER_VERSION;
    ledger.names ??= {};
    ledger.sessions = Array.isArray(ledger.sessions) ? ledger.sessions : [];
    for (const session of ledger.sessions) {
        session.public ??= {};
        session.private ??= {};
        session.blind ??= {};
    }
    if (!ledger.sessions.some(s => s.id === ledger.active)) ledger.active = null;
    return ledger;
}

/** The ledger with the running session's counts from their own setting put in. */
export function withLive(ledger, live) {
    const session = live?.id ? ledger.sessions.find(s => s.id === live.id) : null;
    if (!session) return ledger;
    for (const part of ['public', 'private', 'blind']) session[part] = foundryClone(live[part] ?? {});
    Object.assign(ledger.names, live.names);
    return ledger;
}

/** Whether a session has run so long that it was most likely forgotten. */
export function isStale(session, now = Date.now()) {
    const started = Date.parse(session?.started);
    return Number.isFinite(started) && now - started > STALE_AFTER_MS;
}

/** The die sizes present in a tally, d20 first since that's the one people ask about. */
export function dieSizes(tally) {
    const sizes = new Set();
    for (const perUser of Object.values(tally ?? {})) Object.keys(perUser).forEach(f => sizes.add(Number(f)));
    // Ledgers from before the limit may hold a giant one.
    return [...sizes].filter(f => f <= MAX_FACES).sort((a, b) => (b === 20) - (a === 20) || a - b);
}

/** What is saved to a file: every session that has ended, or all of them, with the names in them. */
export function exportLedger(ledger, at = new Date().toISOString()) {
    return { type: 'dice-ledger', version: LEDGER_VERSION, exported: at, names: ledger.names,
        // One still running goes along as it stands, and is replaced when a later file has all of it.
        sessions: ledger.sessions.map(s => ({ ...s, ended: s.ended ?? at, ...(s.ended ? {} : { unfinished: true }) })) };
}

/** Only whole counts of real faces; a file may have been edited by hand. */
function cleanTally(tally, users) {
    const out = {};
    for (const [user, sizes] of Object.entries(tally ?? {})) {
        const clean = {};
        for (const [faces, entry] of Object.entries(sizes ?? {})) {
            if (!(Number(faces) >= 2 && Number(faces) <= MAX_FACES)) continue;
            const part = kind => Object.fromEntries(Object.entries(entry?.[kind] ?? {})
                .filter(([face, n]) => Number(face) >= 1 && Number(face) <= Number(faces) && Number.isInteger(n) && n > 0));
            clean[faces] = { rolled: part('rolled'), dropped: part('dropped') };
        }
        // Two old users can be one player now.
        const id = users[user] ?? user;
        out[id] = mergeTallies({ x: out[id] ?? {} }, { x: clean }).x ?? {};
    }
    return out;
}

/**
 * Puts a file's sessions into a ledger. `users` says which old user id is which now. Sessions that
 * are here already stay as they are, so the same file twice adds nothing. Returns how many came in.
 */
export function importLedger(ledger, file, users = {}) {
    let added = 0;
    for (const session of file.sessions) {
        const known = ledger.sessions.findIndex(s => s.id === session.id);
        if (known >= 0 && !(ledger.sessions[known].unfinished && !session.unfinished)) continue;
        const clean = {
            id: String(session.id), name: String(session.name ?? ''), started: session.started ?? null, ended: session.ended ?? file.exported ?? session.started ?? null,
            ...(session.unfinished ? { unfinished: true } : {}),
            public: cleanTally(session.public, users), private: cleanTally(session.private, users), blind: cleanTally(session.blind, users)
        };
        if (known >= 0) ledger.sessions[known] = clean; else ledger.sessions.push(clean);
        added++;
    }
    for (const [id, name] of Object.entries(file.names ?? {})) ledger.names[users[id] ?? id] ??= String(name);
    ledger.sessions.sort((a, b) => String(a.started).localeCompare(String(b.started)));
    return added;
}

/** What a file holds, or null if it isn't one of ours. */
export function readLedgerFile(text) {
    try {
        const file = JSON.parse(text);
        return file?.type === 'dice-ledger' && Array.isArray(file.sessions) && file.sessions.every(s => s?.id) ? file : null;
    } catch { return null; }
}

/** The counts as a table for a spreadsheet, one line per face. `head` names the columns. */
export function ledgerTable(ledger, head, separator = ',') {
    const cell = value => {
        let text = String(value ?? '');
        // A name like "=1+1" would be a formula in there.
        if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
        return /["\n\r]/.test(text) || text.includes(separator) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    // The day it was at the table, not in Greenwich.
    const day = at => { const d = new Date(at ?? NaN); return isNaN(d) ? '' : [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
    const rows = [head];
    for (const session of ledger.sessions) for (const part of ['public', 'private', 'blind']) {
        for (const [user, sizes] of Object.entries(session[part])) for (const [faces, { rolled, dropped }] of Object.entries(sizes)) {
            for (const [face, count] of Object.entries(rolled)) {
                rows.push([session.name, day(session.started), ledger.names[user] ?? user, part, Number(faces), Number(face), count, dropped?.[face] ?? 0]);
            }
        }
    }
    return rows.map(row => row.map(cell).join(separator)).join('\r\n');
}

function foundryClone(value) {
    return globalThis.foundry?.utils?.deepClone ? foundry.utils.deepClone(value) : structuredClone(value);
}


// ── Settings ───────────────────────────────────────────────────────────────────────────────────

Hooks.once('init', () => {
    game.settings.register(MODULE_ID, 'ledger', {
        scope: 'world', config: false, type: Object, default: EMPTY_LEDGER,
        onChange: () => LedgerWindow.refresh()
    });
    game.settings.register(MODULE_ID, 'live', {
        scope: 'world', config: false, type: Object, default: {},
        onChange: () => LedgerWindow.refresh()
    });
    game.keybindings.register(MODULE_ID, 'open', {
        name: 'DICELEDGER.Open',
        hint: 'DICELEDGER.KeyHint',
        editable: [],
        onDown: () => { LedgerWindow.open(); return true; }
    });
    game.settings.register(MODULE_ID, 'whoCanView', {
        name: 'DICELEDGER.WhoCanView',
        hint: 'DICELEDGER.WhoCanViewHint',
        scope: 'world', config: true, type: String, default: 'everyone',
        choices: { everyone: 'DICELEDGER.WhoCanViewEveryone', gm: 'DICELEDGER.WhoCanViewGM' },
        onChange: () => { ui.controls?.render({ reset: true }); LedgerWindow.refresh(); }
    });
    game.settings.register(MODULE_ID, 'remind', {
        name: 'DICELEDGER.Remind',
        hint: 'DICELEDGER.RemindHint',
        scope: 'user', config: true, type: Boolean, default: true
    });
    game.settings.registerMenu(MODULE_ID, 'open', {
        name: 'DICELEDGER.Title',
        label: 'DICELEDGER.Open',
        hint: 'DICELEDGER.OpenHint',
        icon: 'fas fa-dice-d20',
        type: LedgerMenu,
        restricted: false
    });
});

function readLedger() {
    return withLive(normalizeLedger(game.settings.get(MODULE_ID, 'ledger')), game.settings.get(MODULE_ID, 'live'));
}

function canView() {
    return game.user.isGM || game.settings.get(MODULE_ID, 'whoCanView') === 'everyone';
}

/** Only one client records, so a roll is counted once: the GM Foundry treats as the active one. */
function isRecorder() {
    const active = game.users.activeGM;
    return active ? active.isSelf : false;
}


// ── Recording ──────────────────────────────────────────────────────────────────────────────────

// Rolls waiting to be written, each tagged with the session that was running when it was rolled,
// so ending a session a second later still files them under the right one.
let queue = [];
let flushTimer = null;

Hooks.on('createChatMessage', (message) => {
    try {
        if (!isRecorder() || !message.rolls?.length) return;
        const active = game.settings.get(MODULE_ID, 'ledger')?.active;
        if (!active) return;
        const dice = diceOf(message.rolls);
        if (!dice.length) return;
        const author = message.author ?? game.users.get(message._source?.author ?? message._source?.user);
        if (!author) return;
        queue.push({
            session: active,
            userId: author.id,
            name: author.name,
            visibility: visibilityOf(message),
            dice
        });
        flushTimer ??= setTimeout(flush, FLUSH_DELAY_MS);
    } catch (err) {
        console.error(`${MODULE_ID} | Couldn't record a roll:`, err);
    }
});

// Every change to the ledger goes through this one chain, read, change, write, one after the
// other. A world setting only changes locally once the server has saved it, so two changes built
// side by side would both start from the old ledger and the later one would erase the earlier:
// a session ended while a fireball's dice were still being saved would lose the fireball.
let writing = Promise.resolve();

/**
 * Changes the ledger and saves it, after every change before it has been saved.
 * `change` gets the current ledger to edit; returning false skips the save, 'live' saves only the
 * running session's counts.
 */
function mutate(change) {
    const run = writing.then(async () => {
        const ledger = readLedger();
        const result = await change(ledger);
        if (result === false) return false;
        if (result === 'live') await game.settings.set(MODULE_ID, 'live', liveOf(ledger));
        else await game.settings.set(MODULE_ID, 'ledger', ledger);
        return result ?? true;
    });
    writing = run.catch(err => console.error(`${MODULE_ID} | Couldn't save the ledger:`, err));
    return run;
}

/** What the `live` setting holds: the running session's counts and the names in them. */
function liveOf(ledger) {
    const { id, public: open, private: whispered, blind } = ledger.sessions.find(s => s.id === ledger.active);
    const users = new Set([open, whispered, blind].flatMap(tally => Object.keys(tally)));
    const names = Object.fromEntries([...users].filter(u => ledger.names[u]).map(u => [u, ledger.names[u]]));
    return { id, public: open, private: whispered, blind, names };
}

/** Writes the rolls waiting in the queue. */
function flush() {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (!queue.length) return writing;
    const pending = queue;
    queue = [];
    return mutate(ledger => {
        for (const item of pending) {
            const session = ledger.sessions.find(s => s.id === item.session);
            if (!session) continue;
            addDice(session[item.visibility] ??= {}, item.userId, item.dice);
            ledger.names[item.userId] = item.name;
        }
        // Rolls of a session that isn't running any more belong in the ledger itself.
        return pending.every(item => item.session === ledger.active) ? 'live' : undefined;
    }).catch(() => {});
}

// The GM leaving with rolls still waiting: try to write them. A reload can still cut this off,
// so the last second or so of rolls may be lost; the README says so.
globalThis.window?.addEventListener('beforeunload', () => { if (queue.length) flush(); });


// ── Sessions ───────────────────────────────────────────────────────────────────────────────────

// Only the recording GM changes sessions. Another GM writing the ledger from their own copy could
// bring an ended session back or erase rolls the recording GM is still saving.
function canManage() {
    return game.user.isGM && isRecorder();
}

let starting = false;
async function startSession() {
    if (!canManage()) return ui.notifications.warn(game.i18n.localize('DICELEDGER.NotRecorder'));
    // A double click would otherwise leave an empty session behind.
    if (starting) return;
    starting = true;
    flush();
    let started;
    try {
        await mutate(ledger => {
            const now = new Date().toISOString();
            const running = ledger.sessions.find(s => s.id === ledger.active);
            if (running) running.ended = now;
            const number = ledger.sessions.length + 1;
            const date = new Date().toLocaleDateString(game.i18n.lang);
            started = {
                id: foundry.utils.randomID(),
                name: game.i18n.format('DICELEDGER.SessionName', { number, date }),
                started: now, ended: null, public: {}, private: {}, blind: {}
            };
            ledger.sessions.push(started);
            ledger.active = started.id;
        });
    } finally {
        starting = false;
    }
    ui.notifications.info(game.i18n.format('DICELEDGER.Started', { name: started.name }));
}

async function endSession() {
    if (!canManage()) return ui.notifications.warn(game.i18n.localize('DICELEDGER.NotRecorder'));
    flush();
    let ended = null;
    await mutate(ledger => {
        const running = ledger.sessions.find(s => s.id === ledger.active);
        if (!running) return false;
        running.ended = new Date().toISOString();
        ledger.active = null;
        ended = running.name;
    });
    if (ended) ui.notifications.info(game.i18n.format('DICELEDGER.Ended', { name: ended }));
}

async function deleteSession(id) {
    if (!canManage()) {
        ui.notifications.warn(game.i18n.localize('DICELEDGER.NotRecorder'));
        return false;
    }
    const session = readLedger().sessions.find(s => s.id === id);
    if (!session) return false;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize('DICELEDGER.DeleteTitle') },
        content: `<p>${game.i18n.format('DICELEDGER.DeleteConfirm', { name: foundry.utils.escapeHTML(session.name) })}</p>`
    });
    if (!confirmed) return false;
    flush();
    return mutate(ledger => {
        if (!ledger.sessions.some(s => s.id === id)) return false;
        ledger.sessions = ledger.sessions.filter(s => s.id !== id);
        if (ledger.active === id) ledger.active = null;
    });
}

// ── To a file and back ───────────────────────────────────────────────────────────────────────────

const fileName = ending => `${MODULE_ID}-${game.world.id}-${new Date().toISOString().slice(0, 10)}.${ending}`;

/** Asks which file to make. Both hold private and blind rolls too, so this is for the GM only. */
async function exportFile() {
    if (!game.user.isGM) return;
    const t = key => game.i18n.localize(key);
    const kind = await foundry.applications.api.DialogV2.wait({
        window: { title: t('DICELEDGER.Export') },
        content: `<p>${t('DICELEDGER.ExportAsk')}</p><p class="hint">${t('DICELEDGER.ExportPrivate')}</p>`,
        buttons: [
            { action: 'json', label: t('DICELEDGER.ExportKeep'), icon: 'fas fa-file-export', default: true },
            { action: 'csv', label: t('DICELEDGER.ExportTable'), icon: 'fas fa-table' }
        ],
        rejectClose: false
    });
    if (!['json', 'csv'].includes(kind)) return;
    await flush();
    const ledger = readLedger();
    for (const user of game.users) if (ledger.names[user.id]) ledger.names[user.id] = user.name;
    if (kind === 'json') return foundry.utils.saveDataToFile(JSON.stringify(exportLedger(ledger)), 'application/json', fileName('json'));
    // Where the comma is the decimal sign, spreadsheets expect semicolons.
    const separator = (1.5).toLocaleString(game.i18n.lang).includes(',') ? ';' : ',';
    const head = ['Session', 'Date', 'Player', 'Visibility', 'Die', 'Face', 'Rolled', 'Dropped'].map(key => t(`DICELEDGER.Column.${key}`));
    // The mark at the front tells Excel that it's Unicode.
    foundry.utils.saveDataToFile(`\uFEFF${ledgerTable(ledger, head, separator)}`, 'text/csv', fileName('csv'));
}

/** Reads a file and asks once who is who, since the counts belong to user ids of another world. */
async function importFile() {
    if (!canManage()) return ui.notifications.warn(game.i18n.localize('DICELEDGER.NotRecorder'));
    const t = key => game.i18n.localize(key);
    const esc = foundry.utils.escapeHTML;
    const picked = await new Promise(resolve => {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json' });
        input.addEventListener('change', () => resolve(input.files[0]));
        input.addEventListener('cancel', () => resolve(null));
        input.click();
    });
    if (!picked) return;
    const file = readLedgerFile(await foundry.utils.readTextFromFile(picked));
    if (!file) return ui.notifications.error(t('DICELEDGER.ImportBad'));
    const old = [...new Set(file.sessions.flatMap(s => ['public', 'private', 'blind'].flatMap(part => Object.keys(s[part] ?? {}))))];
    const rows = old.map(id => {
        const name = String(file.names?.[id] ?? t('DICELEDGER.UnknownPlayer'));
        const now = game.users.get(id) ?? game.users.find(user => user.name === name);
        return `<div class="form-group"><label>${esc(name)}</label><select name="${esc(id)}">
            <option value="">${esc(game.i18n.format('DICELEDGER.ImportKeep', { name }))}</option>
            ${game.users.map(user => `<option value="${user.id}"${user === now ? ' selected' : ''}>${esc(user.name)}</option>`).join('')}</select></div>`;
    });
    const users = await foundry.applications.api.DialogV2.prompt({
        window: { title: t('DICELEDGER.Import') },
        content: `<p>${esc(game.i18n.format('DICELEDGER.ImportWho', { count: file.sessions.length }))}</p>${rows.join('')}`,
        ok: { label: t('DICELEDGER.Import'), callback: (event, button) => Object.fromEntries([...button.form.querySelectorAll('select')].filter(s => s.value).map(s => [s.name, s.value])) },
        rejectClose: false
    });
    if (!users || typeof users !== 'object') return;
    let added = 0;
    await mutate(ledger => { added = importLedger(ledger, file, users); return added ? undefined : false; });
    ui.notifications.info(game.i18n.format('DICELEDGER.Imported', { count: added, known: file.sessions.length - added }));
}

// A GM arriving without a session running gets a nudge, since nothing is counted until one is.
Hooks.once('ready', () => {
    if (!game.user.isGM || !game.settings.get(MODULE_ID, 'remind')) return;
    const ledger = readLedger();
    const running = ledger.sessions.find(s => s.id === ledger.active);
    if (running) {
        if (canManage() && isStale(running)) askAboutStale(running).catch(err => console.error(`${MODULE_ID} |`, err));
        return;
    }
    ui.notifications.info(game.i18n.localize('DICELEDGER.Reminder'));
});


/** Last week's session was never ended: tonight's rolls would go into it without a word. */
async function askAboutStale(session) {
    const answer = await foundry.applications.api.DialogV2.wait({
        window: { title: game.i18n.localize('DICELEDGER.StaleTitle') },
        content: `<p>${game.i18n.format('DICELEDGER.Stale', { name: foundry.utils.escapeHTML(session.name) })}</p>`,
        buttons: [
            { action: 'new', label: game.i18n.localize('DICELEDGER.StaleNew'), icon: 'fas fa-play', default: true },
            { action: 'keep', label: game.i18n.localize('DICELEDGER.StaleKeep') }
        ],
        rejectClose: false
    });
    if (answer === 'new') await startSession();
}


// ── Opening it ─────────────────────────────────────────────────────────────────────────────────

// A button among the token tools on the left. Since v13, controls and tools are records keyed by
// name, and a tool with `button: true` runs onChange instead of staying selected.
Hooks.on('getSceneControlButtons', (controls) => {
    const tokens = controls?.tokens ?? controls?.token;
    if (!tokens?.tools || Array.isArray(tokens.tools)) return;
    tokens.tools[MODULE_ID] = {
        name: MODULE_ID,
        title: 'DICELEDGER.Title',
        icon: 'fas fa-dice-d20',
        order: Object.keys(tokens.tools).length,
        button: true,
        visible: canView(),
        onChange: () => LedgerWindow.open()
    };
});

/** The settings menu shape Foundry wants: something with render(). It opens the ledger. */
class LedgerMenu extends foundry.applications.api.ApplicationV2 {
    async render() {
        LedgerWindow.open();
        return this;
    }
}

Hooks.once('ready', () => {
    const module = game.modules.get(MODULE_ID);
    if (module) module.api = { open: () => LedgerWindow.open(), startSession, endSession };
});


// ── The window ─────────────────────────────────────────────────────────────────────────────────

class LedgerWindow extends foundry.applications.api.ApplicationV2 {
    static #instance = null;

    static DEFAULT_OPTIONS = {
        id: `${MODULE_ID}-window`,
        classes: [MODULE_ID],
        window: { title: 'DICELEDGER.Title', icon: 'fas fa-dice-d20', resizable: true },
        position: { width: 560, height: 680 },
        actions: {
            start: () => startSession(),
            end: () => endSession(),
            delete: function () { return this.deleteSelected(); },
            export: () => exportFile(),
            import: () => importFile()
        }
    };

    static open() {
        if (!canView()) return ui.notifications.warn(game.i18n.localize('DICELEDGER.NotAllowed'));
        this.#instance ??= new LedgerWindow();
        this.#instance.render({ force: true });
    }

    static refresh() {
        if (!this.#instance?.rendered) return;
        // Switched to GM only while a player had it open: close it rather than keep it updating.
        if (!canView()) this.#instance.close();
        else this.#instance.render();
    }

    // What the viewer picked, kept while the window is open.
    view = { session: 'all', user: 'all', includeDropped: true };

    async deleteSelected() {
        if (this.view.session === 'all') return;
        if (await deleteSession(this.view.session)) this.view.session = 'all';
        this.render();
    }

    async _prepareContext() {
        const ledger = readLedger();
        // A session deleted elsewhere, or by this GM: back to the whole campaign.
        if (!ledger.sessions.some(s => s.id === this.view.session)) this.view.session = 'all';
        const sessions = this.view.session === 'all'
            ? ledger.sessions
            : ledger.sessions.filter(s => s.id === this.view.session);

        // The GM sees every roll; a player the open ones and their own whispered and self rolls.
        const parts = sessions.flatMap(s => visibleTallies(s, game.user.id, game.user.isGM));
        const tally = mergeTallies(...parts);
        const userIds = Object.keys(tally).sort((a, b) => nameOf(ledger, a).localeCompare(nameOf(ledger, b)));
        if (this.view.user !== 'all' && !userIds.includes(this.view.user)) this.view.user = 'all';
        const shownUsers = this.view.user === 'all' ? userIds : [this.view.user];
        const options = { includeDropped: this.view.includeDropped };

        return {
            ledger, tally, userIds, options,
            running: ledger.sessions.find(s => s.id === ledger.active) ?? null,
            sizes: dieSizes(Object.fromEntries(shownUsers.map(id => [id, tally[id]]))).map(faces =>
                summarize(faces, shownUsers.map(id => tally[id]?.[faces]), options)),
            players: userIds.map(id => ({ id, name: nameOf(ledger, id), d20: summarize(20, [tally[id]?.[20]], options) }))
                .filter(p => p.d20.total > 0)
        };
    }

    async _renderHTML(context) {
        const t = key => game.i18n.localize(key);
        const esc = foundry.utils.escapeHTML;
        const { ledger, running } = context;
        const div = document.createElement('div');
        div.className = `${MODULE_ID}-body`;

        const sessionOptions = [`<option value="all">${t('DICELEDGER.AllSessions')}</option>`,
            ...[...ledger.sessions].reverse().map(s =>
                `<option value="${s.id}" ${s.id === this.view.session ? 'selected' : ''}>${esc(s.name)}${s.id === ledger.active ? ` · ${t('DICELEDGER.Running')}` : ''}</option>`)];
        const userOptions = [`<option value="all">${t('DICELEDGER.Everyone')}</option>`,
            ...context.userIds.map(id =>
                `<option value="${id}" ${id === this.view.user ? 'selected' : ''}>${esc(nameOf(ledger, id))}</option>`)];

        const status = running
            ? `<p class="status recording"><i class="fas fa-circle"></i> ${game.i18n.format('DICELEDGER.Recording', { name: esc(running.name) })}</p>`
            : `<p class="status idle"><i class="far fa-circle"></i> ${t('DICELEDGER.NotRecording')}</p>`;
        const gmButtons = !game.user.isGM ? '' : !canManage()
            ? `<p class="hint">${t('DICELEDGER.NotRecorder')}</p>`
            : `
            <div class="buttons">
                ${running
                    ? `<button type="button" data-action="end"><i class="fas fa-stop"></i> ${t('DICELEDGER.End')}</button>
                       <button type="button" data-action="start"><i class="fas fa-play"></i> ${t('DICELEDGER.StartNew')}</button>`
                    : `<button type="button" data-action="start"><i class="fas fa-play"></i> ${t('DICELEDGER.Start')}</button>`}
                ${this.view.session === 'all' ? '' : `<button type="button" data-action="delete"><i class="fas fa-trash"></i> ${t('DICELEDGER.Delete')}</button>`}
                ${ledger.sessions.length ? `<button type="button" data-action="export"><i class="fas fa-file-export"></i> ${t('DICELEDGER.Export')}</button>` : ''}
                <button type="button" data-action="import"><i class="fas fa-file-import"></i> ${t('DICELEDGER.Import')}</button>
            </div>`;

        div.innerHTML = `
            <header>
                ${status}
                ${gmButtons}
                <p class="hint">${t('DICELEDGER.OnlyChat')}</p>
                <div class="filters">
                    <label>${t('DICELEDGER.Session')} <select name="session">${sessionOptions.join('')}</select></label>
                    <label>${t('DICELEDGER.Player')} <select name="user">${userOptions.join('')}</select></label>
                    <label class="checkbox" data-tooltip="${esc(t('DICELEDGER.IncludeDroppedHint'))}">
                        <input type="checkbox" name="includeDropped" ${this.view.includeDropped ? 'checked' : ''}>
                        ${t('DICELEDGER.IncludeDropped')}
                    </label>
                </div>
            </header>
            ${context.sizes.length ? '' : `<p class="empty">${t(ledger.sessions.length ? 'DICELEDGER.NothingYet' : 'DICELEDGER.NoSessions')}</p>`}
            ${this.view.user === 'all' && context.players.length ? playersTable(context.players) : ''}
            ${context.sizes.map(dieSection).join('')}`;
        return div;
    }

    _replaceHTML(result, content) {
        // Every saved batch of rolls redraws this: keep the keyboard and the scroll where they were.
        const held = content.contains(document.activeElement) ? document.activeElement : null;
        const top = content.scrollTop;
        content.replaceChildren(result);
        content.scrollTop = top;
        // Outside a form, Foundry takes Tab and letter keys from a focused button for the canvas.
        for (const button of content.querySelectorAll('button')) button.dataset.keyboardFocus = 'true';
        if (!held) return;
        const same = held.name ? `[name="${held.name}"]` : `[data-action="${held.dataset.action}"]`;
        (content.querySelector(same) ?? content.querySelector('button, select'))?.focus();
    }

    _onRender() {
        for (const select of this.element.querySelectorAll('select[name], input[name="includeDropped"]')) {
            select.addEventListener('change', (event) => {
                const { name, value, checked, type } = event.currentTarget;
                this.view[name] = type === 'checkbox' ? checked : value;
                this.render();
            });
        }
    }

    _onClose(options) {
        super._onClose?.(options);
        LedgerWindow.#instance = null;
    }
}

function nameOf(ledger, userId) {
    return game.users.get(userId)?.name ?? ledger.names[userId] ?? game.i18n.localize('DICELEDGER.UnknownPlayer');
}

function formatAverage(value) {
    return value === null ? '–' : value.toLocaleString(game.i18n.lang, { maximumFractionDigits: 2 });
}

/** The table people actually came for: d20s, nat 1s and nat 20s per player. */
function playersTable(players) {
    const t = key => game.i18n.localize(key);
    const rows = players.map(({ name, d20 }) => `
        <tr>
            <td>${foundry.utils.escapeHTML(name)}</td>
            <td>${d20.total}</td>
            <td class="nat1">${d20.lowest}</td>
            <td class="nat20">${d20.highest}</td>
            <td>${formatAverage(d20.average)}</td>
        </tr>`).join('');
    return `
        <section class="players">
            <h3>${t('DICELEDGER.D20ByPlayer')}</h3>
            <table>
                <thead><tr>
                    <th>${t('DICELEDGER.Player')}</th><th>${t('DICELEDGER.D20s')}</th>
                    <th>${t('DICELEDGER.Nat1')}</th><th>${t('DICELEDGER.Nat20')}</th><th>${t('DICELEDGER.Average')}</th>
                </tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </section>`;
}

/** One die size: the numbers, then a bar per face with a line where a fair die would sit. */
function dieSection(summary) {
    const { faces, counts, total, lowest, highest, average, expected, fair: isFair } = summary;
    const peak = counts.reduce((a, b) => Math.max(a, b), 1);
    const fair = total / faces;
    // On a d100 only every tenth face gets its number, or they run into each other.
    const labelled = i => faces <= 20 || i === 0 || (i + 1) % 10 === 0;
    const bars = counts.map((n, i) => `
        <div class="bar ${i === 0 ? 'low' : ''} ${i === faces - 1 ? 'high' : ''}" data-tooltip="${i + 1}: ${n}">
            <span class="fill" style="height:${(n / peak) * 100}%"></span>
            ${labelled(i) ? `<span class="face">${i + 1}</span>` : ''}
        </div>`).join('');
    // The bars stand on the face labels' strip, so the line is measured from there too.
    const fairLine = total && isFair
        ? `<span class="fair" style="bottom:calc(1.1rem + (100% - 1.1rem) * ${fair / peak})" data-tooltip="${foundry.utils.escapeHTML(game.i18n.localize('DICELEDGER.FairLine'))}"></span>`
        : '';
    return `
        <section class="die" data-faces="${faces}">
            <h3>${game.i18n.format('DICELEDGER.Die', { faces })}</h3>
            <p class="numbers">
                ${game.i18n.format('DICELEDGER.Rolled', { total })} ·
                ${game.i18n.format('DICELEDGER.LowHigh', { low: lowest, high: highest, max: faces })} ·
                ${isFair
        ? game.i18n.format('DICELEDGER.AverageOf', { average: formatAverage(average), expected: formatAverage(expected) })
        : game.i18n.format('DICELEDGER.AverageKept', { average: formatAverage(average) })}
            </p>
            ${faces <= 100 ? `<div class="chart ${faces > 20 ? 'dense' : ''}">${fairLine}${bars}</div>` : ''}
        </section>`;
}
