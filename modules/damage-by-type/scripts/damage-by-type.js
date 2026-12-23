const MODULE_ID = 'damage-by-type';

// dnd5e floats one number over a token when its hit points change: the total, in red. This splits it
// by damage type, each in its own colour.
//
// Only the client that applies the damage knows the types, so they travel in the options of the HP
// update, which Foundry hands to every client:
//   dnd5e.calculateDamage → preApplyDamage → Actor#_preUpdate (types go into the options)
//   → Actor#_onUpdate on every client → Actor5e#_displayTokenEffect (our numbers, or dnd5e's own)
// Whatever has no type, like hit points typed on a sheet, keeps the number dnd5e draws.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/**
 * What was dealt per damage type, the most first: [{ type: 'fire', value: 4 }]. Healing and damage
 * without a type are left out. Empty when a part has no type, because the split would then hide
 * some of the damage.
 */
export function splitDamage(damages, damageTypes) {
    const sums = new Map();
    for (const { type, value } of damages ?? []) {
        if (!value || !Number.isFinite(value)) continue;
        if (!Object.hasOwn(damageTypes, type ?? '')) return [];
        sums.set(type, (sums.get(type) ?? 0) + value);
    }
    const parts = [...sums].map(([type, value]) => ({ type, value })).filter(p => p.value > 0);
    return parts.sort((a, b) => b.value - a.value);
}

/** Whole numbers per part that still add up to the whole total, the way dnd5e rounds it. */
export function roundParts(parts) {
    const total = Math.trunc(parts.reduce((sum, p) => sum + p.value, 0) + 1e-9);
    const rounded = parts.map(p => ({ ...p, value: Math.trunc(p.value) }));
    let rest = total - rounded.reduce((sum, p) => sum + p.value, 0);
    const byFraction = parts.map((p, i) => [p.value % 1, i]).sort((a, b) => b[0] - a[0]);
    for (const [, i] of byFraction) {
        if (rest <= 0) break;
        rounded[i].value += 1;
        rest -= 1;
    }
    return rounded.filter(p => p.value > 0);
}

