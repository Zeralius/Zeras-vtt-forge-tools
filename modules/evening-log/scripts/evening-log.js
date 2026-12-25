const MODULE_ID = 'evening-log';

// While an evening runs, the GM's window notes down what the players were shown: scenes, pictures,
// journals, fights, and what they paid with Purse. Ending it writes two journal pages: one for
// everyone to turn into a diary, and one only the GM sees, with where things stand.
//
// Two world settings hold what isn't in the journal yet:
//   evening  { started, entries: [{ at, type, ... }] }, or {} when none runs
//   next     { at, text, scene, page } from the last evening, shown to the GM once when they are back

/** An evening nobody added to for this long was most likely never ended. */
const STALE_AFTER_MS = 8 * 60 * 60 * 1000;
/** Reloading right after the end isn't coming back for the next evening. */
const BACK_AFTER_MS = 60 * 60 * 1000;


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** Names counted, in the order they first came up: [['Goblin', 3], ['Ogre', 1]]. */
export function countNames(names) {
    const counts = new Map();
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts];
}

/** The foes of a fight seen at two moments: whoever was removed or joined meanwhile still counts. */
export function mergeFoes(before, after) {
    const foes = new Map(before);
    for (const [name, count] of after) foes.set(name, Math.max(count, foes.get(name) ?? 0));
    return [...foes];
}

/** Adds an entry, unless it only says again what the one before said. A fight replaces what was known of it. */
export function addEntry(entries, entry) {
    if (entry.type === 'fight') {
        const known = entries.find(e => e.type === 'fight' && e.id === entry.id);
        if (known) {
            Object.assign(known, entry, { at: known.at, foes: mergeFoes(known.foes, entry.foes) });
            return entries;
        }
    }
    // The same payment, noted by a GM's second window.
    if (entry.type === 'paid' && entry.id && entries.some(e => e.type === 'paid' && e.id === entry.id)) return entries;
    const same = e => e && e.type === entry.type && e.uuid === entry.uuid && e.src === entry.src && e.text === entry.text;
    const last = entries.at(-1);
    if (entry.type !== 'fight' && entry.type !== 'paid' && same(last)) {
        // Shown again, perhaps to somebody else.
        last.to = [...new Set([...(last.to ?? []), ...(entry.to ?? [])])];
        last.everyone = Boolean(last.everyone || entry.everyone);
        return entries;
    }
    entries.push(entry);
    return entries;
}

/** What may go on the page everyone reads: a letter shown to one player only stays between them and the GM. */
export function forEveryone(entries) {
    return entries.filter(entry => !['picture', 'journal'].includes(entry.type) || entry.everyone);
}

