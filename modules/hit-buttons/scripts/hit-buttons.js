const MODULE_ID = 'hit-buttons';

// dnd5e's Damage button is on the spell's card, which four attacks later is far up in the chat. So
// each attack that hits gets its own, plus buttons for the spell's effects and for conditions. Spells
// with an area get one that removes it from the map.
//
// Goes well with Target Picker, but neither needs the other.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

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
const make = (tag, props) => Object.assign(document.createElement(tag), props);
const symbol = name => make('i', { className: `fa-solid ${name}`, inert: true });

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


// ── The buttons ──────────────────────────────────────────────────────────────────────────────────

/** On a damage roll: the attack card it was started from. */
const FROM = 'hitButtonsAttack';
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

Hooks.on('dnd5e.postDamageRollConfiguration', (rolls, config) => {
    if (config[FROM] && rolls.length) markDone(config[FROM]);
});

async function rollDamageFor(card, event) {
    const origin = cardOrigin(card);
    const activity = origin.getAssociatedActivity({ scaled: true }) ?? card.getAssociatedActivity();
    if (!activity) return;
    const { result, targets } = outcomeOf(card);
    canvas.tokens?.setTargets(targets.map(target => target.token && fromUuidSync(target.token, { strict: false }))
        .filter(token => token?.parent === canvas.scene && (game.user.isGM || token.object?.isVisible)).map(token => token.id), { mode: 'replace' });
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
        return ui.notifications.warn(t('HITB.NoGM'));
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
        // Damage rolled from the spell's own card is marked by Target Picker, which knows whose it was.
        const done = card.flags?.[MODULE_ID]?.done || card.flags?.['target-picker']?.done;
        actions.append(button('damage', symbol(done ? 'fa-check' : 'fa-burst'), t(result.critical ? 'HITB.CriticalDamage' : 'HITB.Damage'),
            event => rollDamageFor(card, event), { className: done ? 'done' : 'damage', title: done ? t('HITB.DamageDone') : '' }));
    }

    const actors = hit.map(actorOf).filter(Boolean);
    if (targets.length && actors.length && (game.user.isGM || setting('statuses'))) {
        const given = card.getFlag(MODULE_ID, 'give') ?? {};
        const toggle = (kind, id, name, img, has) => {
            // Poisoned by something else before: that isn't this attack's to take away.
            const foreign = has && !given[kind]?.[id]?.on;
            const element = button(`${kind}.${id}`, picture(img), name, () => give(card, kind, id, !has), {
                className: 'toggle', disabled: foreign, title: foreign ? t('HITB.Already', { name }) : ''
            });
            element.ariaPressed = String(has);
            if (has) element.append(symbol('fa-check'));
            return element;
        };
        for (const effect of effectsOf(card)) {
            actions.append(toggle('effects', effect.id, effect.name, effect.img, actors.every(actor => copiesOf(effect, actor).length)));
        }
        const unfold = button('unfold', symbol('fa-person-falling-burst'), t('HITB.Status'), () => {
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
    actions.append(button('area', symbol('fa-eraser'), t('HITB.RemoveArea'), async () => {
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
    if (!setting('enabled') || !card.isOwner || !card.isContentVisible) return;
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


// ── Areas and their cards ────────────────────────────────────────────────────────────────────────

/** The card of a spell just cast. */
const cardOfSpell = activity => game.messages.contents.findLast(m => m.isAuthor && !m.isRoll && m.getAssociatedActivity?.()?.uuid === activity.uuid);

/** Remembers on new areas which card they belong to, for the button that removes them. */
function linkArea(activity, areas) {
    const card = areas?.length ? cardOfSpell(activity) : null;
    if (card) for (const area of areas) area.setFlag(MODULE_ID, 'card', card.id);
}

// dnd5e 6 with Foundry 14, and the name of the same moment before that.
Hooks.on('dnd5e.postCreateMeasuredTemplate', linkArea);
Hooks.on('dnd5e.createActivityTemplate', (activity, areas) => linkArea(activity, areas?.map(area => area.document ?? area)));


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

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
    const add = (key, scope, options = {}) => game.settings.register(MODULE_ID, key, {
        name: `HITB.Setting.${key}`, hint: `HITB.Setting.${key}Hint`, scope, config: true, type: new BooleanField({ initial: true }), ...options
    });
    add('statuses', 'world');
    add('results', 'world', { onChange: showResults });
    add('enabled', 'user');
});
