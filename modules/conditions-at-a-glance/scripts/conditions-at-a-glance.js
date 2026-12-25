const MODULE_ID = 'conditions-at-a-glance';

// Conditions at a Glance puts conditions and spell effects on a creature from a token HUD button
// and says, in plain words, what they do to its rolls: the part a table rolling physical dice
// forgets, because Foundry's automation only touches rolls made in Foundry. In combat it posts
// that list at the start of each creature's turn, with buttons for repeat saves ("Wis DC 15 at the
// end of each turn ends it"), and the combat tracker shows it on hover.
//
// What we store: nothing of our own but flags on the effects themselves.
//   flags[MODULE_ID].key   one of SPELLS, for effects this module made from a spell
//   flags[MODULE_ID].rule  the GM's own words for an effect, replacing ours
//   flags[MODULE_ID].by    who it comes from, typed in by hand; a spell's own effect knows its caster
//   flags[MODULE_ID].save  { ability, dc, when: 'start' | 'end' }, a repeat save that ends it


// ── Rules data ───────────────────────────────────────────────────────────────────────────────────

/** Conditions we have a line for, in the order the window lists them. */
export const CONDITIONS = ['blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated',
    'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious',
    'exhaustion', 'surprised', 'dodging', 'concentrating'];

/** Conditions whose rules changed between the 2014 and 2024 rules, so they have a legacy line too. */
const HAS_LEGACY = new Set(['grappled', 'incapacitated', 'invisible', 'stunned', 'surprised', 'concentrating']);

/** A status left out when another one is present whose line already says it. */
const IMPLIED_BY = {
    incapacitated: ['paralyzed', 'petrified', 'stunned', 'unconscious'],
    prone: ['unconscious']
};

/** Not offered in the window: concentration comes from casting, not from the GM. */
const NOT_ADDABLE = new Set(['concentrating']);

const ATTACK_KINDS = ['mwak', 'rwak', 'msak', 'rsak'];
const attackBonus = value => ATTACK_KINDS.map(kind => ({ key: `system.bonuses.${kind}.attack`, value }));

/**
 * Spells the window can put on a creature. `changes` are the dnd5e bonuses, so rolls made in
 * Foundry get them too; `rounds` is the spell's duration, used when the GM gives none; `names`
 * are the English names, so a spell's own effect called "Bless" is recognised in any language.
 */
export const SPELLS = {
    bless: { img: 'icons/magic/holy/prayer-hands-glowing-yellow.webp', rounds: 10, names: ['Bless'],
        changes: [...attackBonus('+1d4'), { key: 'system.bonuses.abilities.save', value: '+1d4' }] },
    bane: { img: 'icons/magic/unholy/energy-smoke-pink.webp', rounds: 10, names: ['Bane'],
        changes: [...attackBonus('-1d4'), { key: 'system.bonuses.abilities.save', value: '-1d4' }] },
    guidance: { img: 'icons/magic/control/buff-luck-fortune-gold.webp', rounds: 10, names: ['Guidance'], legacyRule: true,
        // The 2024 spell helps one chosen skill only, which a bonus to every check would get wrong.
        legacyChanges: [{ key: 'system.bonuses.abilities.check', value: '+1d4' }] },
    resistance: { img: 'icons/magic/defensive/shield-barrier-blue.webp', rounds: 10, names: ['Resistance'], legacyRule: true,
        legacyChanges: [{ key: 'system.bonuses.abilities.save', value: '+1d4' }] },
    shieldOfFaith: { img: 'icons/magic/holy/barrier-shield-winged-blue.webp', rounds: 100, names: ['Shield of Faith'],
        changes: [{ key: 'system.attributes.ac.bonus', value: '+2' }] },
    haste: { img: 'icons/magic/movement/trail-streak-zigzag-yellow.webp', rounds: 10, names: ['Haste'],
        changes: [{ key: 'system.attributes.ac.bonus', value: '+2' }, { key: 'system.abilities.dex.save.roll.mode', value: 1 }] },
    slow: { img: 'icons/magic/time/hourglass-tilted-gray.webp', rounds: 10, names: ['Slow'], save: { ability: 'wis', when: 'end' },
        changes: [{ key: 'system.attributes.ac.bonus', value: '-2' }, { key: 'system.abilities.dex.bonuses.save', value: '-2' }] },
    faerieFire: { img: 'icons/magic/light/beam-rays-green.webp', rounds: 10, names: ['Faerie Fire'] },
    hex: { img: 'icons/magic/perception/eye-ringed-glow-angry-red.webp', rounds: 600, names: ['Hex', 'Hexed'] },
    huntersMark: { img: 'icons/magic/perception/eye-slit-orange.webp', rounds: 600, names: ["Hunter's Mark", 'Hunters Mark', 'Zeichen des Jägers'], legacyRule: true },
    bestowCurse: { img: 'icons/magic/unholy/hand-claw-fog-green.webp', rounds: 10, names: ['Bestow Curse'] },
    heroism: { img: 'icons/magic/life/heart-area-circle-red-green.webp', rounds: 10, names: ['Heroism'] }
};

const ABILITY_IDS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────
//
// A "line" is what the module says about an effect, kept unlocalised until it's shown:
//   { text }               the GM's own words
//   { i18n, data }         a lang key; a data value may itself be { i18n, ability, skill } or { list }

/** A name reduced to letters and digits, so "Hunter's Mark", "hunters mark" and "Hunters-Mark" match. */
export function normalizeName(name) {
    return String(name ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '');
}

/** A bonus as it reads at the table: "+1d4", "−2". Empty for nothing. */
export function signed(value) {
    const s = String(value ?? '').trim();
    if (!s || s === '0') return '';
    if (/^[+]/.test(s)) return s;
    if (/^[-−]/.test(s)) return `−${s.slice(1).trim()}`;
    return `+${s}`;
}

/** dnd5e 6 renamed its roll bonuses; both spellings read as the older one here. */
export function classicKey(key) {
    return String(key ?? '')
        .replace(/^system\.rolls\.(attack|damage)\.(\w+)\.bonus$/, 'system.bonuses.$2.$1')
        .replace(/^system\.rolls\.ability\.(\w+)\.bonus$/, 'system.bonuses.abilities.$1')
        .replace(/^system\.abilities\.(\w+)\.(check|save)\.roll\.bonus$/, 'system.abilities.$1.bonuses.$2')
        .replace(/^system\.skills\.(\w+)\.roll\.bonus$/, 'system.skills.$1.bonuses.check')
        .replace(/^system\.attributes\.init\.roll\.bonus$/, 'system.attributes.init.bonus');
}

/** Whether a change adds to its key (V13 mode 2, V14 type "add"). Others we don't describe. */
function isAdd(change) {
    const t = change?.type ?? change?.mode;
    return t === undefined || t === 'add' || t === 2;
}

/** Attack kinds as few words as possible: all four are "attack rolls", melee and ranged weapon "weapon attacks". */
function attackTargets(kinds) {
    if (ATTACK_KINDS.every(k => kinds.has(k))) return ['attacks'];
    const out = [];
    const rest = new Set(kinds);
    for (const [a, b, name] of [['mwak', 'rwak', 'weaponAttacks'], ['msak', 'rsak', 'spellAttacks']]) {
        if (rest.has(a) && rest.has(b)) { out.push(name); rest.delete(a); rest.delete(b); }
    }
    return [...out, ...ATTACK_KINDS.filter(k => rest.has(k))];
}

/**
 * What an effect's changes do to rolls, for effects we have no words of our own for: dnd5e's roll
 * bonuses, AC and advantage modes. Anything else is left out, since it isn't about rolls.
 */