/** Whether an evening was left running on another day. */
export function isForgotten(evening, now = Date.now()) {
    if (!evening?.started) return false;
    return now - Math.max(evening.started, ...evening.entries.map(e => e.at)) > STALE_AFTER_MS;
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const esc = text => foundry.utils.escapeHTML(String(text ?? ''));
const read = key => foundry.utils.deepClone(game.settings.get(MODULE_ID, key) ?? {});
const evening = () => read('evening');
const isRunning = () => Boolean(game.settings.get(MODULE_ID, 'evening')?.started);
const isWriter = () => Boolean(game.users.activeGM?.isSelf);
const DialogV2 = () => foundry.applications.api.DialogV2;

// One change after the other: a setting only changes here once the server has saved it.
let writing = Promise.resolve();
function change(edit) {
    const run = writing.then(async () => {
        const current = evening();
        const next = edit(current);
        if (next !== false) await game.settings.set(MODULE_ID, 'evening', next ?? current);
    });
    writing = run.catch(err => console.error(`${MODULE_ID} |`, err));
    return run;
}

function note(entry) {
    if (!game.user.isGM || !isRunning()) return;
    change(current => {
        if (!current.started) return false;
        addEntry(current.entries, { at: Date.now(), ...entry });
    }).catch(() => {});
}

const sceneEntry = scene => ({ type: 'scene', uuid: scene.uuid, name: scene.navName || scene.name });

/** The enemies in a fight as players see them in the tracker. Hidden ones aren't told. */
function fightEntry(combat, over = false) {
    const { HOSTILE } = CONST.TOKEN_DISPOSITIONS;
    const foes = combat.combatants.filter(c => !c.hidden && !c.token?.hidden && c.token?.disposition === HOSTILE).map(c => c.name);
    return { type: 'fight', id: combat.id, foes: countNames(foes), rounds: combat.round ?? 0, over };
}

/** Players online who get to see something shown to these users, or to everyone who may. */
function audience(users, mayUser = () => true) {
    const online = game.users.filter(user => user.active && !user.isGM);
    const to = online.filter(user => (!users?.length || users.includes(user.id)) && mayUser(user));
    return { to: to.map(user => user.name), everyone: to.length > 0 && to.length === online.length };
}

function noteJournal(doc, { force = false, users = [] } = {}) {
    const who = audience(users, user => force || doc.testUserPermission(user, 'OBSERVER'));
    if (who.to.length) note({ type: 'journal', uuid: doc.uuid, name: doc.name, ...who });
}

function notePicture(src, { title = '', caption = '', uuid, showTitle, users = [] } = {}) {
    const who = audience(users);
    if (!who.to.length || !src) return;
    // Foundry leaves the title out for those who don't know what is pictured. So does the log.
    const doc = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    const told = showTitle ?? (doc?.testUserPermission ? game.users.filter(u => u.active && !u.isGM).every(u => doc.testUserPermission(u, 'LIMITED')) : !uuid);
    note({ type: 'picture', src, name: told ? title : '', caption: caption ?? '', ...who });
}

/** Foundry only tells the others that something is shown, so this listens in where it's sent. */
function listenIn() {
    const { Journal } = foundry.documents.collections;
    const { ImagePopout } = foundry.applications.apps;
    const { show, showImage } = Journal;
    const { shareImage } = ImagePopout.prototype;
    const quietly = fn => { try { fn(); } catch (err) { console.error(`${MODULE_ID} |`, err); } };
    Journal.show = async function (doc, options) {
        const shown = await show.call(this, doc, options);
        if (shown) quietly(() => noteJournal(doc, options));
        return shown;
    };
    Journal.showImage = function (src, options) {
        const result = showImage.call(this, src, options);
        quietly(() => notePicture(src, options));
        return result;
    };
    ImagePopout.prototype.shareImage = function (options = {}) {
        const result = shareImage.call(this, options);
        const own = this.options;
        quietly(() => notePicture(options.image ?? own.src, {
            title: options.title ?? own.window.title, caption: options.caption ?? own.caption, uuid: options.uuid ?? own.uuid,
            showTitle: options.showTitle ?? own.showTitle, users: options.users
        }));
        return result;
    };
}

Hooks.on('updateScene', (scene, changes) => { if (changes.active && isWriter()) note(sceneEntry(scene)); });
Hooks.on('updateCombat', (combat, changes) => { if (changes.round === 1 && isWriter()) note(fightEntry(combat)); });
Hooks.on('deleteCombat', combat => { if (combat.round && isWriter()) note(fightEntry(combat, true)); });
Hooks.on('createChatMessage', message => {
    const paid = message.flags?.purse?.text;
    if (paid && !message.whisper.length && isWriter()) note({ type: 'paid', id: message.id, text: paid });
});


// ── Start and end ────────────────────────────────────────────────────────────────────────────────

export async function startEvening() {
    if (!game.user.isGM || isRunning()) return;
    await change(current => {
        if (current.started) return false;
        const entries = [];
        const at = Date.now();
        if (game.scenes.active) entries.push({ at, ...sceneEntry(game.scenes.active) });
        for (const combat of game.combats) if (combat.started) entries.push({ at, ...fightEntry(combat) });
        return { started: at, entries };
    });
    ui.notifications.info(t('EVELOG.Started'));
}

const timeOf = at => new Date(at).toLocaleTimeString(game.i18n.lang, { hour: '2-digit', minute: '2-digit' });
const dateOf = at => new Date(at).toLocaleDateString(game.i18n.lang, { day: 'numeric', month: 'long', year: 'numeric' });
const link = ({ uuid, name }) => `@UUID[${uuid}]{${esc(String(name).replace(/[{}[\]]/g, ''))}}`;

function describe(entry) {
    if (entry.type === 'scene') return esc(t('EVELOG.Entry.scene', { name: entry.name }));
    if (entry.type === 'journal') return `${esc(t('EVELOG.Entry.journal'))} ${link(entry)}`;
    if (entry.type === 'paid') return esc(entry.text);
    if (entry.type === 'picture') {
        const text = [entry.name, entry.caption].filter(Boolean).join(' – ');
        const label = esc(text ? t('EVELOG.Entry.picture', { name: text }) : t('EVELOG.Entry.pictureUnnamed'));
        const video = foundry.helpers.media.VideoHelper.hasVideoExtension(entry.src);
        return `${label}${video ? '' : `<br><img src="${esc(entry.src)}" width="240" alt="${esc(text)}">`}`;
    }
    const foes = entry.foes.map(([name, count]) => (count > 1 ? `${count} × ${name}` : name)).join(', ') || t('EVELOG.Entry.someone');
    return esc(t(entry.over ? 'EVELOG.Entry.fight' : 'EVELOG.Entry.fightRunning', { foes, rounds: entry.rounds }));
}

const list = lines => `<ul>${lines.map(line => `<li>${line}</li>`).join('')}</ul>`;

function diary({ entries }) {
    const lines = forEveryone(entries).map(entry => `<strong>${timeOf(entry.at)}</strong> ${describe(entry)}`);
    return `<p><em>${esc(t('EVELOG.DiaryHint'))}</em></p>${lines.length ? list(lines) : `<p>${esc(t('EVELOG.Nothing'))}</p>`}<p></p>`;
}

/** The characters whose state is worth writing down: the party, or whoever the players play. */
function party() {
    const members = game.actors.party?.system?.members;
    const actors = members ? [...members].map(member => member.actor ?? member) : game.users.filter(u => !u.isGM).map(u => u.character);
    return [...new Set(actors)].filter(actor => actor?.system?.attributes?.hp);
}

function stateOf(actor) {
    const { hp } = actor.system.attributes;
    const slots = Object.entries(actor.system.spells ?? {}).filter(([, slot]) => slot?.max > 0)
        .map(([key, { value, max, level }]) => `${key === 'pact' ? t('EVELOG.Pact') : t('EVELOG.Level', { level: level ?? key.slice(-1) })}: ${value}/${max}`);
    const effects = actor.effects.filter(e => !e.disabled && (e.isTemporary || e.statuses?.size)).map(e => e.name);
    return `<tr><td>${esc(actor.name)}</td><td>${hp.value}/${hp.max}${hp.temp ? ` (+${hp.temp})` : ''}</td><td>${esc(slots.join(', ') || '–')}</td><td>${esc(effects.join(', ') || '–')}</td></tr>`;
}

function gmNotes({ entries }, text) {
    const scene = game.scenes.active;
    const shown = entries.filter(entry => ['picture', 'journal'].includes(entry.type));
    const fights = game.combats.filter(combat => combat.started)
        .map(combat => esc(t('EVELOG.Running', { round: combat.round, name: combat.combatant?.name ?? '–', scene: combat.scene?.name ?? scene?.name ?? '–' })));
    const heading = key => `<h2>${esc(t(key))}</h2>`;
    return [
        text ? `${heading('EVELOG.Next')}<p>${esc(text).replaceAll('\n', '<br>')}</p>` : '',
        scene || fights.length ? `${heading('EVELOG.Where')}${list([...(scene ? [link(scene)] : []), ...fights])}` : '',
        party().length ? `${heading('EVELOG.Party')}<table><thead><tr>${['Name', 'HP', 'Slots', 'Effects'].map(key => `<th>${esc(t(`EVELOG.Column.${key}`))}</th>`).join('')}</tr></thead><tbody>${party().map(stateOf).join('')}</tbody></table>` : '',
        shown.length ? `${heading('EVELOG.Seen')}${list(shown.map(entry => `${entry.type === 'journal' ? link(entry) : esc(entry.name || t('EVELOG.Entry.pictureUnnamed'))}: ${esc(entry.to.join(', '))}`))}` : ''
    ].join('') || `<p>${esc(t('EVELOG.Nothing'))}</p>`;
}

/** The journal the evenings go into. A GM may rename it or move it; it's found by its flag. */
async function journal() {
    const { OBSERVER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    return game.journal.find(entry => entry.getFlag(MODULE_ID, 'log'))
        ?? JournalEntry.implementation.create({ name: t('EVELOG.Title'), ownership: { default: OBSERVER }, flags: { [MODULE_ID]: { log: true } } });
}

/** Asks what comes next, then writes both pages. Without an answer the evening goes on. */
export async function endEvening() {
    if (!game.user.isGM || !isRunning()) return;
    const answer = await DialogV2().wait({
        window: { title: t('EVELOG.End'), icon: 'fa-solid fa-moon' },
        content: `<div class="${MODULE_ID}-form"><label for="${MODULE_ID}-next">${esc(t('EVELOG.NextAsk'))}</label>
            <textarea id="${MODULE_ID}-next" name="next" rows="3" autofocus></textarea><p class="hint">${esc(t('EVELOG.EndHint'))}</p></div>`,
        buttons: [
            { action: 'end', label: t('EVELOG.Write'), icon: 'fa-solid fa-book', default: true, callback: (event, button) => ({ text: button.form.elements.next.value.trim() }) },
            { action: 'drop', label: t('EVELOG.Drop'), icon: 'fa-solid fa-trash', callback: () => 'drop' }
        ],
        rejectClose: false
    });
    if (answer === 'drop') {
        const sure = await DialogV2().confirm({
            window: { title: t('EVELOG.Drop') }, content: `<p>${esc(t('EVELOG.DropSure', { count: evening().entries?.length ?? 0 }))}</p>`, rejectClose: false
        });
        if (sure) await change(() => ({}));
        return;
    }
    if (typeof answer?.text !== 'string') return;
    await writing;
    const log = evening();
    if (!log.started) return;
    const { NONE, OBSERVER, OWNER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const entry = await journal();
    const sort = Math.max(0, ...entry.pages.map(page => page.sort));
    const page = (name, content, level, at) => ({ name, type: 'text', title: { show: true, level: 1 }, sort: sort + at * CONST.SORT_INTEGER_DENSITY, ownership: { default: level }, text: { content, format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML } });
    const date = dateOf(log.started);
    const [forAll, forGM] = await entry.createEmbeddedDocuments('JournalEntryPage', [
        page(date, diary(log), game.settings.get(MODULE_ID, 'playersWrite') ? OWNER : OBSERVER, 1),
        page(t('EVELOG.GMPage', { date }), gmNotes(log, answer.text), NONE, 2)
    ]);
    // Only now, so nothing is lost if writing the pages fails.
    await game.settings.set(MODULE_ID, 'next', { at: Date.now(), text: answer.text, scene: game.scenes.active?.id ?? null, page: forGM.uuid });
    await change(() => ({}));
    entry.sheet.render(true, { pageId: forAll.id });
}


// ── Being back ───────────────────────────────────────────────────────────────────────────────────

/** The GM is back: what they wrote down last time, once. */
async function welcomeBack() {
    const next = read('next');
    if (!next.at || Date.now() - next.at < BACK_AFTER_MS) return;
    await game.settings.set(MODULE_ID, 'next', {});
    const scene = game.scenes.get(next.scene);
    const answer = await DialogV2().wait({
        window: { title: t('EVELOG.Back', { date: dateOf(next.at) }), icon: 'fa-solid fa-moon' },
        content: `<p>${esc(next.text || t('EVELOG.BackEmpty')).replaceAll('\n', '<br>')}</p>`,
        buttons: [
            ...(scene ? [{ action: 'scene', label: t('EVELOG.GoTo'), icon: 'fa-solid fa-map' }] : []),
            { action: 'notes', label: t('EVELOG.OpenNotes'), icon: 'fa-solid fa-book', default: true },
            { action: 'close', label: t('EVELOG.Close') }
        ],
        rejectClose: false
    });
    if (answer === 'scene') await scene.view();
    if (answer === 'notes') {
        const page = await fromUuid(next.page);
        page?.parent.sheet.render(true, { pageId: page.id });
    }
}

/** An evening nobody ended: its page can still be written. */
async function askForgotten() {
    const { started } = evening();
    const answer = await DialogV2().wait({
        window: { title: t('EVELOG.Title'), icon: 'fa-solid fa-moon' },
        content: `<p>${esc(t('EVELOG.Forgotten', { date: dateOf(started) }))}</p>`,
        buttons: [
            { action: 'end', label: t('EVELOG.End'), icon: 'fa-solid fa-book', default: true },
            { action: 'keep', label: t('EVELOG.GoOn') }
        ],
        rejectClose: false
    });
    if (answer === 'end') await endEvening();
}

/** Starts by itself once the GM and a player are here. */
function maybeStart() {
    if (isWriter() && !isRunning() && game.settings.get(MODULE_ID, 'auto') && game.users.some(user => user.active && !user.isGM)) startEvening();
}
// Left on purpose, an evening doesn't start again because somebody's connection dropped.
let ended = 0;
Hooks.on('userConnected', (user, connected) => {
    if (connected && !user.isGM && Date.now() - Math.max(ended, game.settings.get(MODULE_ID, 'next')?.at ?? 0) > BACK_AFTER_MS) maybeStart();
});

Hooks.on('renderJournalDirectory', (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const place = root?.querySelector('.directory-header .header-actions') ?? root?.querySelector('.header-actions');
    if (!game.user.isGM || !place) return;
    root.querySelector(`.${MODULE_ID}-button`)?.remove();
    const running = isRunning();
    const button = Object.assign(document.createElement('button'), { type: 'button', className: `${MODULE_ID}-button` });
    const label = t(running ? 'EVELOG.End' : 'EVELOG.Start');
    button.append(Object.assign(document.createElement('i'), { className: `fa-solid ${running ? 'fa-moon' : 'fa-play'}`, inert: true }),
        Object.assign(document.createElement('span'), { textContent: label }));
    // The count goes on while the sidebar stays as it is.
    const hint = () => { button.dataset.tooltipText = isRunning() ? t('EVELOG.RunningHint', { count: evening().entries.length }) : t('EVELOG.StartHint'); };
    hint();
    for (const event of ['pointerover', 'focusin']) button.addEventListener(event, hint, { capture: true });
    button.addEventListener('click', () => (isRunning() ? endEvening() : startEvening()));
    place.append(button);
});

Hooks.once('init', () => {
    const { BooleanField } = foundry.data.fields;
    let before = false;
    game.settings.register(MODULE_ID, 'evening', {
        scope: 'world', config: false, type: Object, default: {}, onChange: value => {
            if (before && !value?.started) ended = Date.now();
            if (before !== Boolean(value?.started)) ui.journal?.render();
            before = Boolean(value?.started);
        }
    });
    game.settings.register(MODULE_ID, 'next', { scope: 'world', config: false, type: Object, default: {} });
    for (const key of ['auto', 'playersWrite']) game.settings.register(MODULE_ID, key, {
        name: `EVELOG.Setting.${key}`, hint: `EVELOG.Setting.${key}Hint`, scope: 'world', config: true, type: new BooleanField({ initial: true })
    });
    game.modules.get(MODULE_ID).api = { start: startEvening, end: endEvening };
    Hooks.once('ready', async () => {
        before = isRunning();
        if (!game.user.isGM) return;
        listenIn();
        if (!isWriter()) return;
        if (isRunning() && isForgotten(evening())) await askForgotten();
        else await welcomeBack();
        maybeStart();
    });
});