/** How bright a 0xRRGGBB colour looks, from 0 (black) to 1 (white). */
export function luminance(color) {
    const channel = shift => {
        const c = ((color >> shift) & 255) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/**
 * The colour, mixed with white until it reads against the black outline. dnd5e's dark blue for
 * bludgeoning and dark red for slashing are made for a light sheet.
 */
export function readable(color, least = 0.2) {
    const mix = share => [16, 8, 0].reduce((sum, shift) => {
        const c = (color >> shift) & 255;
        return sum + (Math.round(c + (255 - c) * share) << shift);
    }, 0);
    let share = 0;
    while (share < 1 && luminance(mix(share)) < least) share += 0.05;
    return mix(Math.min(1, share));
}

/** Font size in pixels: bigger for blows that take a bigger share of the hit points. */
export function fontSize(value, max, scale = 100) {
    const share = max > 0 ? Math.min(1, Math.abs(value) / max) : 0;
    return Math.round((20 + 28 * share) * scale / 100);
}

/** Takes the first entry that matches out of a list, along with those before it and stale ones. */
export function takeMatching(list, matches, now, maxAge = 5000) {
    const fresh = list.filter(entry => now - entry.time <= maxAge);
    const i = fresh.findIndex(matches);
    list.splice(0, list.length, ...(i < 0 ? fresh : fresh.slice(i + 1)));
    return i < 0 ? null : fresh[i];
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

/** Per actor: the damage worked out last, damage about to be saved, and damage about to be drawn. */
const calculated = new WeakMap();
const applying = new WeakMap();
const arriving = new WeakMap();

const queue = (map, actor) => {
    if (!map.has(actor)) map.set(actor, []);
    return map.get(actor);
};

const hpOf = data => foundry.utils.getProperty(data, 'system.attributes.hp');

// Also runs for the previews in the damage tray, so it only remembers.
Hooks.on('dnd5e.calculateDamage', (actor, damages) => { calculated.set(actor, damages); });

Hooks.on('dnd5e.preApplyDamage', (actor, amount, updates) => {
    const damages = calculated.get(actor);
    calculated.delete(actor);
    if (!(amount > 0)) return;
    const parts = roundParts(splitDamage(damages, CONFIG.DND5E.damageTypes));
    if (parts.length) queue(applying, actor).push({ parts, updates, time: Date.now() });
});

/** Puts the types into the options of the update that carries this damage. */
function rememberTypes(actor, changes, options) {
    const list = applying.get(actor);
    const hp = hpOf(changes);
    if (!list?.length || !hp || !options) return;
    const now = actor.system.attributes.hp;
    const after = { value: hp.value ?? now.value, temp: (hp.temp ?? now.temp) || 0 };
    const entry = takeMatching(list, e => (e.updates['system.attributes.hp.value'] ?? now.value) === after.value
        && ((e.updates['system.attributes.hp.temp'] ?? now.temp) || 0) === after.temp, Date.now());
    if (entry) options[MODULE_ID] = { parts: entry.parts };
}

/** Whether what came over the network is a list of parts we can draw. */
function validParts(parts) {
    return Array.isArray(parts) && parts.length > 0
        && parts.every(p => Object.hasOwn(CONFIG.DND5E.damageTypes, p?.type) && Number.isFinite(p.value));
}

/** Floats the numbers over one token, each in its own row. */
function drawParts(token, parts, max) {
    const scale = game.settings.get(MODULE_ID, 'size');
    const withName = game.settings.get(MODULE_ID, 'names');
    const ui = canvas.dimensions.uiScale ?? 1;
    const format = new Intl.NumberFormat(game.i18n.lang);
    let offset = 0;
    // The biggest starts on top; every row travels the same way, so they never run into each other.
    for (const { type, value } of [...parts].reverse()) {
        const config = CONFIG.DND5E.damageTypes[type];
        const size = fontSize(value, max, scale);
        const label = withName ? ` ${game.i18n.localize(config.label)}` : '';
        canvas.interface.createScrollingText({ x: token.center.x, y: token.center.y - offset }, `−${format.format(value)}${label}`, {
            anchor: CONST.TEXT_ANCHOR_POINTS.TOP,
            duration: 2500,
            distance: 90 * ui,
            fontSize: size,
            fill: readable(Number(foundry.utils.Color.from(config.color ?? 0xFF0000))),
            stroke: 0x000000,
            strokeThickness: 4
        });
        offset += size * 1.15 * ui;
    }
}

/** Draws the typed numbers for this change. False leaves it to dnd5e. */
function display(actor, changes) {
    const list = arriving.get(actor);
    if (!list?.length || !(changes?.total < 0)) return false;
    const entry = takeMatching(list, e => e.total === changes.total, Date.now());
    if (!entry || !game.settings.get(MODULE_ID, 'enabled')) return false;
    const tokens = actor.isToken ? [actor.token] : actor.getActiveTokens(true, true);
    for (const token of tokens) {
        // The same tokens dnd5e would draw on, with the same flash of the ring.
        if (!token?.object?.visible || token.isSecret) continue;
        if (token.hasDynamicRing) token.flashRing('damage');
        drawParts(token.object, entry.parts, actor.system.attributes.hp.max);
    }
    return true;
}

/** Wraps a method of the system's actor class, through libWrapper when it is there. */
function wrap(method, wrapper, type = 'WRAPPER') {
    if (typeof libWrapper !== 'undefined') {
        libWrapper.register(MODULE_ID, `CONFIG.Actor.documentClass.prototype.${method}`, wrapper, type);
        return;
    }
    const proto = CONFIG.Actor.documentClass.prototype;
    const original = proto[method];
    proto[method] = function (...args) { return wrapper.call(this, original.bind(this), ...args); };
}

Hooks.once('init', () => {
    game.settings.register(MODULE_ID, 'enabled', {
        name: 'DBT.Enabled', hint: 'DBT.EnabledHint',
        scope: 'client', config: true, type: Boolean, default: true
    });
    game.settings.register(MODULE_ID, 'names', {
        name: 'DBT.Names', hint: 'DBT.NamesHint',
        scope: 'client', config: true, type: Boolean, default: true
    });
    game.settings.register(MODULE_ID, 'size', {
        name: 'DBT.Size', hint: 'DBT.SizeHint',
        scope: 'client', config: true, type: new foundry.data.fields.NumberField({ required: true, nullable: false, min: 50, max: 250, step: 10, initial: 100 })
    });
});

Hooks.once('setup', () => {
    if (typeof CONFIG.Actor.documentClass.prototype._displayTokenEffect !== 'function') {
        console.warn(`${MODULE_ID} | this version of the D&D 5e system draws its numbers differently, so they stay as they are`);
        return;
    }
    wrap('_preUpdate', async function (wrapped, changes, options, user) {
        const allowed = await wrapped(changes, options, user);
        if (allowed !== false) rememberTypes(this, changes, options);
        return allowed;
    });
    wrap('_onUpdate', function (wrapped, changes, options, userId) {
        const parts = options?.[MODULE_ID]?.parts;
        const before = options?.dnd5e?.hp;
        const hp = this.system?.attributes?.hp;
        if (before && hp && validParts(parts)) {
            const total = (hp.value - before.value) + ((hp.temp || 0) - (before.temp || 0));
            queue(arriving, this).push({ parts, total, time: Date.now() });
        }
        return wrapped(changes, options, userId);
    });
    wrap('_displayTokenEffect', function (wrapped, changes, ...args) {
        if (display(this, changes)) return;
        return wrapped(changes, ...args);
    }, 'MIXED');
});