export function describeChanges(changes) {
    const lines = [];
    const attacks = new Map();
    const bonus = (value, target) => ({ i18n: 'CAG.Change.bonus', data: { value, target } });
    const mode = (value, target) => {
        const n = Number(value);
        if (!n) return null;
        return { i18n: n > 0 ? 'CAG.Change.advantage' : 'CAG.Change.disadvantage', data: { target } };
    };

    for (const change of changes ?? []) {
        const key = classicKey(change?.key);
        let m;
        if ((m = key.match(/^system\.(?:abilities\.(\w+)\.(check|save)|skills\.(\w+)|attributes\.init)\.roll\.mode$/))) {
            const target = m[3] ? { i18n: 'CAG.Target.skillNamed', skill: m[3] }
                : m[1] ? { i18n: m[2] === 'save' ? 'CAG.Target.abilitySave' : 'CAG.Target.abilityCheck', ability: m[1] }
                    : { i18n: 'CAG.Target.init' };
            const line = mode(change.value, target);
            if (line) lines.push(line);
            continue;
        }
        if (!isAdd(change)) continue;
        const value = signed(change.value);
        if (!value) continue;
        if ((m = key.match(/^system\.bonuses\.(mwak|rwak|msak|rsak)\.(attack|damage)$/))) {
            if (m[2] === 'damage') { lines.push(bonus(value, { i18n: 'CAG.Target.damage' })); continue; }
            if (!attacks.has(value)) attacks.set(value, new Set());
            attacks.get(value).add(m[1]);
        } else if ((m = key.match(/^system\.bonuses\.abilities\.(check|save|skill)$/))) {
            lines.push(bonus(value, { i18n: `CAG.Target.${m[1]}` }));
        } else if ((m = key.match(/^system\.abilities\.(\w+)\.bonuses\.(check|save)$/))) {
            lines.push(bonus(value, { i18n: m[2] === 'save' ? 'CAG.Target.abilitySave' : 'CAG.Target.abilityCheck', ability: m[1] }));
        } else if ((m = key.match(/^system\.skills\.(\w+)\.bonuses\.check$/))) {
            lines.push(bonus(value, { i18n: 'CAG.Target.skillNamed', skill: m[1] }));
        } else if (key === 'system.attributes.ac.bonus') {
            lines.push(bonus(value, { i18n: 'CAG.Target.ac' }));
        } else if (key === 'system.attributes.init.bonus') {
            lines.push(bonus(value, { i18n: 'CAG.Target.init' }));
        }
    }

    // A dedupe of the damage lines, since every attack kind carries its own.
    const unique = [];
    const seen = new Set();
    for (const line of lines) {
        const id = JSON.stringify(line);
        if (!seen.has(id)) { seen.add(id); unique.push(line); }
    }
    const attackLines = [...attacks].flatMap(([value, kinds]) =>
        attackTargets(kinds).map(t => bonus(value, { i18n: `CAG.Target.${t}` })));
    return [...attackLines, ...unique];
}

/** The line for one condition. Exhaustion needs its level; `step` is dnd5e's reduction per level. */
export function conditionLine(status, { legacy = false, exhaustion = 0, step = { rolls: 2, speed: 5 } } = {}) {
    if (status === 'exhaustion') {
        const level = Math.max(0, Math.min(6, Math.trunc(Number(exhaustion) || 0)));
        if (!level) return null;
        if (legacy) {
            const list = Array.from({ length: level }, (_, i) => `CAG.Rule.exhaustionLegacy${i + 1}`);
            return { i18n: 'CAG.Rule.exhaustionLegacy', data: { level, effects: { list } } };
        }
        if (level === 6) return { i18n: 'CAG.Rule.exhaustionDead' };
        const speed = level * (step?.speed ?? 5);
        return { i18n: 'CAG.Rule.exhaustion', data: { level, penalty: level * (step?.rolls ?? 2), speed, meters: { number: speed * 0.3 } } };
    }
    if (!CONDITIONS.includes(status)) return null;
    return { i18n: `CAG.Rule.${status}${legacy && HAS_LEGACY.has(status) ? 'Legacy' : ''}` };
}

/** The line for one of our spells. */
export function spellLine(key, legacy = false) {
    return { i18n: `CAG.Spell.${key}.Rule${legacy && SPELLS[key]?.legacyRule ? 'Legacy' : ''}` };
}

/** A repeat save as stored, or null if it isn't a usable one. */
export function validSave(save) {
    if (!save || !ABILITY_IDS.includes(save.ability)) return null;
    const dc = Math.trunc(Number(save.dc));
    if (!(dc > 0)) return null;
    return { ability: save.ability, dc, when: save.when === 'start' ? 'start' : 'end' };
}

/** Which of our spells an effect's name is, from the English names and any localised ones given. */
export function spellNameIndex(extraNames = {}) {
    const index = {};
    for (const [key, spell] of Object.entries(SPELLS)) {
        for (const name of [...spell.names, ...(extraNames[key] ?? [])]) {
            const n = normalizeName(name);
            if (n) index[n] ??= key;
        }
    }
    return index;
}

/**
 * Everything a creature has, as lines. `effects` are plain objects:
 *   { id, name, img, statuses: string[], changes, flags: our flags, ... }
 * Each entry keeps the effect's fields and gets `lines` and `save`. An effect we have nothing to
 * say about gets no lines; it is still listed, so the table sees it's there. `covered` marks one
 * that says nothing because another line already does (Prone while Unconscious).
 */
export function summarize(effects, { legacy = false, exhaustion = 0, step, spellNames = spellNameIndex() } = {}) {
    const present = new Set((effects ?? []).flatMap(e => e.statuses ?? []));
    const described = new Set();
    return (effects ?? []).map(effect => {
        const flags = effect.flags ?? {};
        const lines = [];
        let covered = false;
        const spell = SPELLS[flags.key] ? flags.key : spellNames[normalizeName(effect.name)];
        if (typeof flags.rule === 'string' && flags.rule.trim()) {
            lines.push({ text: flags.rule.trim() });
        } else if (spell) {
            lines.push(spellLine(spell, legacy));
        } else {
            for (const status of effect.statuses ?? []) {
                if (described.has(status)) { covered = true; continue; }
                if (IMPLIED_BY[status]?.some(other => present.has(other))) { covered = true; continue; }
                const line = conditionLine(status, { legacy, exhaustion, step });
                if (!line) continue;
                described.add(status);
                lines.push(line);
            }
            if (!lines.length) lines.push(...describeChanges(effect.changes));
        }
        return { ...effect, spell: spell ?? null, lines, covered: covered && !lines.length, save: validSave(flags.save) };
    });
}

/** Whether combat moved on to a later turn, rather than back or nowhere (a GM undoing a turn). */
export function movedForward(previous, current) {
    if (!current || current.round == null) return false;
    if (!previous || previous.round == null) return true;
    if (current.round !== previous.round) return current.round > previous.round;
    if ((current.turn ?? 0) !== (previous.turn ?? 0)) return (current.turn ?? 0) > (previous.turn ?? 0);
    // The same place in the order with someone else in it: the creature whose turn it was is gone.
    return !!previous.combatantId && !!current.combatantId && previous.combatantId !== current.combatantId;
}

/** What marks a card as posted: by creature, since places in the order shift when one is removed. */
export const cardKey = (round, combatantId, phase) => `${round}.${combatantId}.${phase}`;

/** The posted marks worth keeping: this round's and the last one's, for a GM who steps back. */
export function recentCards(keys, round) {
    return [...new Set(keys)].filter(key => Number.parseInt(key) >= round - 1);
}

/**
 * Whether an effect is something a creature picked up and may have forgotten, not part of who it is.
 * Traits and items have effects too, without an end, a condition or a caster.
 */
export function isLeftover({ statuses = [], temporary = false, ours = false, origin = null, actorUuid = '' }) {
    if (statuses.length || temporary || ours) return true;
    return Boolean(origin) && origin !== actorUuid && !origin.startsWith(`${actorUuid}.`);
}

/** The list for the whole world, cut down to one part of it. Entries know { party, here, fought }. */
export function inScope(entries, scope) {
    const part = { party: 'party', scene: 'here', fight: 'fought' }[scope];
    return part ? entries.filter(entry => entry[part]) : entries;
}

