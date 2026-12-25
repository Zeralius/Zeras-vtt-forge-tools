const MODULE_ID = 'hit-buttons';

// dnd5e's Damage button is on the spell's card, which four attacks later is far up in the chat. So
// each attack that hits gets its own, plus buttons for the spell's effects and for conditions. Spells
// with an area get one that removes it from the map. Spells that ask for a saving throw list their
// targets, so a result rolled with real dice counts like one rolled in Foundry.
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

/** Rolled outcomes with those set by hand on top. Both by token: 'success' or 'failure'. */
export function mergeOutcomes(rolled, byHand) {
    const all = new Map(rolled);
    for (const { token, outcome } of Object.values(byHand ?? {})) if (['success', 'failure'].includes(outcome)) all.set(token, outcome);
    return all;
}

/** Who gets an effect of a spell with a saving throw: whoever failed, and some work on everyone who rolled. */
export function whoIsAffected(targets, outcomes, onSave = false) {
    return targets.filter(({ token }) => (onSave ? outcomes.has(token) : outcomes.get(token) === 'failure'));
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

/** A spell's own card that asks for a saving throw. */
const isSave = card => !card.isRoll && card.getAssociatedActivity?.()?.type === 'save';

/** The outcomes dnd5e knows from saving throws in the chat. dnd5e 5 and older kept no list. */
function rolledOutcomes(card) {
    if (card.system?.outcomes) return card.system.outcomes;
    const outcomes = new Map();
    for (const message of game.messages) {
        const { roll, originatingMessage } = message.flags?.dnd5e ?? {};
        const [save] = originatingMessage === card.id && roll?.type === 'save' ? message.rolls : [];
        const { scene, token } = message.speaker;
        if (save && token && Number.isNumeric(save.options.target)) {
            outcomes.set(`Scene.${scene}.Token.${token}`, save.total >= save.options.target ? 'success' : 'failure');
        }
    }
    return outcomes;
}

const outcomesOf = card => mergeOutcomes(rolledOutcomes(card), card.flags?.[MODULE_ID]?.saves);

/** The creatures that save against a spell: its targets, and whoever else rolled. */
function saversOf(card) {
    const savers = targetsOf(card).filter(target => target.token);
    for (const uuid of outcomesOf(card).keys()) if (!savers.some(({ token }) => token === uuid)) savers.push({ token: uuid });
    return savers.map(target => ({ ...target, document: fromUuidSync(target.token, { strict: false }) })).filter(({ document }) => document?.actor);
}

/** Whether this user may know how everyone's saving throws went. dnd5e has a setting for that. */
const seesOutcomes = card => game.user.isGM || card.isAuthor || Boolean(card.shouldDisplayChallenge);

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
    if (!game.users.activeGM && !receivers(card, kind, id).every(target => actorOf(target)?.isOwner)) {
        return ui.notifications.warn(t('HITB.NoGM'));
    }
    await card.update({ [`flags.${MODULE_ID}.give.${kind}.${id}`]: { on, at: Date.now() } });
}

/** Who gets something from a card: whoever was hit, or failed the saving throw. */
function receivers(card, kind, id) {
    if (!isSave(card)) return outcomeOf(card).hit;
    const onSave = kind === 'effects' && card.getAssociatedActivity().effects?.some(e => e._id === id && e.onSave);
    return whoIsAffected(saversOf(card), outcomesOf(card), onSave);
}

const copiesOf = (effect, actor) => actor.effects.filter(e => [e._stats.duplicateSource, e._stats.compendiumSource].includes(effect.uuid));

