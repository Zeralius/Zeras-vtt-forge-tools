const MODULE_ID = 'target-picker';

// A list of targets in dnd5e's attack dialog and in the window for casting a spell. A click sets
// Foundry's own target, so everything that reads targets (chat cards, animations) works as ever.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** The activities that are aimed at someone when used. Attacks ask in their roll dialog instead. */
const AIMED = ['save', 'damage', 'heal', 'utility', 'check'];
/** Those where a creature is hurt or hindered, so enemies come first and nobody aims at themselves. */
const HARMFUL = ['attack', 'save', 'damage'];

/** How someone stands to the one who acts: ally, enemy or neutral, from their token dispositions. */
export function sideOf(own, other) {
    if (Math.abs(own) !== 1 || Math.abs(other) !== 1) return 'neutral';
    return own === other ? 'ally' : 'enemy';
}

/** Whether using this asks for targets at all. Areas are placed on the map, so they don't. */
export function isAimed({ type, affects, template, units }) {
    if (!AIMED.includes(type) || template || units === 'self') return false;
    if (['self', 'space', 'object'].includes(affects)) return false;
    // "Utility" is also every feature that just does something. Those have to name who they affect.
    return Boolean(affects) || !['utility', 'check'].includes(type);
}

/** What a click does: the targets afterwards, or null if there are already as many as allowed. */
export function pick(targets, id, limit) {
    if (targets.includes(id)) return limit === 1 && targets.length > 1 ? [id] : targets.filter(t => t !== id);
    if (limit === 1) return [id];
    return limit && targets.length >= limit ? null : [...targets, id];
}

/**
 * The targets still set from before that make sense for this one. The goblin from the last attack
 * stays picked for the next; for a healing word, or with a sword from 60 feet away, he goes.
 */
export function stillFit(list, { type, limit }) {
    const wrong = type === 'heal' ? 'enemy' : HARMFUL.includes(type) ? 'ally' : null;
    const fit = list.filter(t => t.side !== wrong && t.state !== 'out' && !t.dead).map(t => t.id);
    return limit && fit.length > limit ? [] : fit;
}

/** "in", "long" or "out" of a range in the same unit; no range means everything is in it. */
export function rangeState(distance, range) {
    if (!range || distance == null || distance <= range.value + 0.01) return 'in';
    return distance <= (range.long ?? 0) + 0.01 ? 'long' : 'out';
}

/**
 * The points two tokens are measured between: the middles of their nearest squares. Tokens are
 * { x, y, w, h } in pixels, `size` is one square.
 */
export function nearestPoints(a, b, size) {
    const axis = (p, l) => {
        const span = ({ [p]: start, [l]: length }) => {
            const inset = Math.min(size, length) / 2;
            return [start + inset, start + length - inset];
        };
        const [[a0, a1], [b0, b1]] = [span(a), span(b)];
        if (a1 < b0) return [a1, b0];
        if (b1 < a0) return [a0, b1];
        const shared = Math.max(a0, b0);
        return [shared, shared];
    };
    const [[ax, bx], [ay, by]] = [axis('x', 'w'), axis('y', 'h')];
    return [{ x: ax, y: ay }, { x: bx, y: by }];
}

/** The order of the list: who can be hit first, then the likely side, then the nearest. */
export function sortTargets(list, harmful) {
    const sides = harmful ? ['enemy', 'neutral', 'ally'] : ['ally', 'neutral', 'enemy'];
    const rank = t => [t.dead ? 1 : 0, t.state === 'out' ? 1 : 0, sides.indexOf(t.side), t.distance ?? 0];
    return [...list].sort((a, b) => {
        const [x, y] = [rank(a), rank(b)];
        const i = x.findIndex((n, i) => n !== y[i]);
        return i < 0 ? a.name.localeCompare(b.name) : x[i] - y[i];
    });
}

/** Spells that are several attacks, each at a target of its own: how many at this level and slot. */
export function attacksOf(identifier, { level = 1, scaling = 0 } = {}) {
    if (identifier === 'eldritch-blast') return 1 + [5, 11, 17].filter(at => level >= at).length;
    if (identifier === 'scorching-ray') return 3 + scaling;
    return 1;
}

/**
 * The feature that keeps people in an area safe, and for how many: Sculpt Spells for evocations,
 * Careful Spell for saves. The free one goes first.
 */
export function shelterOf({ features, spell, school, save, level, charisma }) {
    if (!spell) return null;
    if (features.includes('sculpt-spells') && school === 'evo') return { id: 'sculpt', feature: 'sculpt-spells', count: 1 + level, self: false };
    if (features.includes('careful-spell') && save) return { id: 'careful', feature: 'careful-spell', count: Math.max(1, charisma), self: true };
    return null;
}

/** Who starts out safe: the nearest allies, as many as the feature covers. `list` is [{ id, side, self, distance }]. */
export function safeAtFirst(list, { count, self }) {
    return list.filter(t => t.side === 'ally' && (self || !t.self))
        .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0)).slice(0, count ?? Infinity).map(t => t.id);
}

/** Which attack to roll damage for next: the first that wasn't a natural 1 and has none yet. */
export function nextShot(shots) {
    const i = shots.findIndex(shot => !shot.done && !shot.fumble);
    return i < 0 ? shots.findIndex(shot => !shot.done) : i;
}

/**
 * Who an attack hit, by armour class: a natural 20 always hits, a natural 1 never does. No armour
 * class means total cover. Without `known`, for players who aren't told the result, that's everyone.
 */
export function whoIsHit(targets, { total, critical = false, fumble = false }, known = true) {
    if (!known) return targets;
    return targets.filter(({ ac }) => ac != null && (critical || (!fumble && total >= ac)));
}

/** Whether damage is offered below an attack: it hit someone, or nobody can tell. A natural 1 is a miss for all to see. */
export function offersDamage(targets, roll, known = true) {
    if (roll.fumble) return false;
    return !known || !targets.length || whoIsHit(targets, roll).length > 0;
}

/**
 * Whether two effects are the same spell twice, which doesn't stack: the same name and the same
 * bonuses. Effects are { name, changes: [{ key, value }] }.
 */
export function isTwin(a, b) {
    const bonuses = ({ changes }) => changes.map(({ key, value }) => `${key}=${value}`).sort().join('\n');
    return a.changes.length > 0 && a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && bonuses(a) === bonuses(b);
}

/** A spell's identifier as Conditions at a Glance writes it: "shield-of-faith" is "shieldOfFaith". */
export function spellKey(identifier) {
    return String(identifier ?? '').replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
}