/** Dice in a bonus as the language writes them: "+1d4" is "+1W4" in German. */
export function diceText(value, letter = 'd') {
    return String(value).replace(/(\d*)d(?=\d)/gi, `$1${letter}`);
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

const isV14 = () => (game.release?.generation ?? 13) >= 14;
const t = (key, data) => data ? game.i18n.format(key, data) : game.i18n.localize(key);
const esc = s => foundry.utils.escapeHTML(String(s ?? ''));

function legacyRules() {
    try { return game.settings.get('dnd5e', 'rulesVersion') === 'legacy'; } catch { return false; }
}

function abilityLabel(id) {
    const label = CONFIG.DND5E?.abilities?.[id]?.label;
    return label ? game.i18n.localize(label) : String(id ?? '').toUpperCase();
}

function skillLabel(id) {
    const label = CONFIG.DND5E?.skills?.[id]?.label;
    return label ? game.i18n.localize(label) : String(id ?? '');
}

function valueText(value) {
    if (value && typeof value === 'object') {
        if ('number' in value) return new Intl.NumberFormat(game.i18n.lang, { maximumFractionDigits: 1 }).format(value.number);
        if (Array.isArray(value.list)) return value.list.map(k => game.i18n.localize(k)).join('; ');
        if (value.i18n) return t(value.i18n, { ability: abilityLabel(value.ability), skill: skillLabel(value.skill) });
    }
    return typeof value === 'string' ? diceText(value, t('CAG.Die')) : value;
}

/** A line as the reader sees it. */
function lineText(line) {
    if (line.text) return line.text;
    const data = {};
    for (const [k, v] of Object.entries(line.data ?? {})) data[k] = valueText(v);
    return t(line.i18n, data);
}

/** All of an effect's lines in one go; bonuses, which are no full sentences, get a comma between. */
const linesText = lines => lines.map(lineText).reduce((all, line) => all ? `${all}${/[.!?]$/.test(all) ? '' : ','} ${line}` : line, '');

let spellNamesCache = null;
function spellNames() {
    spellNamesCache ??= spellNameIndex(Object.fromEntries(Object.keys(SPELLS)
        .map(key => [key, [game.i18n.localize(`CAG.Spell.${key}.Name`)]])));
    return spellNamesCache;
}

function actorOf(effect) {
    if (effect?.actor) return effect.actor;
    const parent = effect?.parent;
    return parent?.documentName === 'Actor' ? parent : parent?.actor ?? null;
}

/** Time left on an effect, if it has a duration that's counting down. */
function remainingLabel(effect) {
    const d = effect.duration;
    if (!d || !Number.isFinite(d.remaining) || d.remaining <= 0) return '';
    return d.label ? t('CAG.Remaining', { time: d.label }) : '';
}

/**
 * Who an effect comes from: what the GM typed in, or the creature whose spell or attack it is. Not
 * said when it's the creature itself, and players don't learn of a creature hidden from them.
 */
function giverOf(effect, { all = game.user.isGM } = {}) {
    const typed = effect.flags?.[MODULE_ID]?.by;
    if (typed) return typed;
    const source = effect.origin ? fromUuidSync(effect.origin, { strict: false }) : null;
    const giver = source?.documentName === 'Actor' ? source : source?.actor ?? (source?.parent?.documentName === 'Actor' ? source.parent : source?.parent?.actor);
    if (!giver?.uuid || giver.uuid === actorOf(effect)?.uuid) return '';
    const tokens = giver.token ? [giver.token] : giver.getActiveTokens?.(false, true) ?? [];
    if (!all && tokens.length && tokens.every(token => token.hidden)) return '';
    return tokens[0]?.name ?? giver.prototypeToken?.name ?? giver.name;
}

/** Time left and who it's from, for behind an effect's name. */
const metaText = ({ remaining, by }) => [remaining, by ? t('CAG.By', { name: by }) : ''].filter(Boolean).join(' · ');

/** What a condition means in one plain sentence, for people new to the rules. */
const plainText = statuses => statuses.filter(id => CONDITIONS.includes(id)).map(id => t(`CAG.Plain.${id}`)).join(' ');
const plainHint = text => (text ? ` data-tooltip-text="${esc(text)}" aria-description="${esc(text)}"` : '');

/**
 * The effects worth telling the table about: conditions and anything with a duration, plus every
 * one of ours and an AC adjustment made with HP & AC in Bar, which has no end of its own and is
 * easily forgotten. Effects that are switched off, suppressed or expired are left out.
 */
function relevantEffects(actor) {
    const out = [];
    const seen = new Set();
    for (const effect of actor?.appliedEffects ?? []) {
        if (seen.has(effect.uuid)) continue;
        seen.add(effect.uuid);
        if (effect.disabled || effect.isSuppressed || effect.duration?.expired) continue;
        // V14 no longer counts a condition without a duration as temporary, so statuses count too.
        if (!effect.isTemporary && !effect.statuses?.size && !effect.flags?.[MODULE_ID]
            && !effect.flags?.['hp-in-bar']?.acAdjustment) continue;
        out.push(effect);
    }
    return out;
}

/** A creature's effects with what they do, ready to show. */
function summaryFor(actor, { all = game.user.isGM } = {}) {
    const reduction = CONFIG.DND5E?.conditionTypes?.exhaustion?.reduction;
    const effects = relevantEffects(actor).map(effect => ({
        id: effect.id,
        uuid: effect.uuid,
        name: effect.name,
        img: effect.img,
        statuses: [...(effect.statuses ?? [])],
        changes: effect.changes ?? effect.system?.changes ?? [],
        flags: effect.flags?.[MODULE_ID] ?? {},
        remaining: remainingLabel(effect),
        by: giverOf(effect, { all }),
        own: effect.parent === actor
    }));
    return summarize(effects, {
        legacy: legacyRules(),
        exhaustion: actor.system?.attributes?.exhaustion ?? 0,
        step: reduction ? { rolls: reduction.rolls ?? 2, speed: reduction.speed ?? 5 } : undefined,
        spellNames: spellNames()
    });
}

function saveText(save) {
    return t('CAG.SaveLabel', { ability: abilityLabel(save.ability), dc: save.dc, when: t(save.when === 'start' ? 'CAG.AtStart' : 'CAG.AtEnd') });
}

/** Whether this user gets the reminders for a creature, per the world's setting. */
function canSee(actor, { hidden = false } = {}) {
    if (game.user.isGM) return true;
    if (hidden || !actor) return false;
    const audience = game.settings.get(MODULE_ID, 'audience');
    if (audience === 'everyone') return true;
    if (audience === 'owners') return actor.isOwner;
    return false;
}

/** Who a card goes to: an empty list is everyone. */
function recipients(actor, hidden) {
    const gms = game.users.filter(u => u.isGM).map(u => u.id);
    if (hidden) return gms;
    const audience = game.settings.get(MODULE_ID, 'audience');
    if (audience === 'everyone') return [];
    if (audience === 'gm') return gms;
    const owners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, 'OWNER')).map(u => u.id);
    return [...new Set([...gms, ...owners])];
}

function durationData(rounds) {
    if (isV14()) return { value: rounds, units: 'rounds', expiry: 'turnStart' };
    return { rounds };
}

/** Repeat save and duration from the window's options, as an update to an effect. */
function optionsUpdate({ rounds, save, by }) {
    const update = {};
    if (rounds) {
        for (const [k, v] of Object.entries(durationData(rounds))) update[`duration.${k}`] = v;
        // The duration counts from now, not from when the effect was first put on.
        if (isV14()) {
            const start = getDocumentClass('ActiveEffect').getEffectStart?.();
            if (start) update.start = start;
        } else if (game.combat?.started) {
            update['duration.combat'] = game.combat.id;
            update['duration.startRound'] = game.combat.round;
            update['duration.startTurn'] = game.combat.turn ?? 0;
        }
    }
    if (save) update[`flags.${MODULE_ID}.save`] = save;
    if (by) update[`flags.${MODULE_ID}.by`] = by;
    return update;
}