Hooks.on('updateChatMessage', async (card, changes, options, userId) => {
    const wanted = changes.flags?.[MODULE_ID]?.give;
    if (!wanted || !(isAttack(card) || isSave(card))) return;
    const gm = game.users.activeGM;
    if (gm ? gm !== game.user : userId !== game.user.id) return;
    if (!setting('statuses') && !game.users.get(userId)?.isGM) return;
    const origin = cardOrigin(card);
    const known = plainConditions(CONFIG.DND5E.conditionTypes);
    // Only what changed arrives, so a second "on" comes without it. The card has the whole.
    const wants = (kind, id) => Boolean(card.getFlag(MODULE_ID, 'give')?.[kind]?.[id]?.on);
    const effects = effectsOf(card);
    const actorsFor = (kind, id) => {
        const hit = isSave(card) ? receivers(card, kind, id) : whoIsHit(targetsOf(card), outcomeOf(card).result);
        // Players who aren't told the result can click on a miss too. Then it's done as asked, which gives nothing away.
        return (hit.length || isSave(card) ? hit : targetsOf(card)).map(actorOf).filter(actor => actor?.isOwner);
    };
    for (const id of Object.keys(wanted.statuses ?? {})) {
        if (!known.includes(id)) continue;
        for (const actor of actorsFor('statuses', id)) {
            const made = await actor.toggleStatusEffect(id, { active: wants('statuses', id) });
            // Where it comes from, as D&D 5e writes it on a spell's own effects. Conditions at a Glance shows it.
            const source = origin.getAssociatedItem?.()?.uuid;
            if (source && made instanceof ActiveEffect && !made.origin) await made.update({ origin: source });
        }
    }
    for (const id of Object.keys(wanted.effects ?? {})) {
        const effect = effects.find(e => e.id === id);
        if (!effect) continue;
        for (const actor of actorsFor('effects', id)) {
            const own = copiesOf(effect, actor);
            if (!wants('effects', id)) await actor.deleteEmbeddedDocuments('ActiveEffect', own.map(e => e.id));
            // One who failed later joins those who have it already, without starting it anew for them.
            else if (!isSave(card) || !own.length) await putOn(origin, effect, actor);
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
    else {
        if (isSave(card)) saveActions(card, section, actions);
        areaActions(card, actions);
    }
    section.hidden = !actions.children.length && section.children.length < 2;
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

    if (targets.length && hit.length) giveActions(card, section, actions, effectsOf(card));
}

/** Buttons for a card's effects and for conditions, on whoever they hit or whoever failed. */
function giveActions(card, section, actions, effects) {
    if (!game.user.isGM && !setting('statuses')) return;
    const given = card.getFlag(MODULE_ID, 'give') ?? {};
    const toggle = (kind, id, name, img, hasIt) => {
        const actors = receivers(card, kind, id).map(actorOf).filter(Boolean);
        if (!actors.length) return null;
        const has = actors.every(hasIt);
        // Poisoned by something else before: that isn't this attack's to take away.
        const foreign = has && !given[kind]?.[id]?.on;
        const who = isSave(card) ? `${name}: ${actors.map(actor => actor.token?.name ?? actor.name).join(', ')}` : '';
        const element = button(`${kind}.${id}`, picture(img), name, () => give(card, kind, id, !has), {
            className: 'toggle', disabled: foreign, title: foreign ? t('HITB.Already', { name }) : who
        });
        element.ariaPressed = String(has);
        if (has) element.append(symbol('fa-check'));
        return element;
    };
    actions.append(...effects.map(effect => toggle('effects', effect.id, effect.name, effect.img, actor => copiesOf(effect, actor).length > 0)).filter(Boolean));
    if (!receivers(card, 'statuses').length) return;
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
            return toggle('statuses', id, t(type.name ?? type.label), type.img ?? type.icon, actor => actor.statuses.has(id));
        }).filter(Boolean));
        section.append(list);
    }
}


// ── Saving throws ────────────────────────────────────────────────────────────────────────────────

/** Flags can't have dots in their names. */
const flagKey = uuid => uuid.replaceAll('.', '-');

/** Writes down how a creature's saving throw went, or with null that nobody says so any more. */
async function recordSave(card, uuid, outcome) {
    await card.update({ [`flags.${MODULE_ID}.saves.${flagKey(uuid)}`]: { token: uuid, outcome } });
}

/** Players may not change the caster's card, so a GM's window does it for them. */
async function setSave(card, uuid, outcome) {
    if (card.isOwner) return recordSave(card, uuid, outcome);
    if (!game.users.activeGM) return ui.notifications.warn(t('HITB.NoGM'));
    return game.users.activeGM.query(`${MODULE_ID}.save`, { card: card.id, uuid, outcome });
}

async function saveQuery({ card: id, uuid, outcome }, { user } = {}) {
    const card = game.messages.get(id);
    const saver = card && isSave(card) && saversOf(card).find(({ token }) => token === uuid);
    if (!saver || !user || !saver.document.actor.testUserPermission(user, 'OWNER')) return;
    await recordSave(card, uuid, outcome === 'success' || outcome === 'failure' ? outcome : null);
}

/** Rolls a creature's saving throw like dnd5e's own button does, with its best of the abilities it may use. */
async function rollSave(card, { token: uuid, document }, event, ask) {
    const activity = card.getAssociatedActivity({ scaled: true }) ?? card.getAssociatedActivity();
    const { abilities } = document.actor.system;
    const bonus = id => { const save = abilities?.[id]?.save; return Number(save?.value ?? save) || 0; };
    const ability = [...activity.save.ability].sort((a, b) => bonus(b) - bonus(a))[0];
    const buttons = card.system?.buttons?.filter(({ action }) => action === 'rollSave') ?? [];
    const target = buttons.find(({ dataset }) => dataset.ability === ability)?.dataset.dc ?? activity.save.dc.value;
    const config = { event, ability, target };
    const extra = CONFIG.Dice.BasicRoll.replaceFormulaData(activity.save.bonus ?? '', activity.getRollData(), { missing: 0 });
    const parts = CONFIG.Dice.BasicRoll.constructParts({ activityBonus: extra });
    if (parts.parts.length) config.rolls = [parts];
    const speaker = ChatMessage.implementation.getSpeaker({ actor: document.actor, scene: document.parent, token: document });
    const data = card.system?.outcomes
        ? { speaker, system: { ...activity.messageSources, origin: card.id } }
        : { speaker, 'flags.dnd5e.originatingMessage': card.id };
    const rolls = await document.actor.rollSavingThrow(config, ask ? {} : { configure: false }, { data });
    // A roll replaces what was said before.
    if (rolls?.length && card.flags?.[MODULE_ID]?.saves?.[flagKey(uuid)]?.outcome) await setSave(card, uuid, null);
}