/** The conditions to choose from. Exhaustion counts in levels, and the rest are no conditions by the rules. */
export function plainConditions(types) {
    return Object.keys(types).filter(id => !types[id].pseudo && !types[id].levels);
}


// ── What Foundry and dnd5e know ──────────────────────────────────────────────────────────────────

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const setting = key => game.settings.get(MODULE_ID, key);
const number = n => new Intl.NumberFormat(game.i18n.lang).format(n);

/** Whether this user can see a token. A GM knows about all of them. */
const canSee = token => token.isVisible || game.user.isGM;

const aimed = activity => Boolean(activity) && isAimed({
    type: activity.type,
    affects: activity.target?.affects?.type,
    template: activity.target?.template?.type,
    units: activity.range?.units
});

/** The token of whoever acts, on the scene being looked at. */
function casterOf(actor) {
    const tokens = actor?.getActiveTokens?.() ?? [];
    return tokens.find(token => token.controlled) ?? tokens[0] ?? null;
}

/** The scene's unit as dnd5e writes it. */
function sceneUnit() {
    const unit = String(canvas.scene.grid.units ?? '').trim().toLowerCase();
    if (unit in CONFIG.DND5E.movementUnits) return unit;
    if (['feet', 'foot', "'", 'ft.', 'fuß', 'fuss'].includes(unit)) return 'ft';
    if (['meter', 'meters', 'metre', 'metres'].includes(unit)) return 'm';
    return null;
}

/** How far this reaches, in the scene's unit; null when it has no limit or none we know. */
function rangeOf(activity, mode = '') {
    const units = CONFIG.DND5E.movementUnits;
    const scene = sceneUnit();
    const own = activity.range?.override;
    const range = (own ? activity.range : activity.item.system.range) ?? activity.range;
    if (!range || !scene) return null;
    const convert = (value, unit) => Math.round(value * units[unit].conversion / units[scene].conversion * 10) / 10;
    if (range.units === 'touch') return { value: convert(5, 'ft') };
    if (!(range.units in units)) return null;
    // A thrown dagger has a range, a stabbing one its reach.
    const melee = activity.attack?.type?.value === 'melee' && !mode.startsWith('thrown');
    const value = Number(melee ? range.reach || range.value : range.value || range.reach) || 0;
    if (!value) return null;
    const long = melee ? 0 : Number(range.long) || 0;
    return { value: convert(value, range.units), ...(long > value ? { long: convert(long, range.units) } : {}) };
}

function distanceBetween(from, to) {
    const box = ({ document: d }) => ({ x: d.x, y: d.y, w: d.width * canvas.grid.sizeX, h: d.height * canvas.grid.sizeY });
    const [a, b] = nearestPoints(box(from), box(to), canvas.grid.size);
    const path = [{ ...a, elevation: from.document.elevation }, { ...b, elevation: to.document.elevation }];
    return Math.round(canvas.grid.measurePath(path).distance * 10) / 10;
}

/** The name, if this user may read it on the map as well. */
function nameOf(token) {
    const { HOVER, ALWAYS } = CONST.TOKEN_DISPLAY_MODES;
    const known = token.isOwner || (!token.document.isSecret && [HOVER, ALWAYS].includes(token.document.displayName));
    return known ? token.document.name : t('TPICK.Unknown');
}

/** What the list says about a token. */
function describe(token, caster, range = null) {
    const distance = caster ? distanceBetween(caster, token) : null;
    return {
        token, distance,
        name: nameOf(token),
        self: token === caster,
        side: token === caster ? 'ally' : sideOf(caster?.document.disposition ?? 1, token.document.disposition),
        state: rangeState(distance, range),
        dead: token.document.hasStatusEffect(CONFIG.specialStatusEffects.DEFEATED)
    };
}

/** Everyone this user can see and could pick, best first. */
function candidates(activity, mode) {
    if (!canvas?.ready) return [];
    const caster = casterOf(activity.actor);
    const harmful = HARMFUL.includes(activity.type);
    const range = rangeOf(activity, mode);
    const list = canvas.tokens.placeables.filter(token => token.actor && (token.isVisible || (game.user.isGM && token.isTargeted))
        && !(token === caster && (harmful || activity.target?.affects?.type === 'enemy'))
    ).map(token => describe(token, caster, range));
    return sortTargets(list, harmful);
}

/** How many may be picked; null for any number. An attack roll is against one. */
const limitOf = activity => (activity.type === 'attack' ? 1 : Number(activity.target?.affects?.count) || null);


// ── The list in the dialog ───────────────────────────────────────────────────────────────────────

/** Open dialogs with a list, and what builds it, so that it can be drawn again. */
const open = new Map();

const make = (tag, props) => Object.assign(document.createElement(tag), props);

const symbol = name => make('i', { className: `fa-solid ${name}`, inert: true });
/** Friend and foe as a picture too, for everyone who can't go by the colour. */
const SIDES = { ally: 'fa-handshake-simple', enemy: 'fa-swords' };

/** What there is to know about a token besides its name. */
function notesOf({ token, distance, state, self, dead }) {
    const notes = [self ? t('TPICK.You') : distance == null ? '' : `${number(distance)} ${canvas.scene.grid.units}`.trim()];
    if (dead) notes.push(t('TPICK.Dead'));
    else if (state !== 'in') notes.push(t(state === 'long' ? 'TPICK.Long' : 'TPICK.Out'));
    if (token.document.hidden) notes.push(t('TPICK.Hidden'));
    return notes.filter(Boolean);
}

function row(entry, { picked, key = entry.token?.id, notes = notesOf(entry), disabled = false, icon = 'fa-bullseye', onPick }) {
    const { token, name, side, state, dead } = entry;
    const button = make('button', { type: 'button', className: `${side} ${state}${dead ? ' dead' : ''}`, disabled, title: [name, ...notes].join('\n') });
    button.dataset.key = key;
    button.ariaPressed = String(picked);

    const src = token?.document.texture.src ?? CONST.DEFAULT_TOKEN;
    const video = foundry.helpers.media.VideoHelper.hasVideoExtension(src);
    const text = make('span', {});
    const small = make('small', {});
    if (SIDES[side]) small.append(symbol(SIDES[side]), ' ');
    small.append(notes.join(' · '));
    text.append(make('b', { textContent: name }), small);
    button.append(video ? make('video', { src }) : make('img', { src, alt: '' }), text);
    if (picked) button.append(symbol(icon));
    button.ariaLabel = [name, t(`TPICK.Side.${side}`), ...notes].join(', ');

    button.addEventListener('click', event => { event.preventDefault(); onPick(); });
    // Three bandits look the same in a list, so the one under the mouse, or reached with Tab, lights up on the map.
    const hover = on => {
        if (token && !token.destroyed && token.isVisible) token[on ? '_onHoverIn' : '_onHoverOut'](new PointerEvent('pointerover'), { hoverOutOthers: on });
    };
    button.addEventListener('pointerenter', () => hover(true));
    button.addEventListener('pointerleave', () => hover(false));
    button.addEventListener('focus', () => hover(true));
    button.addEventListener('blur', () => hover(false));
    return button;
}