function changesData(changes) {
    if (!changes?.length) return {};
    if (isV14()) return { system: { changes: changes.map(c => ({ key: c.key, type: 'add', value: String(c.value) })) } };
    return { changes: changes.map(c => ({ key: c.key, mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: String(c.value) })) };
}

function showIconData() {
    const always = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
    return always === undefined ? {} : { showIcon: always };
}

/**
 * The effect that is this condition itself, found the way core's toggleStatusEffect finds it: by
 * the status's own id, or an effect with this status alone. Not Stunned for Incapacitated (Stunned
 * carries it too), and not a spell's effect that happens to apply the condition.
 */
function conditionEffect(actor, status) {
    const id = CONFIG.statusEffects?.[status]?._id;
    if (id) return actor.effects.get(id) ?? null;
    return actor.effects.find(e => e.statuses?.size === 1 && e.statuses.has(status)) ?? null;
}

async function addCondition(actor, status, options) {
    const existing = conditionEffect(actor, status);
    if (existing && status !== 'exhaustion') {
        // Clicking a condition the creature already has takes it off, like the token HUD.
        if (!options.rounds && !options.save && !options.by) return existing.delete();
        return existing.update(optionsUpdate(options));
    }
    const created = await actor.toggleStatusEffect(status, { active: true });
    const effect = created instanceof foundry.abstract.Document ? created : conditionEffect(actor, status);
    const update = optionsUpdate(options);
    if (effect && !foundry.utils.isEmpty(update)) await effect.update(update);
}

async function changeExhaustion(actor, delta) {
    const level = Number(actor.system?.attributes?.exhaustion) || 0;
    const target = Math.max(0, Math.min(6, level + delta));
    if (target === level) return;
    // dnd5e 6 keeps the level on the exhaustion effect and takes changes through
    // toggleStatusEffect; before that, the actor's own field was the place.
    if (foundry.utils.isNewerVersion(game.system.version, '5.99')) {
        return actor.toggleStatusEffect('exhaustion', { levels: target - level });
    }
    return actor.update({ 'system.attributes.exhaustion': target });
}

/** Removes an effect; exhaustion has levels to take off instead. */
const takeOff = (actor, effect) => (effect.statuses?.has('exhaustion') ? changeExhaustion(actor, -6) : effect.delete());

/** The effect that is this spell already, ours or the spell's own, so it never counts twice. */
function spellEffect(actor, key) {
    const isIt = e => (e.flags?.[MODULE_ID]?.key ?? spellNames()[normalizeName(e.name)]) === key;
    return actor.effects.find(e => !e.disabled && !e.isSuppressed && !e.duration?.expired && isIt(e)) ?? null;
}

async function addSpell(actor, key, options) {
    const spell = SPELLS[key];
    const legacy = legacyRules();
    // Slow comes with its repeat save: a DC alone is enough to set it up.
    const save = options.save ?? (spell.save && options.dc ? validSave({ ...spell.save, dc: options.dc }) : null);
    const existing = spellEffect(actor, key);
    if (existing) {
        // The same spell doesn't stack: like a condition, a second click takes it off or changes it.
        if (!options.rounds && !save && !options.by) return existing.delete();
        return existing.update(optionsUpdate({ rounds: options.rounds, save, by: options.by }));
    }
    const rounds = options.rounds || spell.rounds;
    const data = {
        name: t(`CAG.Spell.${key}.Name`),
        img: spell.img,
        flags: { [MODULE_ID]: { key, ...(save ? { save } : {}), ...(options.by ? { by: options.by } : {}) } },
        ...changesData((legacy && spell.legacyChanges) || spell.changes),
        ...showIconData()
    };
    if (rounds) data.duration = durationData(rounds);
    return actor.createEmbeddedDocuments('ActiveEffect', [data]);
}

async function addCustom(actor, options) {
    const result = await foundry.applications.api.DialogV2.prompt({
        window: { title: t('CAG.Custom') },
        content: `<div class="${MODULE_ID}-form">
            <label>${esc(t('CAG.CustomName'))}<input type="text" name="name" required autofocus></label>
            <label>${esc(t('CAG.CustomRule'))}<input type="text" name="rule" placeholder="${esc(t('CAG.CustomPlaceholder'))}"></label>
        </div>`,
        ok: { callback: (event, button) => ({ name: button.form.elements.name.value.trim(), rule: button.form.elements.rule.value.trim() }) },
        rejectClose: false
    });
    if (!result?.name) return false;
    const data = {
        name: result.name,
        img: 'icons/svg/aura.svg',
        flags: { [MODULE_ID]: { ...(result.rule ? { rule: result.rule } : {}), ...(options.save ? { save: options.save } : {}), ...(options.by ? { by: options.by } : {}) } },
        ...showIconData()
    };
    if (options.rounds) data.duration = durationData(options.rounds);
    return actor.createEmbeddedDocuments('ActiveEffect', [data]);
}

async function editRule(effect) {
    const current = effect.getFlag(MODULE_ID, 'rule') ?? '';
    const rule = await foundry.applications.api.DialogV2.prompt({
        window: { title: `${t('CAG.EditRule')}: ${effect.name}` },
        content: `<div class="${MODULE_ID}-form"><p class="hint">${esc(t('CAG.EditRuleHint'))}</p>
            <textarea name="rule" rows="3" autofocus aria-label="${esc(t('CAG.CustomRule'))}">${esc(current)}</textarea></div>`,
        ok: { callback: (event, button) => button.form.elements.rule.value.trim() },
        rejectClose: false
    });
    if (rule === null || rule === undefined) return;
    if (rule) await effect.setFlag(MODULE_ID, 'rule', rule);
    else await effect.unsetFlag(MODULE_ID, 'rule');
}


// ── The window ───────────────────────────────────────────────────────────────────────────────────

/** Remembers which control has the keyboard; the function it returns gives it back after a redraw. */
function holdFocus(root) {
    const el = root.contains(document.activeElement) ? document.activeElement : null;
    if (!el) return () => {};
    const { action, status, spell, uuid, delta } = el.dataset;
    const wanted = Object.entries({ action, status, spell, uuid, delta }).filter(([, v]) => v !== undefined);
    const selector = el.name ? `[name="${el.name}"]`
        : wanted.map(([k, v]) => `[data-${k}="${CSS.escape(v)}"]`).join('');
    // A removed effect takes its button along: the first control is then better than none.
    return next => ((selector && next.querySelector(selector)) || next.querySelector('button, input, select'))?.focus();
}

/** Outside a form, Foundry takes Tab and letter keys from a focused button for the canvas. */
function keepKeysHere(root) {
    for (const button of root.querySelectorAll('button')) button.dataset.keyboardFocus = 'true';
}

class GlanceWindow extends foundry.applications.api.ApplicationV2 {
    static #open = new Map();

    static DEFAULT_OPTIONS = {
        classes: [MODULE_ID],
        window: { icon: 'fa-solid fa-list-check', resizable: true },
        position: { width: 520, height: 'auto' },
        actions: {
            condition: function (event, target) { return this.run(target.dataset.status, o => addCondition(this.actor, target.dataset.status, o)); },
            spell: function (event, target) { return this.run(target.dataset.spell, o => addSpell(this.actor, target.dataset.spell, o)); },
            custom: function () { return this.run('custom', o => addCustom(this.actor, o)); },
            remove: function (event, target) { return this.removeEffect(target.dataset.uuid); },
            edit: function (event, target) { const e = fromUuidSync(target.dataset.uuid); return e && editRule(e); },
            exhaustion: function (event, target) { return this.changeExhaustion(Number(target.dataset.delta)); }
        }
    };

    static open(actor) {
        if (!actor) return;
        if (!actor.isOwner) return ui.notifications.warn(t('CAG.NotOwner'));
        let app = this.#open.get(actor.uuid);
        if (!app) {
            app = new GlanceWindow(actor, { id: `${MODULE_ID}-${actor.uuid.replace(/\./g, '-')}` });
            this.#open.set(actor.uuid, app);
        }
        app.render({ force: true });
    }

