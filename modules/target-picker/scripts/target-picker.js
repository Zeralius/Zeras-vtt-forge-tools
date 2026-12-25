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


// ── What Foundry and dnd5e know ──────────────────────────────────────────────────────────────────

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const setting = key => game.settings.get(MODULE_ID, key);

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
    const list = canvas.tokens.placeables.filter(token => token.actor && (token.isVisible || token.isTargeted)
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

/** What there is to know about a token besides its name. */
function notesOf({ token, distance, state, self, dead }) {
    const notes = [self ? t('TPICK.You') : distance == null ? '' : `${distance} ${canvas.scene.grid.units}`.trim()];
    if (dead) notes.push(t('TPICK.Dead'));
    else if (state !== 'in') notes.push(t(state === 'long' ? 'TPICK.Long' : 'TPICK.Out'));
    if (token.document.hidden) notes.push(t('TPICK.Hidden'));
    return notes.filter(Boolean);
}

function row(entry, { picked, key = entry.token?.id, notes = notesOf(entry), disabled = false, icon = 'fa-bullseye', onPick }) {
    const { token, name, side, state, dead } = entry;
    const button = make('button', { type: 'button', className: `${side} ${state}${dead ? ' dead' : ''}`, disabled, title: name });
    button.dataset.key = key;
    button.ariaPressed = String(picked);

    const src = token?.document.texture.src ?? CONST.DEFAULT_TOKEN;
    const video = foundry.helpers.media.VideoHelper.hasVideoExtension(src);
    const text = make('span', {});
    text.append(make('b', { textContent: name }), make('small', { textContent: notes.join(' · ') }));
    button.append(video ? make('video', { src }) : make('img', { src, alt: '' }), text);
    if (picked) button.append(make('i', { className: `fa-solid ${icon}`, inert: true }));
    button.ariaLabel = [name, t(`TPICK.Side.${side}`), ...notes].join(', ');

    button.addEventListener('click', event => { event.preventDefault(); onPick(); });
    // Three bandits look the same in a list, so the one under the mouse lights up on the map.
    const hover = on => {
        if (token && !token.destroyed && token.isVisible) token[on ? '_onHoverIn' : '_onHoverOut'](new PointerEvent('pointerover'), { hoverOutOthers: on });
    };
    button.addEventListener('pointerenter', () => hover(true));
    button.addEventListener('pointerleave', () => hover(false));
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
    for (const token of [...game.user.targets]) if (!ids.includes(token.id)) token.setTarget(false, { releaseOthers: false });
    for (const id of ids) {
        const token = canvas.tokens.get(id);
        if (token && !game.user.targets.has(token)) token.setTarget(true, { releaseOthers: false });
    }
}

/** The list of everyone in reach, for one dialog. */
function targetList(app, activity) {
    const mode = app.element.querySelector('[name="attackMode"]')?.value ?? app.config?.attackMode ?? '';
    const list = candidates(activity, mode);
    if (!list.length) return null;
    const limit = limitOf(activity);
    const range = rangeOf(activity, mode);
    const targets = [...game.user.targets].map(token => token.id);
    const volley = activity.type === 'attack' ? volleyOf(app.config, app.message) : null;
    const title = volley && volley.shots.length < volley.total
        ? t('TPICK.Attack', { n: volley.shots.length + 1, total: volley.total })
        : t(targets.length ? 'TPICK.Target' : 'TPICK.PickOne');
    const reach = range && `${[range.value, range.long].filter(Boolean).join('/')} ${canvas.scene.grid.units}`;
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
        const list = [...game.user.targets].filter(token => token.actor).map(token => ({ id: token.id, ...describe(token, caster, range) }));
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
    const volley = rolls.length ? volleyOf(config, message) : null;
    if (volley && volley.shots.length < volley.total) rolling.set(config.subject, { volley, token: targets?.[0]?.token ?? null });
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
    updateMessage(message.data);
    if (helps(activity)) foundry.utils.setProperty(message.data, `flags.${MODULE_ID}.apply`, true);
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
    const tray = customElements.get('effect-application');
    if (!effect || !tray) return;
    // dnd5e's own "Apply" button, without the button: it also ties the effect to concentration.
    const element = new tray();
    element.chatMessage = card;
    for (const target of card.system?.targets ?? card.flags?.dnd5e?.targets ?? []) {
        const document = await fromUuid(target.token ?? target.actor ?? target.uuid);
        const actor = document?.actor ?? document;
        if (actor?.isOwner) await element._applyEffectToActor(effect, actor);
    }
}

Hooks.on('createChatMessage', card => { if (card.flags?.[MODULE_ID]?.apply) applyEffect(card); });
Hooks.on('updateChatMessage', (card, changes) => { if (changes.flags?.[MODULE_ID]?.apply) applyEffect(card); });


// ── Several attacks from one spell ───────────────────────────────────────────────────────────────

// Eldritch Blast and Scorching Ray: dnd5e rolls one attack and leaves the rest to the card's button.
// Here the next attack's dialog follows the last one, each with a target of its own. Closing one
// stops; the button on the card goes on from there.

/** Per spell card: { total, shots: [{ token, total, critical, fumble, done }] }. */
const volleys = new Map();
/** The attack of a volley being rolled right now, by its activity. */
const rolling = new WeakMap();

/** The id of the spell card a roll belongs to. */
const originOf = (config, message) => message?.data?.system?.origin
    ?? message?.data?.flags?.dnd5e?.originatingMessage ?? message?.data?.['flags.dnd5e.originatingMessage']
    ?? config?.event?.target?.closest?.('[data-message-id]')?.dataset.messageId;

const volleyOf = (config, message) => volleys.get(originOf(config, message)) ?? null;

Hooks.on('dnd5e.postUseActivity', (activity, usage, results) => {
    if (!setting('enabled') || activity.type !== 'attack' || !results.message?.id) return;
    const details = activity.actor.system.details ?? {};
    const total = attacksOf(activity.item.system.identifier, {
        level: Number(details.level || activity.actor.system.attributes?.spell?.level || details.cr) || 1,
        scaling: Number(usage.scaling) || 0
    });
    if (total > 1) volleys.set(results.message.id, { id: results.message.id, total, shots: [] });
});

Hooks.on('dnd5e.postRollAttack', (rolls, { subject }) => {
    const shot = rolling.get(subject);
    if (!shot) return;
    rolling.delete(subject);
    const { volley, token } = shot;
    volley.shots.push({ token, name: token ? nameOf(token) : t('TPICK.Nobody'), total: rolls[0].total, critical: rolls[0].isCritical, fumble: rolls[0].isFumble, done: false });
    if (volley.shots.length >= volley.total) return;
    subject.rollAttack({}, {}, { data: { system: { origin: volley.id }, 'flags.dnd5e.originatingMessage': volley.id } });
});

/** Damage dialogs of a volley: which of its attacks the damage is for. */
const damaging = new WeakMap();

function aim(config, volley, index) {
    const shot = volley.shots[index];
    damaging.set(config, { volley, index });
    setTargets(shot.token && !shot.token.destroyed ? [shot.token.id] : []);
    // dnd5e goes by the last attack rolled, which may be another one than this.
    config.isCritical = shot.critical;
    for (const roll of config.rolls ?? []) (roll.options ??= {}).isCritical = shot.critical;
}

Hooks.on('dnd5e.preRollDamage', (config, dialog, message) => {
    if (!setting('enabled') || config.subject?.type !== 'attack') return;
    const volley = volleyOf(config, message);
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
            ...(shot.token && !shot.token.destroyed ? describe(shot.token, casterOf(app.config.subject.actor)) : { name: shot.name, side: 'neutral' }),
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
    const chosen = damaging.get(config);
    if (!chosen || !rolls.length) return;
    const shot = chosen.volley.shots[chosen.index];
    shot.done = true;
    updateMessage(message.data, shot.token && !shot.token.destroyed ? [shot.token] : []);
});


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
    const shelter = shelterOf({
        features: harmful ? actor.items.map(i => i.system.identifier) : [],
        spell: item.type === 'spell', school: item.system.school, save: activity.type === 'save',
        level: areas[0].flags?.dnd5e?.spellLevel ?? item.system.level ?? 0,
        charisma: actor.system.abilities?.cha?.mod ?? 0
    }) ?? (affects.choice ? { id: 'choice', count: null, self: true } : null);
    const ids = list.map(entry => entry.token.id);
    let safe = !shelter ? [] : harmful || shelter.id !== 'choice'
        ? safeAtFirst(list.map(({ token, side, self, distance }) => ({ id: token.id, side, self, distance })), shelter)
        : list.filter(entry => entry.side === 'enemy').map(entry => entry.token.id);
    const apply = () => setTargets(ids.filter(id => !safe.includes(id)));
    apply();

    const others = list.filter(entry => entry.side !== 'enemy' && (shelter?.self || !entry.self));
    if (shelter && list.length && (others.length || shelter.id === 'choice')) {
        const build = () => listOf({
            title: shelter.feature
                ? t('TPICK.Shelter', { feature: actor.items.find(i => i.system.identifier === shelter.feature).name })
                : t('TPICK.Choice'),
            count: shelter.count ? `${safe.length} / ${shelter.count}` : '',
            remark: shelter.id === 'careful' ? t('TPICK.Cost') : '',
            rows: list.map(entry => {
                const id = entry.token.id;
                const hit = !safe.includes(id);
                return row(entry, {
                    picked: hit,
                    disabled: entry.self && !shelter.self,
                    notes: [...notesOf(entry), t(hit ? 'TPICK.Hit' : 'TPICK.Safe')],
                    onPick: () => {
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
    const card = game.messages.contents.findLast(m => m.isAuthor && m.getAssociatedActivity?.()?.uuid === activity.uuid
        && !m.isRoll);
    if (!card) return;
    const data = { system: card.system?.targets ? { targets: [] } : {}, flags: { dnd5e: { targets: [] } } };
    updateMessage(data, ids.filter(id => !safe.includes(id)).map(id => canvas.tokens.get(id)).filter(Boolean));
    await card.update({
        ...(data.system.targets ? { 'system.targets': data.system.targets } : { 'flags.dnd5e.targets': data.flags.dnd5e.targets }),
        ...(helps(activity) ? { [`flags.${MODULE_ID}.apply`]: true } : {})
    });
}

// dnd5e 6 with Foundry 14, and the name of the same moment before that.
Hooks.on('dnd5e.postCreateMeasuredTemplate', (activity, areas) => { hitArea(activity, areas); });
Hooks.on('dnd5e.createActivityTemplate', (activity, areas) => { hitArea(activity, areas?.map(area => area.document ?? area)); });


// ── Keeping up with the map ──────────────────────────────────────────────────────────────────────

let timer = null;
const refresh = () => {
    if (!open.size || timer) return;
    timer = setTimeout(() => { timer = null; for (const app of open.keys()) draw(app); }, 100);
};
for (const hook of ['updateToken', 'createToken', 'deleteToken', 'sightRefresh', 'canvasReady']) Hooks.on(hook, refresh);
Hooks.on('targetToken', user => { if (user === game.user) refresh(); });

Hooks.once('init', () => {
    const { BooleanField } = foundry.data.fields;
    const add = (key, scope, initial) => game.settings.register(MODULE_ID, key, {
        name: `TPICK.Setting.${key}`, hint: `TPICK.Setting.${key}Hint`, scope, config: true, type: new BooleanField({ initial })
    });
    add('strict', 'world', false);
    add('effects', 'world', true);
    add('enabled', 'user', true);
    add('always', 'user', true);
    add('areas', 'user', true);
});