/** The whole list: a line on top with a title, a count and a remark, then the rows. */
function listOf({ title, count = '', over = false, remark = '', rows }) {
    const section = make('section', { className: MODULE_ID, role: 'group', ariaLabel: title });
    const head = make('header', {});
    head.append(make('strong', { textContent: title }), make('span', { className: over ? 'over' : '', textContent: count }),
        make('span', { className: 'remark', textContent: remark }));
    const targets = make('div', { className: 'targets' });
    targets.append(...rows);
    section.append(head, targets);
    return section;
}

/** Puts a new list where the old one was, scrolled and focused the same. */
function swap(old, section) {
    const [scroll, focus] = [old.querySelector('.targets').scrollTop, old.querySelector('button:focus')?.dataset.key];
    old.replaceWith(section);
    const targets = section.querySelector('.targets');
    targets.scrollTop = scroll;
    if (focus) targets.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
}

function setTargets(ids) {
    const now = [...game.user.targets].map(token => token.id);
    if (now.length === ids.length && ids.every(id => now.includes(id))) return;
    // All at once: one by one, everybody at the table would get a message for each.
    canvas.tokens.setTargets(ids, { mode: 'replace' });
}

/**
 * Lets go of targets that can't be: ones a player no longer sees, ones out of range when that's not
 * allowed, and more than the chosen slot has, whichever way they were set.
 */
function dropMisfits(activity, range, limit) {
    const caster = casterOf(activity.actor);
    const now = [...game.user.targets];
    let fit = now.filter(canSee);
    if (setting('strict')) fit = fit.filter(token => !token.actor || describe(token, caster, range).state !== 'out');
    // Someone may well roll one attack against several, so only spells are held to their number.
    if (activity.type !== 'attack' && limit && fit.length > limit) {
        fit = fit.slice(0, limit);
        ui.notifications.warn(t('TPICK.Full', { count: limit }));
    }
    if (fit.length < now.length) setTargets(fit.map(token => token.id));
}

/** The list of everyone in reach, for one dialog. */
function targetList(app, activity) {
    const mode = app.element.querySelector('[name="attackMode"]')?.value ?? app.config?.attackMode ?? '';
    const limit = limitOf(activity);
    const range = rangeOf(activity, mode);
    dropMisfits(activity, range, limit);
    const list = candidates(activity, mode);
    if (!list.length) return null;
    const targets = [...game.user.targets].map(token => token.id);
    const volley = activity.type === 'attack' ? volleyOf(originOf(app.config, app.message)) : null;
    const title = !volley ? t(targets.length ? 'TPICK.Target' : 'TPICK.PickOne')
        : volley.shots.length >= volley.total ? t('TPICK.AllRolled', { total: volley.total })
        : [t('TPICK.Attack', { n: volley.shots.length + 1, total: volley.total }), ...(targets.length ? [] : [t('TPICK.PickOne')])].join(': ');
    const reach = range && `${[range.value, range.long].filter(Boolean).map(number).join('/')} ${canvas.scene.grid.units}`;
    return listOf({
        title,
        count: limit > 1 ? `${targets.length} / ${limit}` : targets.length > 1 ? String(targets.length) : '',
        over: Boolean(limit) && targets.length > limit,
        remark: reach ? t('TPICK.Range', { range: reach }) : '',
        rows: list.map(entry => {
            const picked = targets.includes(entry.token.id);
            return row(entry, {
                picked,
                disabled: !picked && entry.state === 'out' && setting('strict'),
                onPick: () => {
                    const next = pick([...game.user.targets].map(token => token.id), entry.token.id, limit);
                    if (next) setTargets(next);
                    else ui.notifications.warn(t('TPICK.Full', { count: limit }));
                    draw(app);
                }
            });
        })
    });
}

/** The list of targets, starting from the ones that still make sense. */
function attachTargets(app, activity) {
    if (!open.has(app) && game.user.targets.size) {
        const mode = app.config?.attackMode ?? '';
        const [caster, range] = [casterOf(activity().actor), rangeOf(activity(), mode)];
        const list = [...game.user.targets].filter(token => token.actor && canSee(token)).map(token => ({ id: token.id, ...describe(token, caster, range) }));
        setTargets(stillFit(list, { type: activity().type, limit: limitOf(activity()) }));
    }
    attach(app, () => targetList(app, activity()));
}

function draw(app) {
    const element = app.element;
    if (!element?.isConnected || !open.has(app)) return;
    const section = open.get(app)();
    const old = element.querySelector(`.${MODULE_ID}`);
    if (!section) old?.remove();
    else if (old) swap(old, section);
    else {
        const before = element.querySelector('[data-application-part="configuration"], [data-application-part="scaling"]');
        if (before) before.before(section);
        else (element.querySelector('.window-content') ?? element).prepend(section);
        // The dialog was placed without the list. Move it back onto the screen if it now sticks out.
        app.setPosition();
    }
}

/** Puts a list into a dialog; `build` makes it anew each time something changes. */
function attach(app, build) {
    if (!open.has(app)) {
        open.set(app, build);
        app.addEventListener('close', () => {
            open.delete(app);
            canvas.tokens?.hover?._onHoverOut(new PointerEvent('pointerout'));
        }, { once: true });
    }
    draw(app);
}


// ── Passing the choice on ────────────────────────────────────────────────────────────────────────

/** Puts the targets of this moment into a chat message that dnd5e prepared before the dialog. */
function updateMessage(data, tokens = game.user.targets) {
    if (!data) return;
    const targets = [...tokens].filter(token => token.actor).map(token => ({
        token,
        actor: token.actor.uuid,
        ac: token.actor.statuses.has('coverTotal') ? null : token.actor.system.attributes?.ac?.value ?? null,
        img: token.document.texture.src,
        name: token.document.name
    }));
    if (data.system?.targets) data.system.targets = targets.map(d => ({ ...d, token: d.token.document.uuid }));
    // dnd5e 5 and older kept them in a flag.
    else if (data.flags?.dnd5e?.targets) data.flags.dnd5e.targets = targets.map(({ actor, ac, img, name }) => ({ uuid: actor, ac, img, name }));
    return targets;
}