    static refresh(actor) {
        const app = actor && this.#open.get(actor.uuid);
        if (app?.rendered) app.render();
    }

    constructor(actor, options) {
        super(options);
        this.actor = actor;
    }

    get title() {
        return t('CAG.WindowTitle', { name: this.actor.name });
    }

    // What the GM set for the next thing they add; kept while the window is open.
    add = { rounds: '', ability: '', dc: '', when: 'end', by: '' };

    /** The window's options as the add functions want them, or null after a warning. */
    addOptions() {
        const rounds = Math.max(0, Math.trunc(Number(this.add.rounds) || 0)) || null;
        const dc = Math.trunc(Number(this.add.dc) || 0) || null;
        let save = null;
        if (this.add.ability) {
            save = validSave({ ability: this.add.ability, dc, when: this.add.when });
            if (!save) { ui.notifications.warn(t('CAG.NeedDC')); return null; }
        }
        return { rounds, save, dc, by: this.add.by.trim() };
    }

    /** Runs one add after the other. `what` names it: a double click on the same one counts once. */
    async run(what, fn) {
        if (this.#pending.has(what)) return;
        const options = this.addOptions();
        if (!options) return;
        // Rounds and a save belong to the one thing they were set for. Left in place, they went
        // onto the next condition too, and kept a click from taking one off.
        const set = this.add;
        const cleared = this.add = { rounds: '', ability: '', dc: '', when: 'end', by: '' };
        this.#pending.add(what);
        this.#chain = this.#chain.then(async () => {
            try {
                // Called off (the dialog for an own effect): what was set stays, unless replaced since.
                if (await fn(options) === false && this.add === cleared) this.add = set;
            } catch (err) {
                console.error(`${MODULE_ID} |`, err);
                ui.notifications.error(err.message);
            } finally {
                this.#pending.delete(what);
            }
            if (this.rendered) this.render();
        });
        return this.#chain;
    }

    #pending = new Set();
    #chain = Promise.resolve();

    async removeEffect(uuid) {
        const effect = fromUuidSync(uuid);
        return effect && takeOff(this.actor, effect);
    }

    changeExhaustion(delta) { return changeExhaustion(this.actor, delta); }

    async _prepareContext() {
        return { entries: summaryFor(this.actor) };
    }

    async _renderHTML({ entries }) {
        const div = document.createElement('div');
        div.className = `${MODULE_ID}-body`;

        const rows = entries.map(e => {
            const isExhaustion = e.statuses.includes('exhaustion');
            const meta = [metaText(e), e.save ? saveText(e.save) : ''].filter(Boolean).join(' · ');
            const rule = e.lines.length ? linesText(e.lines) : t(e.covered ? 'CAG.Covered' : 'CAG.NoRule');
            const buttons = [
                isExhaustion ? `<button type="button" data-action="exhaustion" data-delta="-1" data-tooltip aria-label="${esc(t('CAG.ExhaustionDown'))}"><i class="fa-solid fa-minus"></i></button>
                    <button type="button" data-action="exhaustion" data-delta="1" data-tooltip aria-label="${esc(t('CAG.ExhaustionUp'))}"><i class="fa-solid fa-plus"></i></button>` : '',
                `<button type="button" data-action="edit" data-uuid="${esc(e.uuid)}" data-tooltip aria-label="${esc(t('CAG.EditRule'))}: ${esc(e.name)}"><i class="fa-solid fa-pen"></i></button>`,
                e.own ? `<button type="button" data-action="remove" data-uuid="${esc(e.uuid)}" data-tooltip aria-label="${esc(t('CAG.Remove'))}: ${esc(e.name)}"><i class="fa-solid fa-xmark"></i></button>` : ''
            ].join('');
            return `<li class="row">
                <img src="${esc(e.img)}" alt="">
                <div class="text">
                    <div class="name"><span${plainHint(plainText(e.statuses))}>${esc(e.name)}</span>${meta ? ` <span class="meta">${esc(meta)}</span>` : ''}</div>
                    <div class="rule${e.lines.length ? '' : ' none'}">${esc(rule)}</div>
                </div>
                <div class="buttons">${buttons}</div>
            </li>`;
        }).join('');

        const conditionButtons = CONDITIONS
            .filter(id => !NOT_ADDABLE.has(id) && CONFIG.statusEffects?.[id])
            .map(id => {
                const status = CONFIG.statusEffects[id];
                return `<button type="button" class="pick${(id === 'exhaustion' ? entries.some(e => e.statuses.includes(id)) : conditionEffect(this.actor, id)) ? ' active' : ''}" data-action="condition" data-status="${id}"${plainHint(plainText([id]))}>
                    <img src="${esc(status.img)}" alt=""><span>${esc(game.i18n.localize(status.name))}</span></button>`;
            }).join('');
        const spellButtons = Object.entries(SPELLS).map(([key, spell]) =>
            `<button type="button" class="pick${spellEffect(this.actor, key) ? ' active' : ''}" data-action="spell" data-spell="${key}"${plainHint(linesText([spellLine(key, legacyRules())]))}>
                <img src="${esc(spell.img)}" alt=""><span>${esc(t(`CAG.Spell.${key}.Name`))}</span></button>`).join('');

        const abilityOptions = [`<option value="">${esc(t('CAG.NoSave'))}</option>`,
            ...ABILITY_IDS.map(id => `<option value="${id}"${this.add.ability === id ? ' selected' : ''}>${esc(abilityLabel(id))}</option>`)].join('');

        const names = [...new Set((canvas?.tokens?.placeables ?? [])
            .filter(token => token.actor && token.actor !== this.actor && (game.user.isGM || token.isVisible)).map(token => token.document.name))]
            .sort().map(name => `<option value="${esc(name)}"></option>`).join('');

        div.innerHTML = `
            <section class="current">
                <h3>${esc(t('CAG.Current'))}</h3>
                ${rows ? `<ul class="rows">${rows}</ul>` : `<p class="empty">${esc(t('CAG.Nothing'))}</p>`}
            </section>
            <section class="add">
                <h3>${esc(t('CAG.Add'))}</h3>
                <div class="options">
                    <label data-tooltip="${esc(t('CAG.RoundsTooltip'))}">${esc(t('CAG.Rounds'))}
                        <input type="number" name="rounds" min="0" step="1" value="${esc(this.add.rounds)}" placeholder="${esc(t('CAG.RoundsHint'))}">
                    </label>
                    <label>${esc(t('CAG.RepeatSave'))}
                        <select name="ability">${abilityOptions}</select>
                    </label>
                    <label class="dc">${esc(t('CAG.DC'))}
                        <input type="number" name="dc" min="1" step="1" value="${esc(this.add.dc)}">
                    </label>
                    <label>${esc(t('CAG.When'))}
                        <select name="when">
                            <option value="end"${this.add.when === 'end' ? ' selected' : ''}>${esc(t('CAG.AtEnd'))}</option>
                            <option value="start"${this.add.when === 'start' ? ' selected' : ''}>${esc(t('CAG.AtStart'))}</option>
                        </select>
                    </label>
                    <label data-tooltip="${esc(t('CAG.FromTooltip'))}">${esc(t('CAG.From'))}
                        <input type="text" name="by" list="${this.id}-names" value="${esc(this.add.by)}">
                        <datalist id="${this.id}-names">${names}</datalist>
                    </label>
                </div>
                <h4>${esc(t('CAG.Conditions'))}</h4>
                <div class="grid">${conditionButtons}</div>
                <h4>${esc(t('CAG.Spells'))}</h4>
                <div class="grid">${spellButtons}</div>
                <button type="button" class="custom" data-action="custom"><i class="fa-solid fa-pen-to-square"></i> ${esc(t('CAG.Custom'))}</button>
            </section>`;
        return div;
    }

    _replaceHTML(result, content) {
        const held = holdFocus(content);
        const top = content.scrollTop;
        content.replaceChildren(result);
        content.scrollTop = top;
        keepKeysHere(content);
        held(content);
    }

    _onRender() {
        for (const name of ['rounds', 'ability', 'dc', 'when', 'by']) {
            const input = this.element.querySelector(`[name="${name}"]`);
            input?.addEventListener('input', () => { this.add[name] = input.value; });
        }
    }

    _onClose(options) {
        super._onClose?.(options);
        GlanceWindow.#open.delete(this.actor.uuid);
    }
}