function saveActions(card, section, actions) {
    const [savers, outcomes, all] = [saversOf(card), outcomesOf(card), seesOutcomes(card)];
    const rows = savers.filter(({ document }) => document.isOwner || (all && (game.user.isGM || !document.hidden)));
    if (rows.length) {
        const list = make('div', { className: 'saves' });
        for (const saver of rows) {
            const { token: uuid, document } = saver;
            const outcome = outcomes.get(uuid);
            const row = make('div', { className: `save ${outcome ?? ''}` });
            row.append(make('span', { className: 'who', textContent: document.name, title: document.name }));
            if (document.isOwner) {
                const again = button(`roll.${uuid}`, symbol('fa-dice-d20'), '', event => rollSave(card, saver, event, true), { title: t('HITB.RollSave', { name: document.name }) });
                again.ariaLabel = again.title;
                row.append(again);
            }
            const byHand = card.flags?.[MODULE_ID]?.saves?.[flagKey(uuid)]?.outcome;
            for (const [value, icon, label] of [['success', 'fa-check', 'HITB.Passed'], ['failure', 'fa-xmark', 'HITB.Failed']]) {
                const element = button(`${value}.${uuid}`, symbol(icon), t(label), () => setSave(card, uuid, byHand === value ? null : value), {
                    className: `toggle ${value}`, disabled: !document.isOwner && !card.isOwner, title: `${document.name}: ${t(label)}`
                });
                element.ariaPressed = String(outcome === value);
                row.append(element);
            }
            list.append(row);
        }
        section.prepend(list);
    }
    const rest = game.user.isGM ? savers.filter(({ token, document }) => !outcomes.has(token) && !document.actor.hasPlayerOwner) : [];
    if (rest.length) actions.append(button('rest', symbol('fa-dice-d20'), t('HITB.RollRest', { count: rest.length }), async event => {
        for (const saver of rest) await rollSave(card, saver, event, false);
    }, { title: rest.map(({ document }) => document.name).join(', ') }));
    if (card.isOwner && all) giveActions(card, section, actions, effectsOf(card));
}

/** Lets dnd5e count what was set by hand, so its damage is halved for those too. */
function countByHand() {
    const usage = CONFIG.ChatMessage.dataModels?.usage?.prototype;
    const rolled = usage && Object.getOwnPropertyDescriptor(usage, 'outcomes');
    if (!rolled?.get) return;
    Object.defineProperty(usage, 'outcomes', { ...rolled, get() { return mergeOutcomes(rolled.get.call(this), this.parent.flags?.[MODULE_ID]?.saves); } });
}

Hooks.on('updateChatMessage', (card, changes) => {
    if (!changes.flags?.[MODULE_ID]?.saves) return;
    // The damage already rolled shows who takes half.
    for (const message of card.getAssociatedRolls?.('damage') ?? []) ui.chat?.updateMessage(message);
});
for (const hook of ['createChatMessage', 'updateChatMessage', 'deleteChatMessage']) Hooks.on(hook, message => {
    if (!message.isRoll) return;
    const origin = cardOrigin(message);
    if (origin !== message && isSave(origin)) { changed.cards.add(origin.id); redrawSoon(); }
});


// ── Areas ────────────────────────────────────────────────────────────────────────────────────────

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
    if (!setting('enabled') || !card.isContentVisible) return;
    if (!card.isOwner && !(isSave(card) && saversOf(card).some(({ document }) => document.isOwner))) return;
    // An area can be removed from the spell's card and from its damage, not from each saving throw.
    const spell = !card.isRoll || card.type === 'damage' || card.flags?.dnd5e?.roll?.type === 'damage';
    if (!isAttack(card) && !isSave(card) && !(spell && card.getAssociatedActivity?.()?.target?.template?.type)) return;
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
const changed = { actors: new Set(), cards: new Set(), areas: false, timer: null };

function redrawSoon() {
    changed.timer ??= setTimeout(() => {
        const { actors, cards, areas } = changed;
        Object.assign(changed, { actors: new Set(), cards: new Set(), areas: false, timer: null });
        // A long evening has hundreds of cards, so only those it concerns.
        redraw(card => cards.has(card.id) || (areas && !isAttack(card))
            || (actors.size > 0 && targetsOf(card).some(target => actors.has(actorOf(target)?.uuid))));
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
Hooks.once('setup', () => { showResults(); countByHand(); });

Hooks.once('init', () => {
    CONFIG.queries[`${MODULE_ID}.save`] = saveQuery;
    const { BooleanField } = foundry.data.fields;
    const add = (key, scope, options = {}) => game.settings.register(MODULE_ID, key, {
        name: `HITB.Setting.${key}`, hint: `HITB.Setting.${key}Hint`, scope, config: true, type: new BooleanField({ initial: true }), ...options
    });
    add('statuses', 'world');
    add('results', 'world', { onChange: showResults });
    add('enabled', 'user');
});