/** Attack rolls whose dialog had a list. Others keep the targets dnd5e found. */
const asked = new WeakSet();

Hooks.on('renderRollConfigurationDialog', app => {
    const activity = app.config?.subject;
    if (!setting('enabled') || activity?.type !== 'attack' || !app.config.hookNames?.includes('attack')) return;
    asked.add(app.config);
    attachTargets(app, () => activity);
});

Hooks.on('dnd5e.postAttackRollConfiguration', (rolls, config, dialog, message) => {
    if (!asked.has(config)) return;
    const targets = updateMessage(message.data);
    // What the roll is compared with, for "hit" or "miss" on the card.
    const ac = targets?.length === 1 ? targets[0].ac ?? undefined : undefined;
    for (const roll of rolls) roll.options.target = ac;
    const volley = rolls.length ? volleyOf(originOf(config, message)) : null;
    if (volley && volley.shots.length < volley.total) rolling.set(config.subject, volley.id);
});

Hooks.on('dnd5e.preUseActivity', (activity, usage, dialog) => {
    if (!setting('enabled') || !setting('always') || dialog.configure === false || !aimed(activity)) return;
    // Spells without a slot or anything else to choose have no window. This is a copy of the
    // activity that dnd5e made for this one use, so only this use gets one.
    if (candidates(activity).length) activity._requiresConfigurationDialog = () => true;
});

Hooks.on('renderActivityUsageDialog', app => {
    if (setting('enabled') && aimed(app.activity)) attachTargets(app, () => app.activity);
});

Hooks.on('dnd5e.preCreateUsageMessage', (activity, message) => {
    if (!setting('enabled') || !aimed(activity)) return;
    const count = updateMessage(message.data)?.length ?? 0;
    if (!helps(activity)) return;
    // Without the window more can be targeted than the spell allows. Which ones it meant is on the card to choose.
    const limit = limitOf(activity);
    if (count && !(limit && count > limit)) foundry.utils.setProperty(message.data, `flags.${MODULE_ID}.apply`, true);
    else if (!count) ui.notifications.warn(t('TPICK.NobodyPicked', { name: activity.item.name }));
});


// ── Buffs ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Whether using this simply puts an effect on its targets, like Bless. Not after a save, that has to
 * be failed first, and not with several effects to choose from. Those stay on the card.
 */
const helps = activity => ['utility', 'heal'].includes(activity.type) && setting('effects') && activity.applicableEffects?.length === 1;

/**
 * Puts the effect of a spell card on the card's targets. Players may not change other characters,
 * so a GM's Foundry does it; without a GM each player's own does what it may.
 */
async function applyEffect(card) {
    const gm = game.users.activeGM;
    if (gm ? gm !== game.user : !card.isAuthor) return;
    const activity = card.getAssociatedActivity?.({ scaled: true });
    const effect = activity && helps(activity) ? activity.applicableEffects[0].effect : null;
    if (!effect) return;
    await Promise.all(targetsOf(card).map(target => {
        const actor = actorOf(target);
        return actor?.isOwner && mayHelp(card, target, actor) ? putOn(card, effect, actor) : null;
    }));
}

/**
 * Whether a cast may put its effect on someone just like that. The GM's Foundry does it for the
 * players, and players write their own items, so theirs only goes onto their own side. For anyone
 * else the effect stays on the card, for the GM.
 */
function mayHelp(card, target, actor) {
    if (card.author?.isGM || actor.testUserPermission(card.author, 'OWNER')) return true;
    const { scene, token, actor: id } = card.speaker;
    const own = game.scenes.get(scene)?.tokens.get(token) ?? game.actors.get(id)?.prototypeToken;
    const other = (target.token && fromUuidSync(target.token, { strict: false })) || actor.prototypeToken;
    return sideOf(own?.disposition ?? 0, other?.disposition ?? 0) === 'ally';
}

/** The targets written down in a chat card. dnd5e 5 and older kept them in a flag. */
const targetsOf = card => [...card.system?.targets ?? card.flags?.dnd5e?.targets ?? []];

function actorOf(target) {
    const document = fromUuidSync(target.token ?? target.actor ?? target.uuid, { strict: false });
    return document?.actor ?? document ?? null;
}

/** dnd5e's own "Apply" button, without the button: it also ties the effect to concentration. */
async function putOn(card, effect, actor) {
    const tray = customElements.get('effect-application');
    if (!tray) return;
    // The same spell doesn't count twice. One set by hand in Conditions at a Glance makes way for the
    // real one, which ends with the concentration; one from another caster stays, and is enough.
    const key = spellKey(card.getAssociatedItem?.()?.system.identifier);
    const active = actor.effects.filter(e => !e.disabled && !e.duration?.expired);
    const byHand = active.filter(e => key && e.flags?.['conditions-at-a-glance']?.key === key).map(e => e.id);
    const plain = e => ({ name: e.name, changes: e.system?.changes ?? e.changes ?? [] });
    const own = copiesOf(effect, actor);
    if (active.some(e => !byHand.includes(e.id) && !own.includes(e) && isTwin(plain(e), plain(effect)))) return;
    // In a second window of the same GM it may be gone already.
    if (byHand.length) await actor.deleteEmbeddedDocuments('ActiveEffect', byHand).catch(() => {});
    const element = new tray();
    element.chatMessage = card;
    const made = await element._applyEffectToActor(effect, actor);
    // A GM with Foundry open in two windows does it in both. Then each takes its own back, except the first.
    await new Promise(resolve => setTimeout(resolve, 500));
    const twins = copiesOf(effect, actor).map(e => e.id).sort();
    if (made?.id && twins.length > 1 && twins.includes(made.id) && twins[0] !== made.id) await made.delete();
}

Hooks.on('createChatMessage', card => { if (card.flags?.[MODULE_ID]?.apply) applyEffect(card); });
Hooks.on('updateChatMessage', (card, changes) => { if (changes.flags?.[MODULE_ID]?.apply) applyEffect(card); });


// ── Several attacks from one spell ───────────────────────────────────────────────────────────────