// ── Still on: what anyone in the world still has ─────────────────────────────────────────────────

/** Everything forgotten effects can sit on: the world's actors, and tokens with effects of their own on any scene. */
function* everyone() {
    for (const actor of game.actors) yield { actor, scene: null };
    for (const scene of game.scenes) for (const token of scene.tokens) {
        // Asking every token on every scene for its actor would build them all. The copy only knows what differs.
        const own = token.actorLink ? [] : (token.delta?._source?.effects ?? []).filter(e => !e._tombstone);
        if (own.length && token.actor) yield { actor: token.actor, scene, token, only: new Set(own.map(e => e._id)) };
    }
}

/** What is left on whom. `fighters` are the uuids of actors from a fight that just ended. */
function leftovers(fighters = new Set()) {
    const dead = CONFIG.specialStatusEffects?.DEFEATED;
    const list = [];
    for (const { actor, scene, token, only } of everyone()) {
        // Nobody tidies up the conditions of a corpse.
        if (!actor.effects.size || actor.statuses?.has(dead)) continue;
        const here = token ? scene === canvas?.scene : Boolean(canvas?.scene?.tokens.some(other => other.actorLink && other.actorId === actor.id));
        for (const effect of actor.effects) {
            if (effect.disabled || (only && !only.has(effect.id))) continue;
            if (!isLeftover({
                statuses: [...(effect.statuses ?? [])], temporary: effect.isTemporary, origin: effect.origin, actorUuid: actor.uuid,
                ours: Boolean(effect.flags?.[MODULE_ID] || effect.flags?.['hp-in-bar']?.acAdjustment)
            })) continue;
            list.push({ effect, actor, scene, here, party: actor.hasPlayerOwner, fought: fighters.has(actor.uuid), name: token?.name ?? actor.name });
        }
    }
    return list.sort((a, b) => (b.party - a.party) || a.name.localeCompare(b.name) || a.effect.name.localeCompare(b.effect.name));
}

class StillOnWindow extends foundry.applications.api.ApplicationV2 {
    static #instance = null;

    static DEFAULT_OPTIONS = {
        id: `${MODULE_ID}-still-on`,
        classes: [MODULE_ID],
        window: { title: 'CAG.Still.Title', icon: 'fa-solid fa-broom', resizable: true },
        position: { width: 480, height: 'auto' },
        actions: {
            scope: function (event, target) { this.scope = target.dataset.scope; this.render(); },
            all: function () { this.tickAll(); },
            clear: function () { return this.clear(); }
        }
    };

    static open(scope, fighters) {
        if (!game.user.isGM) return;
        const app = this.#instance ??= new StillOnWindow();
        app.fighters = fighters ?? app.fighters;
        app.scope = scope ?? app.scope;
        app.render({ force: true });
    }