// Eldritch Blast and Scorching Ray: dnd5e rolls one attack and leaves the rest to the card's button.
// Here the next attack's dialog follows the last one, each with a target of its own. Closing one
// stops; the button on the card goes on from there.

/** The spell card whose next attack is being rolled right now, by its activity. */
const rolling = new WeakMap();

/** The id of the spell card a roll belongs to. */
const originOf = (config, message) => message?.data?.system?.origin
    ?? message?.data?.flags?.dnd5e?.originatingMessage ?? message?.data?.['flags.dnd5e.originatingMessage']
    ?? config?.event?.target?.closest?.('[data-message-id]')?.dataset.messageId;

/**
 * What a spell card's attacks have come to: { id, total, shots }, or null when it's only one attack.
 * Read from the chat each time, so it's still right after a reload and nothing has to be kept.
 */
function volleyOf(id) {
    const card = setting('enabled') ? game.messages.get(id) : null;
    const activity = card && !card.isRoll ? card.getAssociatedActivity?.() : null;
    if (activity?.type !== 'attack') return null;
    const details = activity.actor?.system.details ?? {};
    const total = attacksOf(activity.item.system.identifier, {
        level: Number(details.level || activity.actor?.system.attributes?.spell?.level || details.cr) || 1,
        scaling: Number(card.system?.scaling ?? card.flags?.dnd5e?.scaling) || 0
    });
    if (total < 2) return null;
    const shots = game.messages.contents.filter(m => m !== card && isAttack(m) && cardOrigin(m) === card).map(m => {
        const [target] = targetsOf(m);
        const token = target?.token ? fromUuidSync(target.token, { strict: false })?.object ?? null : null;
        // A blind roll keeps its result to itself here too.
        const seen = m.isContentVisible;
        const { result } = outcomeOf(m);
        return {
            message: m.id, token,
            name: token ? nameOf(token) : target?.name ?? t('TPICK.Nobody'),
            total: seen ? result.total : '?', critical: seen && result.critical, fumble: seen && result.fumble,
            done: Boolean(m.getFlag(MODULE_ID, 'done'))
        };
    });
    return { id, total, shots };
}

Hooks.on('dnd5e.postRollAttack', (rolls, { subject }) => {
    const id = subject && rolling.get(subject);
    if (!id) return;
    rolling.delete(subject);
    const volley = volleyOf(id);
    // Without a card for this attack there's no telling how many are left.
    if (!rolls[0].parent?.id || !volley || volley.shots.length >= volley.total) return;
    subject.rollAttack({}, {}, { data: { system: { origin: id }, 'flags.dnd5e.originatingMessage': id } });
});

/** Damage dialogs of a volley: which of its attacks the damage is for. */
const damaging = new WeakMap();

function aim(config, volley, index) {
    const shot = volley.shots[index];
    damaging.set(config, { volley, index });
    setTargets(shot.token && canSee(shot.token) ? [shot.token.id] : []);
    // dnd5e goes by the last attack rolled, which may be another one than this.
    config.isCritical = shot.critical;
    for (const roll of config.rolls ?? []) (roll.options ??= {}).isCritical = shot.critical;
}

Hooks.on('dnd5e.preRollDamage', (config, dialog, message) => {
    if (!setting('enabled') || config.subject?.type !== 'attack') return;
    // From the button below an attack it's clear which one is meant.
    const volley = config[FROM] ? null : volleyOf(originOf(config, message));
    if (!volley?.shots.length) return;
    aim(config, volley, Math.max(0, nextShot(volley.shots)));
    if (dialog.options) delete dialog.options.defaultButton;
});

Hooks.on('renderRollConfigurationDialog', app => {
    if (!damaging.has(app.config)) return;
    const { volley } = damaging.get(app.config);
    attach(app, () => listOf({
        title: t('TPICK.DamageFor'),
        rows: volley.shots.map((shot, i) => row({
            ...(shot.token && canSee(shot.token) ? describe(shot.token, casterOf(app.config.subject.actor)) : { name: shot.name, side: 'neutral' }),
            state: 'in', dead: shot.done
        }, {
            key: i,
            picked: damaging.get(app.config).index === i,
            notes: [t('TPICK.Shot', { n: i + 1, total: shot.total }), shot.critical && t('TPICK.Critical'), shot.done && t('TPICK.Done')].filter(Boolean),
            onPick: () => {
                aim(app.config, volley, i);
                app.rebuild();
                app.render({ parts: ['buttons'] });
                draw(app);
            }
        }))
    }));
});

Hooks.on('dnd5e.postDamageRollConfiguration', (rolls, config, dialog, message) => {
    if (config[FROM] && rolls.length) return markDone(config[FROM]);
    const chosen = damaging.get(config);
    if (!chosen || !rolls.length) return;
    const shot = chosen.volley.shots[chosen.index];
    markDone(shot.message);
    updateMessage(message.data, shot.token ? [shot.token] : []);
});


// ── Buttons below the cards ──────────────────────────────────────────────────────────

// dnd5e's Damage button is on the spell's card, which four attacks later is far up in the chat. So
// each attack that hits gets its own, plus buttons for the spell's effects and for conditions. Spells
// with an area get one that removes it from the map.

/** On a damage roll: the attack card it was started from. */
const FROM = 'targetPickerAttack';
/** Attack cards whose conditions are unfolded. */
const unfolded = new Set();

const isAttack = card => card.type === 'attack' || card.flags?.dnd5e?.roll?.type === 'attack';

const cardOrigin = card => game.messages.get(card.system?.origin?.id ?? card.system?.origin ?? card.flags?.dnd5e?.originatingMessage) ?? card;

/** The card's targets, how the attack went and whether this user is told, and who was hit. */
function outcomeOf(card) {
    const [roll] = card.rolls;
    const result = { total: roll?.total, critical: Boolean(roll?.isCritical), fumble: Boolean(roll?.isFumble) };
    const known = game.user.isGM || game.settings.get('dnd5e', 'attackRollVisibility') !== 'none';
    const targets = targetsOf(card);
    return { result, known, targets, hit: whoIsHit(targets, result, known), damage: offersDamage(targets, result, known) };
}

/** Remembers on the attack's card that its damage was rolled. */
function markDone(id) {
    const card = game.messages.get(id);
    if (card?.isOwner && !card.getFlag(MODULE_ID, 'done')) card.setFlag(MODULE_ID, 'done', true);
}

async function rollDamageFor(card, event) {
    const origin = cardOrigin(card);
    const activity = origin.getAssociatedActivity({ scaled: true }) ?? card.getAssociatedActivity();
    if (!activity) return;
    const { result, targets } = outcomeOf(card);
    setTargets(targets.map(target => fromUuidSync(target.token, { strict: false })).filter(token => token?.parent === canvas.scene).map(token => token.id));
    const old = card.flags?.dnd5e?.roll ?? {};
    const names = targets.map(target => target.name).join(', ');
    // dnd5e takes the card that was clicked in for the spell's. A click on nothing keeps the one given below.
    const { clientX, clientY, shiftKey, altKey, ctrlKey, metaKey } = event;
    await activity.rollDamage({
        event: new PointerEvent('click', { clientX, clientY, shiftKey, altKey, ctrlKey, metaKey }),
        ability: card.system?.ability ?? undefined,
        ammunition: card.system?.ammunitionItem ?? activity.actor?.items.get(old.ammunition) ?? undefined,
        attackMode: card.system?.mode ?? old.attackMode ?? undefined,
        isCritical: result.critical,
        [FROM]: card.id
    }, {
        options: {
            ...(result.critical ? { defaultButton: 'critical' } : {}),
            ...(names ? { window: { subtitle: `${activity.item.name} · ${names}` } } : {})
        }
    }, {
        data: {
            // The attack's own targets, also when its tokens are on another scene by now.
            system: { origin: origin.id, ...(card.system?.targets ? { targets: card.system.toObject().targets } : {}) },
            'flags.dnd5e.originatingMessage': origin.id
        }
    });
}

/** What to give a target or take off again. Players may not change enemies, so it goes onto the card, for a GM. */
async function give(card, kind, id, on) {
    if (!game.users.activeGM && !outcomeOf(card).hit.every(target => actorOf(target)?.isOwner)) {
        return ui.notifications.warn(t('TPICK.NoGM'));
    }
    await card.update({ [`flags.${MODULE_ID}.give.${kind}.${id}`]: { on, at: Date.now() } });
}

const copiesOf = (effect, actor) => actor.effects.filter(e => [e._stats.duplicateSource, e._stats.compendiumSource].includes(effect.uuid));

Hooks.on('updateChatMessage', async (card, changes, options, userId) => {
    const wanted = changes.flags?.[MODULE_ID]?.give;
    if (!wanted || !isAttack(card)) return;
    const gm = game.users.activeGM;
    if (gm ? gm !== game.user : userId !== game.user.id) return;
    if (!setting('statuses') && !game.users.get(userId)?.isGM) return;
    const origin = cardOrigin(card);
    const known = plainConditions(CONFIG.DND5E.conditionTypes);
    // Only what changed arrives, so a second "on" comes without it. The card has the whole.
    const wants = (kind, id) => Boolean(card.getFlag(MODULE_ID, 'give')?.[kind]?.[id]?.on);
    const effects = effectsOf(card);
    // Players who aren't told the result can click on a miss too. Then it's done as asked, which gives nothing away.
    const { targets, result } = outcomeOf(card);
    const hit = whoIsHit(targets, result);
    for (const target of hit.length ? hit : targets) {
        const actor = actorOf(target);
        if (!actor?.isOwner) continue;
        for (const id of Object.keys(wanted.statuses ?? {})) {
            if (known.includes(id)) await actor.toggleStatusEffect(id, { active: wants('statuses', id) });
        }
        for (const id of Object.keys(wanted.effects ?? {})) {
            const effect = effects.find(e => e.id === id);
            if (!effect) continue;
            if (wants('effects', id)) await putOn(origin, effect, actor);
            else await actor.deleteEmbeddedDocuments('ActiveEffect', copiesOf(effect, actor).map(e => e.id));
        }
    }
});

/** The effects that come with the attack, like the one of Ray of Frost. */
const effectsOf = card => (cardOrigin(card).getAssociatedActivity?.({ scaled: true }) ?? card.getAssociatedActivity?.())
    ?.applicableEffects?.map(e => e.effect).filter(Boolean) ?? [];

const picture = src => make('img', { src, alt: '' });

function button(key, icon, label, onClick, props = {}) {
    const element = make('button', { type: 'button', ...props, title: props.title || label });
    element.dataset.key = key;
    // Otherwise Foundry takes Tab and letter keys from it for the map.
    element.dataset.keyboardFocus = 'true';
    element.append(icon, make('span', { textContent: label }));
    let busy = false;
    element.addEventListener('click', async event => {
        event.preventDefault();
        event.stopPropagation();
        // Not disabled meanwhile, that would take the keyboard focus away.
        if (busy) return;
        busy = true;
        try { await onClick(event); } finally { busy = false; }
    });
    return element;
}

/** What can be done from a card, in a row below it. Without anything to do it stays there, hidden. */
function followUp(card) {
    const section = make('section', { className: `${MODULE_ID}-card` });
    section.dataset.card = card.id;
    const actions = make('div', { className: 'actions' });
    section.append(actions);
    if (isAttack(card)) attackActions(card, section, actions);
    else areaActions(card, actions);
    section.hidden = !actions.children.length;
    return section;
}

function attackActions(card, section, actions) {
    const { result, hit, targets, damage } = outcomeOf(card);
    const activity = card.getAssociatedActivity?.();
    if (!damage || !activity) return;

    if (activity.damage?.parts?.length || activity.damage?.includeBase) {
        const done = card.getFlag(MODULE_ID, 'done');
        actions.append(button('damage', symbol(done ? 'fa-check' : 'fa-burst'), t(result.critical ? 'TPICK.CriticalDamage' : 'TPICK.Damage'),
            event => rollDamageFor(card, event), { className: done ? 'done' : 'damage', title: done ? t('TPICK.DamageDone') : '' }));
    }

    const actors = hit.map(actorOf).filter(Boolean);
    if (targets.length && actors.length && (game.user.isGM || setting('statuses'))) {
        const given = card.getFlag(MODULE_ID, 'give') ?? {};
        const toggle = (kind, id, name, img, has) => {
            // Poisoned by something else before: that isn't this attack's to take away.
            const foreign = has && !given[kind]?.[id]?.on;
            const element = button(`${kind}.${id}`, picture(img), name, () => give(card, kind, id, !has), {
                className: 'toggle', disabled: foreign, title: foreign ? t('TPICK.Already', { name }) : ''
            });
            element.ariaPressed = String(has);
            if (has) element.append(symbol('fa-check'));
            return element;
        };
        for (const effect of effectsOf(card)) {
            actions.append(toggle('effects', effect.id, effect.name, effect.img, actors.every(actor => copiesOf(effect, actor).length)));
        }
        const unfold = button('unfold', symbol('fa-person-falling-burst'), t('TPICK.Status'), () => {
            if (!unfolded.delete(card.id)) unfolded.add(card.id);
            redraw(card.id);
        });
        unfold.ariaExpanded = String(unfolded.has(card.id));
        actions.append(unfold);
        if (unfolded.has(card.id)) {
            const list = make('div', { className: 'statuses' });
            const types = CONFIG.DND5E.conditionTypes;
            list.append(...plainConditions(types).map(id => {
                const type = types[id];
                return toggle('statuses', id, t(type.name ?? type.label), type.img ?? type.icon, actors.every(actor => actor.statuses.has(id)));
            }));
            section.append(list);
        }
    }
}