    static #later = null;
    static refresh() {
        if (!this.#instance?.rendered) return;
        this.#later ??= foundry.utils.debounce(() => { if (this.#instance?.rendered) this.#instance.render(); }, 150);
        this.#later();
    }

    scope = 'party';
    fighters = new Set();
    ticked = new Set();

    async _prepareContext() {
        const all = leftovers(this.fighters);
        const known = new Set(all.map(({ effect }) => effect.uuid));
        for (const uuid of this.ticked) if (!known.has(uuid)) this.ticked.delete(uuid);
        return { all, entries: inScope(all, this.scope) };
    }

    async _renderHTML({ all, entries }) {
        const div = document.createElement('div');
        div.className = `${MODULE_ID}-body`;
        const scopes = [...(this.fighters.size ? ['fight'] : []), 'party', 'scene', 'world'];
        const groups = Map.groupBy ? Map.groupBy(entries, e => e.actor.uuid)
            : entries.reduce((map, e) => map.set(e.actor.uuid, [...(map.get(e.actor.uuid) ?? []), e]), new Map());
        div.innerHTML = `
            <div class="scopes">${scopes.map(scope => `<button type="button" data-action="scope" data-scope="${scope}"
                aria-pressed="${scope === this.scope}">${esc(t(`CAG.Still.${scope}`))} (${inScope(all, scope).length})</button>`).join('')}</div>
            ${[...groups.values()].map(list => `<section class="creature"><h4>${esc(list[0].name)}${list[0].scene ? ` <span class="meta">${esc(list[0].scene.name)}</span>` : ''}</h4>
                ${list.map(({ effect }) => `<label class="left">
                    <input type="checkbox" name="${esc(effect.uuid)}"${this.ticked.has(effect.uuid) ? ' checked' : ''}>
                    <img src="${esc(effect.img)}" alt=""><span>${esc(effect.name)}</span>
                    <span class="meta">${esc(metaText({ remaining: effect.duration?.expired ? t('CAG.Still.Expired') : remainingLabel(effect) || t('CAG.Still.NoEnd'), by: giverOf(effect) }))}</span>
                </label>`).join('')}</section>`).join('') || `<p class="empty">${esc(t('CAG.Still.Nothing'))}</p>`}
            ${entries.length ? `<div class="bottom">
                <button type="button" data-action="all">${esc(t('CAG.Still.All'))}</button>
                <button type="button" data-action="clear"><i class="fa-solid fa-broom" inert></i> <span></span></button>
            </div>` : ''}`;
        return div;
    }

    _replaceHTML(result, content) {
        const held = holdFocus(content);
        const { scope } = document.activeElement?.dataset ?? {};
        const top = content.scrollTop;
        content.replaceChildren(result);
        content.scrollTop = top;
        keepKeysHere(content);
        if (scope) content.querySelector(`[data-scope="${scope}"]`)?.focus(); else held(content);
    }

    _onRender() {
        for (const box of this.element.querySelectorAll('.left input')) box.addEventListener('change', () => {
            if (box.checked) this.ticked.add(box.name); else this.ticked.delete(box.name);
            this.count();
        });
        this.count();
    }

    /** Only what is ticked and in sight gets removed. */
    chosen() {
        return [...this.element.querySelectorAll('.left input:checked')].map(box => box.name);
    }

    count() {
        const button = this.element.querySelector('[data-action="clear"]');
        if (!button) return;
        const count = this.chosen().length;
        button.disabled = !count;
        button.querySelector('span').textContent = t('CAG.Still.Remove', { count });
    }

    tickAll() {
        const boxes = [...this.element.querySelectorAll('.left input')];
        const on = boxes.some(box => !box.checked);
        for (const box of boxes) { box.checked = on; if (on) this.ticked.add(box.name); else this.ticked.delete(box.name); }
        this.count();
    }

    async clear() {
        for (const uuid of this.chosen()) {
            // Ending a concentration ends its spell everywhere, so a later one may be gone by now.
            const effect = fromUuidSync(uuid, { strict: false });
            if (effect) await takeOff(actorOf(effect), effect).catch(err => console.warn(`${MODULE_ID} |`, err));
        }
    }

    _onClose(options) {
        super._onClose?.(options);
        StillOnWindow.#instance = null;
    }
}

// After a fight, what those who are still standing have left. dnd5e takes off what ends with it first.
Hooks.on('deleteCombat', (combat, options, userId) => {
    if (userId !== game.user.id || !game.user.isGM || !combat.round || !game.settings.get(MODULE_ID, 'afterFight')) return;
    const fighters = new Set(combat.combatants.filter(c => c.actor && !c.isDefeated).map(c => c.actor.uuid));
    setTimeout(() => {
        if (inScope(leftovers(fighters), 'fight').length) StillOnWindow.open('fight', fighters);
    }, 1500);
});

Hooks.on('renderActorDirectory', (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const place = root?.querySelector('.directory-header .header-actions') ?? root?.querySelector('.header-actions');
    if (!game.user.isGM || !place || root.querySelector(`.${MODULE_ID}-still`)) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${MODULE_ID}-still`;
    button.innerHTML = `<i class="fa-solid fa-broom" inert></i> <span>${esc(t('CAG.Still.Title'))}</span>`;
    button.dataset.tooltipText = t('CAG.Still.Hint');
    button.addEventListener('click', () => StillOnWindow.open());
    place.append(button);
});


// ── Turn cards and repeat saves ──────────────────────────────────────────────────────────────────

/** Results clicked by a player who can't change the card itself, so at least their own card shows it. */
const localResults = new Map();

/** Posts a creature's card for the start or end of its turn. True if there was something to post. */
async function postTurnCard(combatant, phase) {
    const actor = combatant?.actor;
    if (!actor || combatant.isDefeated) return false;
    // The GM writes the card, but players read it.
    const entries = summaryFor(actor, { all: combatant.hidden || combatant.token?.hidden || game.settings.get(MODULE_ID, 'audience') === 'gm' });
    const saves = entries.filter(e => e.save?.when === phase && e.own);
    const showRules = phase === 'start' && game.settings.get(MODULE_ID, 'turnCard');
    const described = showRules ? entries.filter(e => e.lines.length) : [];
    if (!saves.length && !described.length) return false;

    const others = showRules ? entries.filter(e => !e.lines.length && !e.covered).map(e => e.name) : [];
    const hidden = combatant.hidden || combatant.token?.hidden;
    const title = t(phase === 'start' ? 'CAG.CardStart' : 'CAG.CardEnd', { name: combatant.name });

    const content = `<div class="${MODULE_ID}-card">
        <p class="title">${esc(title)}</p>
        ${described.length ? `<ul class="lines">${described.map(e => `<li>
            <img src="${esc(e.img)}" alt="">
            <div><strong${plainHint(plainText(e.statuses))}>${esc(e.name)}</strong>${metaText(e) ? ` <span class="meta">${esc(metaText(e))}</span>` : ''}<br>${esc(linesText(e.lines))}</div>
        </li>`).join('')}</ul>` : ''}
        ${others.length ? `<p class="also">${esc(t('CAG.Also', { names: others.join(', ') }))}</p>` : ''}
        ${saves.map((e, i) => `<div class="save" data-index="${i}">
            <span>${esc(t('CAG.CardSave', { ability: abilityLabel(e.save.ability), dc: e.save.dc, effect: e.name }))}</span>
            <span class="save-buttons"></span>
        </div>`).join('')}
    </div>`;

    await ChatMessage.create({
        content,
        speaker: ChatMessage.getSpeaker({ token: combatant.token, actor, alias: combatant.name }),
        whisper: recipients(actor, hidden),
        flags: { [MODULE_ID]: { saves: saves.map(e => ({
            uuid: e.uuid, actorUuid: actor.uuid, effect: e.name, ...e.save,
            // The effect as it was, so the GM can take back a click on Passed.
            data: actor.effects.get(e.id)?.toObject() ?? null
        })), results: {} } }
    });
    return true;
}

const SOCKET = `module.${MODULE_ID}`;
const recordedResult = (message, index) => message.flags?.[MODULE_ID]?.results?.[index] || null;

/**
 * Writes a save's result onto the card, so every client shows it and nobody can answer it twice.
 * A player can't change the GM's card, so their result goes to the active GM, who writes it.
 */
async function recordResult(message, index, outcome) {
    localResults.set(`${message.id}.${index}`, outcome);
    if (message.canUserModify(game.user, 'update')) {
        if (!recordedResult(message, index)) await message.setFlag(MODULE_ID, `results.${index}`, outcome);
        return;
    }
    game.socket.emit(SOCKET, { type: 'result', messageId: message.id, index, outcome, userId: game.user.id });
    ui.chat?.updateMessage?.(message);
}

/** On the active GM: a player's save result, written onto the card if they own the creature. */
async function receiveResult({ messageId, index, outcome, userId }) {
    if (!game.users.activeGM?.isSelf || !['passed', 'failed'].includes(outcome)) return;
    const message = game.messages.get(messageId);
    const save = message?.flags?.[MODULE_ID]?.saves?.[index];
    const user = game.users.get(userId);
    if (!save || !user || recordedResult(message, index)) return;
    const actor = actorOf(fromUuidSync(save.uuid)) ?? fromUuidSync(save.actorUuid);
    if (actor && !actor.testUserPermission(user, 'OWNER')) return;
    await message.setFlag(MODULE_ID, `results.${index}`, outcome);
}

/** The GM takes an answer back: the effect returns if it had ended, and the buttons with it. */
async function undoResult(message, index) {
    const save = message.flags?.[MODULE_ID]?.saves?.[index];
    if (!save || !game.user.isGM) return;
    if (recordedResult(message, index) === 'passed' && save.data && !fromUuidSync(save.uuid)) {
        const actor = fromUuidSync(save.actorUuid);
        await actor?.createEmbeddedDocuments('ActiveEffect', [save.data], { keepId: true });
    }
    localResults.delete(`${message.id}.${index}`);
    await message.setFlag(MODULE_ID, `results.${index}`, '');
}

async function resolveSave(message, index, outcome) {
    const save = message.flags?.[MODULE_ID]?.saves?.[index];
    if (!save || recordedResult(message, index)) return;
    if (outcome === 'roll') {
        const actor = actorOf(fromUuidSync(save.uuid));
        if (!actor) return;
        const rolls = actor.rollSavingThrow
            ? await actor.rollSavingThrow({ ability: save.ability, target: save.dc })
            : await actor.rollAbilitySave?.(save.ability);
        const roll = Array.isArray(rolls) ? rolls[0] : rolls;
        if (!roll) return;
        outcome = roll.total >= save.dc ? 'passed' : 'failed';
        // Someone else may have answered it while the roll dialog was open.
        if (recordedResult(message, index)) return;
    }
    // Looked up again: it may have ended (expired, another click) since the card was drawn.
    const effect = fromUuidSync(save.uuid);
    if (outcome === 'passed' && effect) await effect.delete();
    await recordResult(message, index, outcome);
}

Hooks.on('renderChatMessageHTML', (message, html) => {
    const data = message.flags?.[MODULE_ID];
    if (!data?.saves?.length) return;
    for (const row of html.querySelectorAll(`.${MODULE_ID}-card .save`)) {
        const index = Number(row.dataset.index);
        const save = data.saves[index];
        const holder = row.querySelector('.save-buttons');
        if (!save || !holder) continue;
        const result = data.results?.[index] ?? localResults.get(`${message.id}.${index}`);
        const effect = fromUuidSync(save.uuid);
        if (result) {
            holder.textContent = t(result === 'passed' ? 'CAG.ResultPassed' : 'CAG.ResultFailed', { effect: save.effect });
            if (game.user.isGM && data.results?.[index]) {
                const undo = document.createElement('button');
                undo.type = 'button';
                undo.className = 'undo';
                undo.textContent = t('CAG.Undo');
                undo.dataset.keyboardFocus = 'true';
                undo.addEventListener('click', event => {
                    event.preventDefault();
                    undo.disabled = true;
                    undoResult(message, index).catch(err => console.error(`${MODULE_ID} | undo:`, err));
                });
                holder.append(undo);
            }
            continue;
        }
        if (!effect) {
            holder.textContent = t('CAG.Ended', { effect: save.effect });
            continue;
        }
        if (!actorOf(effect)?.isOwner) continue;
        holder.innerHTML = ['roll', 'passed', 'failed'].map(o =>
            `<button type="button" data-outcome="${o}">${esc(t(`CAG.${o === 'roll' ? 'Roll' : o === 'passed' ? 'Passed' : 'Failed'}`))}</button>`).join('');
        keepKeysHere(holder);
        for (const button of holder.querySelectorAll('button')) {
            button.addEventListener('click', async event => {
                event.preventDefault();
                holder.querySelectorAll('button').forEach(b => { b.disabled = true; });
                try { await resolveSave(message, index, button.dataset.outcome); }
                catch (err) { console.error(`${MODULE_ID} |`, err); }
                finally { holder.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
            });
        }
    }
});

/** Combat id → the cards already posted in it, as cardKey. Also in the combat's flags for a reload. */
const postedCards = new Map();
Hooks.on('deleteCombat', combat => postedCards.delete(combat.id));

Hooks.on('combatTurnChange', (combat, previous, current) => {
    if (!game.users.activeGM?.isSelf || !movedForward(previous, current)) return;
    const ended = previous?.combatantId ? combat.combatants.get(previous.combatantId) : null;
    const starting = current?.combatantId ? combat.combatants.get(current.combatantId) : null;
    (async () => {
        // Going back a turn and forward again reaches creatures that already had their card.
        const posted = postedCards.get(combat.id) ?? new Set(combat.getFlag(MODULE_ID, 'cards') ?? []);
        // A combat started over is a new one.
        if (!previous?.round) posted.clear();
        postedCards.set(combat.id, posted);
        let wrote = false;
        for (const [combatant, phase, round] of [[ended, 'end', previous?.round], [starting, 'start', current.round]]) {
            if (!combatant) continue;
            const key = cardKey(round, combatant.id, phase);
            if (posted.has(key)) continue;
            // Marked first: clicking through turns quickly must not post it twice.
            posted.add(key);
            if (await postTurnCard(combatant, phase)) wrote = true;
            else posted.delete(key);
        }
        // Saved only when a card went out; every combat update redraws open sheets.
        if (wrote) await combat.setFlag(MODULE_ID, 'cards', recentCards(posted, current.round));
    })().catch(err => console.error(`${MODULE_ID} | turn card:`, err));
});


// ── Combat tracker and token HUD ─────────────────────────────────────────────────────────────────

function tooltipHTML(entries) {
    return entries.map(e => `<p><strong>${esc(e.name)}</strong>${e.by ? ` (${esc(t('CAG.By', { name: e.by }))})` : ''}: ${esc(linesText(e.lines))}</p>`).join('');
}

Hooks.on('renderCombatTracker', (app, html) => {
    if (!game.settings.get(MODULE_ID, 'trackerHint')) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const combat = app.viewed;
    if (!root || !combat) return;
    for (const li of root.querySelectorAll('[data-combatant-id]')) {
        const combatant = combat.combatants.get(li.dataset.combatantId);
        const actor = combatant?.actor;
        if (!actor || !canSee(actor, { hidden: combatant.hidden || combatant.token?.hidden })) continue;
        const entries = summaryFor(actor).filter(e => e.lines.length);
        if (!entries.length) continue;
        const icon = document.createElement('i');
        icon.className = `fa-solid fa-list-check ${MODULE_ID}-tracker`;
        icon.dataset.tooltipHtml = tooltipHTML(entries);
        icon.dataset.tooltipDirection = 'LEFT';
        icon.setAttribute('aria-label', `${t('CAG.Title')}: ${entries.map(e => e.name).join(', ')}`);
        // Reachable without a mouse: focus shows the text, Enter or a click opens the window.
        icon.tabIndex = 0;
        icon.dataset.keyboardFocus = 'true';
        icon.setAttribute('role', 'button');
        icon.addEventListener('focus', () => game.tooltip.activate(icon));
        icon.addEventListener('blur', () => game.tooltip.deactivate());
        const open = event => {
            if (!actor.isOwner) return;
            event.preventDefault();
            event.stopPropagation();
            GlanceWindow.open(actor);
        };
        icon.addEventListener('click', open);
        icon.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) open(event); });
        (li.querySelector('.token-name') ?? li).append(icon);
    }
});

Hooks.on('renderTokenHUD', (hud, html) => {
    const actor = hud.object?.actor ?? hud.document?.actor;
    if (!actor?.isOwner) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const column = root?.querySelector('.col.right') ?? root?.querySelector('.col.left');
    if (!column) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `control-icon ${MODULE_ID}-hud`;
    button.dataset.tooltip = '';
    button.setAttribute('aria-label', t('CAG.HudButton'));
    button.dataset.keyboardFocus = 'true';
    button.innerHTML = '<i class="fa-solid fa-list-check"></i>';
    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        GlanceWindow.open(actor);
    });
    column.append(button);
});

// Keep what's on screen current when effects change.
let trackerDebounce = null;
function renderTracker() {
    trackerDebounce ??= foundry.utils.debounce(() => ui.combat?.render(), 100);
    trackerDebounce();
}
function effectChanged(effect) {
    const actor = actorOf(effect);
    GlanceWindow.refresh(actor);
    StillOnWindow.refresh();
    if (actor?.inCombat) renderTracker();
}
for (const hook of ['createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) Hooks.on(hook, effectChanged);
Hooks.on('updateActor', (actor, changes) => {
    if (!foundry.utils.hasProperty(changes, 'system.attributes.exhaustion')) return;
    GlanceWindow.refresh(actor);
    if (actor.inCombat) renderTracker();
});


// ── Settings and API ─────────────────────────────────────────────────────────────────────────────

Hooks.once('init', () => {
    game.keybindings.register(MODULE_ID, 'open', {
        name: 'CAG.KeyOpen',
        hint: 'CAG.KeyOpenHint',
        editable: [],
        onDown: () => {
            const actor = canvas?.tokens?.controlled[0]?.actor ?? game.user.character;
            if (!actor) return false;
            GlanceWindow.open(actor);
            return true;
        }
    });
    game.keybindings.register(MODULE_ID, 'stillOn', {
        name: 'CAG.Still.Title', hint: 'CAG.Still.Hint', editable: [], restricted: true,
        onDown: () => { StillOnWindow.open(); return true; }
    });
    game.settings.register(MODULE_ID, 'afterFight', {
        name: 'CAG.Still.AfterFight', hint: 'CAG.Still.AfterFightHint',
        scope: 'world', config: true, type: Boolean, default: true
    });
    game.settings.register(MODULE_ID, 'audience', {
        name: 'CAG.Setting.Audience.Name',
        hint: 'CAG.Setting.Audience.Hint',
        scope: 'world', config: true, type: String, default: 'owners',
        choices: {
            gm: 'CAG.Setting.Audience.gm',
            owners: 'CAG.Setting.Audience.owners',
            everyone: 'CAG.Setting.Audience.everyone'
        },
        onChange: () => ui.combat?.render()
    });
    game.settings.register(MODULE_ID, 'turnCard', {
        name: 'CAG.Setting.TurnCard.Name',
        hint: 'CAG.Setting.TurnCard.Hint',
        scope: 'world', config: true, type: Boolean, default: true
    });
    game.settings.register(MODULE_ID, 'trackerHint', {
        name: 'CAG.Setting.TrackerHint.Name',
        hint: 'CAG.Setting.TrackerHint.Hint',
        scope: 'world', config: true, type: Boolean, default: true,
        onChange: () => ui.combat?.render()
    });
});

Hooks.once('ready', () => {
    game.socket.on(SOCKET, data => {
        if (data?.type === 'result') receiveResult(data).catch(err => console.error(`${MODULE_ID} | save result:`, err));
    });
    const module = game.modules.get(MODULE_ID);
    if (module) module.api = {
        /** Opens the window for an actor, or the selected token's. */
        open: (actor = canvas.tokens?.controlled[0]?.actor) => GlanceWindow.open(actor),
        /** Opens the list of everything still on anyone, for the GM: 'party', 'scene' or 'world'. */
        openStillOn: scope => StillOnWindow.open(scope),
        /** An actor's effects with what they do to rolls, as text. */
        describe: actor => summaryFor(actor).map(e => ({ name: e.name, text: linesText(e.lines), save: e.save }))
    };
});