/** The areas on this map that a spell's card placed, as far as this user may remove them. */
function areasOf(card) {
    const origin = cardOrigin(card);
    const uuid = origin.system?.activity?.uuid ?? origin.flags?.dnd5e?.activity?.uuid;
    const areas = canvas?.scene ? [...game.release.generation < 14 ? canvas.scene.templates : canvas.scene.regions] : [];
    return areas.filter(area => {
        const [own, theirs] = [area.flags?.[MODULE_ID]?.card, area.flags?.dnd5e ?? {}];
        // Areas from before this module was on don't know their card, only their spell.
        return area.isOwner && (own ? own === origin.id : Boolean(uuid) && [theirs.activity, theirs.origin].includes(uuid));
    });
}

function areaActions(card, actions) {
    if (!areasOf(card).length) return;
    actions.append(button('area', symbol('fa-eraser'), t('TPICK.RemoveArea'), async () => {
        const areas = areasOf(card);
        if (areas.length) await areas[0].parent.deleteEmbeddedDocuments(areas[0].documentName, areas.map(area => area.id));
    }));
}

/** The button of a card's row that has the keyboard. */
const focusedOn = id => document.activeElement?.closest?.(`.${MODULE_ID}-card[data-card="${id}"]`) ? document.activeElement.dataset.key : null;

/** Draws the row of one card again, or of all cards that `which` picks. */
function redraw(which) {
    for (const old of document.querySelectorAll(`.${MODULE_ID}-card${typeof which === 'string' ? `[data-card="${which}"]` : ''}`)) {
        const card = game.messages.get(old.dataset.card);
        if (!card) { old.remove(); continue; }
        if (typeof which === 'function' && !which(card)) continue;
        const key = old.contains(document.activeElement) ? document.activeElement.dataset.key : null;
        const section = followUp(card);
        old.replaceWith(section);
        if (key) section.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
    }
}

Hooks.on('dnd5e.renderChatMessage', (card, html) => {
    if (!setting('cards') || !card.isOwner || !card.isContentVisible) return;
    // An area can be removed from the spell's card and from its damage, not from each saving throw.
    const spell = !card.isRoll || card.type === 'damage' || card.flags?.dnd5e?.roll?.type === 'damage';
    if (!isAttack(card) && !(spell && card.getAssociatedActivity?.()?.target?.template?.type)) return;
    const section = followUp(card);
    (html.querySelector('.message-content') ?? html).append(section);
    // The card is drawn anew after each click. Once it has replaced the old one, the keyboard goes on from the same button.
    const key = focusedOn(card.id);
    if (key) setTimeout(() => {
        if (section.isConnected && document.activeElement === document.body) section.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
    }, 50);
});
Hooks.on('deleteChatMessage', card => unfolded.delete(card.id));

/** What changed since the rows were drawn: these creatures' effects, the areas on the map. */
const changed = { actors: new Set(), areas: false, timer: null };

function redrawSoon() {
    changed.timer ??= setTimeout(() => {
        const { actors, areas } = changed;
        Object.assign(changed, { actors: new Set(), areas: false, timer: null });
        // A long evening has hundreds of cards, so only those it concerns.
        redraw(card => (isAttack(card) ? actors.size > 0 && targetsOf(card).some(target => actors.has(actorOf(target)?.uuid)) : areas));
    }, 100);
}

for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) Hooks.on(hook, effect => {
    const actor = effect.parent?.documentName === 'Actor' ? effect.parent : effect.parent?.actor;
    if (actor) { changed.actors.add(actor.uuid); redrawSoon(); }
});
for (const hook of ['createRegion', 'updateRegion', 'deleteRegion', 'createMeasuredTemplate', 'updateMeasuredTemplate',
    'deleteMeasuredTemplate', 'canvasReady']) Hooks.on(hook, () => { changed.areas = true; redrawSoon(); });


// ── Areas ────────────────────────────────────────────────────────────────────────────────────────

/** Whether a token stands in an area: any of its squares' middles, so a dragon's tail counts too. */
function isInside(token, area) {
    const { x, y, width, height, elevation } = token.document;
    const [columns, rows] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
    const [w, h] = [width * canvas.grid.sizeX / columns, height * canvas.grid.sizeY / rows];
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
        const point = { x: x + (i + 0.5) * w, y: y + (j + 0.5) * h, elevation };
        // A Region in Foundry 14, a measured template before.
        if (area.testPoint ? area.testPoint(point) : area.object?.shape?.contains(point.x - area.x, point.y - area.y)) return true;
    }
    return false;
}

/** The card of a spell just cast. */
const cardOfSpell = activity => game.messages.contents.findLast(m => m.isAuthor && !m.isRoll && m.getAssociatedActivity?.()?.uuid === activity.uuid);

/** Remembers on new areas which card they belong to, for the button that removes them. */
function linkArea(activity, areas) {
    const card = areas?.length ? cardOfSpell(activity) : null;
    if (card) for (const area of areas) area.setFlag(MODULE_ID, 'card', card.id);
}

/** Targets everyone in a new area, less those the caster keeps safe. */
async function hitArea(activity, areas) {
    if (!setting('areas') || !AIMED.includes(activity.type) || !areas?.length || areas[0].parent !== canvas.scene) return;
    const affects = activity.target?.affects ?? {};
    if (['self', 'space', 'object'].includes(affects.type)) return;
    const caster = casterOf(activity.actor);
    const harmful = HARMFUL.includes(activity.type);
    let list = canvas.tokens.placeables.filter(token => token.actor && token.isVisible && areas.some(area => isInside(token, area)))
        .map(token => describe(token, caster));
    if (['enemy', 'ally'].includes(affects.type)) list = list.filter(entry => entry.side === affects.type);
    list = sortTargets(list, harmful);

    const { item, actor } = activity;
    // Whoever is chosen freely, or healed, needs no feature to be left out. Healing would reach the enemies too.
    const free = affects.choice || activity.type === 'heal';
    const shelter = free ? { id: 'choice', count: null, self: true } : shelterOf({
        features: harmful ? actor.items.map(i => i.system.identifier) : [],
        spell: item.type === 'spell', school: item.system.school, save: activity.type === 'save',
        level: areas[0].flags?.dnd5e?.spellLevel ?? item.system.level ?? 0,
        charisma: actor.system.abilities?.cha?.mod ?? 0
    });
    const ids = list.map(entry => entry.token.id);
    // "Up to six creatures": how many a free choice may take.
    const most = free ? Number(affects.count) || null : null;
    let safe = !shelter ? [] : harmful || !free
        ? safeAtFirst(list.map(({ token, side, self, distance }) => ({ id: token.id, side, self, distance })), shelter)
        : list.filter(entry => entry.side === 'enemy').map(entry => entry.token.id);
    if (most) safe.push(...ids.filter(id => !safe.includes(id)).slice(most));
    const apply = () => setTargets(ids.filter(id => !safe.includes(id)));
    apply();

    const others = list.filter(entry => entry.side !== 'enemy' && (shelter?.self || !entry.self));
    if (shelter && list.length && (others.length || shelter.id === 'choice')) {
        const build = () => listOf({
            title: shelter.feature
                ? t('TPICK.Shelter', { feature: actor.items.find(i => i.system.identifier === shelter.feature).name })
                : t('TPICK.Choice'),
            count: shelter.count ? `${safe.length} / ${shelter.count}` : most ? `${ids.length - safe.length} / ${most}` : '',
            remark: shelter.id === 'careful' ? t('TPICK.Cost') : '',
            rows: list.map(entry => {
                const id = entry.token.id;
                const hit = !safe.includes(id);
                return row(entry, {
                    // Marked is what the title and the count are about: who is kept safe, or who is affected.
                    picked: shelter.feature ? !hit : hit,
                    icon: shelter.feature ? 'fa-shield-halved' : undefined,
                    disabled: entry.self && !shelter.self,
                    notes: [t(hit ? 'TPICK.Hit' : 'TPICK.Safe'), ...notesOf(entry)],
                    onPick: () => {
                        if (!hit && most && ids.length - safe.length >= most) return ui.notifications.warn(t('TPICK.Full', { count: most }));
                        const next = hit && shelter.count && safe.length >= shelter.count ? null : hit ? [...safe, id] : safe.filter(i => i !== id);
                        if (!next) return ui.notifications.warn(t('TPICK.NoMoreSafe', { count: shelter.count }));
                        safe = next;
                        apply();
                        swap(dialog.element.querySelector(`.${MODULE_ID}`), build());
                    }
                });
            })
        });
        let dialog = null;
        await foundry.applications.api.DialogV2.wait({
            window: { title: item.name, icon: 'fa-solid fa-burst' },
            position: { width: 400 },
            content: `<p class="hint">${t('TPICK.AreaHint')}</p>`,
            buttons: [{ action: 'ok', label: t('TPICK.Ready'), icon: 'fa-solid fa-check', default: true }],
            render: (event, app) => {
                dialog = app;
                app.element.querySelector('.dialog-content').append(build());
                app.setPosition();
            },
            rejectClose: false
        });
    } else {
        const friends = harmful ? list.filter(entry => entry.side === 'ally').map(entry => entry.name) : [];
        if (friends.length) ui.notifications.warn(t('TPICK.FriendsInside', { names: friends.join(', ') }));
    }

    // The spell's card was written before the area was placed. Its damage button goes by it.
    const card = cardOfSpell(activity);
    if (!card) return;
    const data = { system: card.system?.targets ? { targets: [] } : {}, flags: { dnd5e: { targets: [] } } };
    updateMessage(data, ids.filter(id => !safe.includes(id)).map(id => canvas.tokens.get(id)).filter(Boolean));
    await card.update({
        ...(data.system.targets ? { 'system.targets': data.system.targets } : { 'flags.dnd5e.targets': data.flags.dnd5e.targets }),
        ...(helps(activity) ? { [`flags.${MODULE_ID}.apply`]: true } : {})
    });
}

// dnd5e 6 with Foundry 14, and the name of the same moment before that.
Hooks.on('dnd5e.postCreateMeasuredTemplate', (activity, areas) => {
    linkArea(activity, areas);
    hitArea(activity, areas);
});
Hooks.on('dnd5e.createActivityTemplate', (activity, areas) => {
    const documents = areas?.map(area => area.document ?? area);
    linkArea(activity, documents);
    hitArea(activity, documents);
});


// ── Keeping up with the map ──────────────────────────────────────────────────────────────────────

let timer = null;
const refresh = () => {
    if (!open.size || timer) return;
    timer = setTimeout(() => { timer = null; for (const app of open.keys()) draw(app); }, 100);
};
for (const hook of ['updateToken', 'createToken', 'deleteToken', 'sightRefresh', 'canvasReady']) Hooks.on(hook, refresh);
Hooks.on('targetToken', user => { if (user === game.user) refresh(); });

// dnd5e keeps hits and misses from players unless told otherwise, and then nobody but the GM knows
// whose damage to roll. This only changes what counts as unset: a choice the GM saved stays.
let ownDefault;
function showResults() {
    const visibility = game.settings.settings.get('dnd5e.attackRollVisibility');
    if (!visibility) return;
    ownDefault ??= visibility.default;
    visibility.default = setting('results') ? 'all' : ownDefault;
    // dnd5e's cards read a copy it made before.
    if (globalThis.dnd5e?.settings) dnd5e.settings.attackRollVisibility = game.settings.get('dnd5e', 'attackRollVisibility');
}
Hooks.once('setup', showResults);

Hooks.once('init', () => {
    const { BooleanField } = foundry.data.fields;
    const add = (key, scope, initial) => game.settings.register(MODULE_ID, key, {
        name: `TPICK.Setting.${key}`, hint: `TPICK.Setting.${key}Hint`, scope, config: true, type: new BooleanField({ initial }),
        ...(key === 'results' ? { onChange: showResults } : {})
    });
    add('strict', 'world', false);
    add('effects', 'world', true);
    add('statuses', 'world', true);
    add('results', 'world', true);
    add('enabled', 'user', true);
    add('cards', 'user', true);
    add('always', 'user', true);
    add('areas', 'user', true);
});
