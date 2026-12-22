const MODULE_ID = 'hp-in-bar';

// The dnd5e attribute the numbers belong to. Any other bar keeps Foundry's plain look.
const HP_ATTRIBUTE = 'attributes.hp';

// Where the AC adjustment lives: one Active Effect per actor, found again by this flag.
const AC_BONUS_KEY = 'system.attributes.ac.bonus';
const AC_FLAG = 'acAdjustment';

// Badge colours: plain, and while an adjustment is on so nobody forgets the Shield spell.
const BADGE_FILL = 0x1f2633;
const BADGE_BORDER = 0xc9ced6;
const BADGE_BORDER_ADJUSTED = 0xf2c14e;

// One text style shared by every token, rebuilt only when a setting changes, and its blue twin
// for temp HP.
let style = null;
let tempStyle = null;
let styleVersion = 0;

// Settings read on every bar draw, cached so a redraw doesn't go through game.settings each time.
// Cleared by redrawAll, which every one of these settings calls on change.
let cfg = null;
function settings() {
    cfg ??= {
        visibleTo: game.settings.get(MODULE_ID, 'visibleTo'),
        acVisibleTo: game.settings.get(MODULE_ID, 'acVisibleTo'),
        tempText: game.settings.get(MODULE_ID, 'tempText'),
        tempShield: game.settings.get(MODULE_ID, 'tempShield'),
        fontSize: game.settings.get(MODULE_ID, 'fontSize')
    };
    return cfg;
}

// Settings
Hooks.once('init', () => {
    const { ColorField } = foundry.data.fields;

    game.settings.register(MODULE_ID, 'visibleTo', {
        name: 'HPINBAR.VisibleTo',
        hint: 'HPINBAR.VisibleToHint',
        scope: 'world', config: true, onChange: redrawAll, type: String, default: 'owner',
        choices: {
            owner: 'HPINBAR.VisibleToOwner',
            everyone: 'HPINBAR.VisibleToEveryone',
            gm: 'HPINBAR.VisibleToGM'
        }
    });
    game.settings.register(MODULE_ID, 'acVisibleTo', {
        name: 'HPINBAR.AcVisibleTo',
        hint: 'HPINBAR.AcVisibleToHint',
        scope: 'world', config: true, onChange: redrawAll, type: String, default: 'owner',
        choices: {
            owner: 'HPINBAR.VisibleToOwner',
            everyone: 'HPINBAR.VisibleToEveryone',
            gm: 'HPINBAR.VisibleToGM',
            off: 'HPINBAR.AcOff'
        }
    });
    game.settings.register(MODULE_ID, 'acWarning', {
        name: 'HPINBAR.AcWarning',
        hint: 'HPINBAR.AcWarningHint',
        scope: 'user', config: true, type: Boolean, default: false
    });
    game.settings.register(MODULE_ID, 'tempText', {
        name: 'HPINBAR.TempText',
        hint: 'HPINBAR.TempTextHint',
        scope: 'user', config: true, onChange: redrawAll, type: String, default: 'combined',
        choices: {
            combined: 'HPINBAR.TempTextCombined',
            separate: 'HPINBAR.TempTextSeparate',
            hidden: 'HPINBAR.TempTextHidden'
        }
    });
    game.settings.register(MODULE_ID, 'tempShield', {
        name: 'HPINBAR.TempShield',
        hint: 'HPINBAR.TempShieldHint',
        scope: 'user', config: true, onChange: redrawAll, type: Boolean, default: false
    });
    game.settings.register(MODULE_ID, 'fontSize', {
        name: 'HPINBAR.FontSize',
        hint: 'HPINBAR.FontSizeHint',
        scope: 'user', config: true, onChange: redrawAll, type: Number, default: 16,
        range: { min: 8, max: 48, step: 1 }
    });
    game.settings.register(MODULE_ID, 'textColor', {
        name: 'HPINBAR.TextColor',
        hint: 'HPINBAR.TextColorHint',
        scope: 'user', config: true, onChange: redrawAll,
        type: new ColorField({ nullable: false, initial: '#ffffff' }), default: '#ffffff'
    });
    game.settings.register(MODULE_ID, 'strokeColor', {
        name: 'HPINBAR.StrokeColor',
        hint: 'HPINBAR.StrokeColorHint',
        scope: 'user', config: true, onChange: redrawAll,
        type: new ColorField({ nullable: false, initial: '#000000' }), default: '#000000'
    });
    game.settings.register(MODULE_ID, 'strokeWidth', {
        name: 'HPINBAR.StrokeWidth',
        hint: 'HPINBAR.StrokeWidthHint',
        scope: 'user', config: true, onChange: redrawAll, type: Number, default: 4,
        range: { min: 0, max: 12, step: 1 }
    });
});

// Up to 1.3.0 the personal settings were 'client' scope, which Foundry keeps in the browser for
// every world at once, so turning the temp HP shield on in one world turned it on in all of them.
// They are 'user' scope now, kept per world. The old browser values move into the first world
// opened after the update and are then removed, so no other world picks them up.
const MOVED_TO_USER_SCOPE = ['acWarning', 'tempText', 'tempShield', 'fontSize', 'textColor', 'strokeColor', 'strokeWidth'];
Hooks.once('ready', async () => {
    for (const key of MOVED_TO_USER_SCOPE) {
        const storageKey = `${MODULE_ID}.${key}`;
        let raw;
        try { raw = window.localStorage.getItem(storageKey); } catch { return; }
        if (raw === null) continue;
        try {
            await game.settings.set(MODULE_ID, key, JSON.parse(raw));
        } catch (err) {
            console.warn(`${MODULE_ID} | Couldn't carry over the old '${key}' setting:`, err);
        }
        window.localStorage.removeItem(storageKey);
    }
});


// V13 Logic
function drawBarsWrapper(wrapped, ...args) {
    // Foundry draws the bars natively (with bar.clear() and positioning)
    const result = wrapped.call(this, ...args);

    try {
        // If token are not visible or have no bars -> skip
        if (!this.actor || this.document.displayBars === CONST.TOKEN_DISPLAY_MODES.NONE) {
            if (this.bars?._acBadge) this.bars._acBadge.visible = false;
            return result;
        }
        const allowed = canSeeNumbers(this);

        // Foundry interates over bar1 & bar2
        const { tempShield, tempText } = settings();
        const hp = this.actor.system?.attributes?.hp ?? {};
        ["bar1", "bar2"].forEach((b) => {
            const bar = this.bars[b];
            const attr = this.document.getBarAttribute(b);
            const isHP = isHPBar(attr) && bar.visible;

            // Measured once per draw, with our own pieces left out, so everything below follows
            // whatever size core (or the system) gives its bars.
            const bounds = bar._hpBounds = isHP ? barBounds(bar) : null;

            // The temp HP layer is part of the bar, so it follows the bar, not the numbers setting.
            drawTempShield(bar, isHP && tempShield ? hp : null, bounds);

            // not HP || invisible || not for this user -> disable text
            if (!allowed || !isHP) {
                if (bar._hpText) bar._hpText.visible = false;
                return;
            }

            const parts = hpLabel(barHP(attr, hp), tempText);
            const label = hpTextContainer(bar);
            label.visible = true;

            // Only touch what changed: assigning a style or text, even the same one, makes PIXI
            // render the text again, and Foundry redraws bars often. getStyle comes first: a scene
            // with another grid size bumps styleVersion there.
            const textStyle = getStyle();
            const key = `${parts.value}|${parts.temp}|${parts.max}|${styleVersion}`;
            if (label._key !== key) {
                label._key = key;
                setText(label._value, parts.value, textStyle);
                setText(label._temp, parts.temp ?? '', getTempStyle());
                setText(label._max, parts.max, textStyle);
                label._temp.visible = !!parts.temp;

                // Lay the pieces out left to right, centred as a whole.
                const pieces = [label._value, label._temp, label._max].filter(p => p.visible);
                const total = pieces.reduce((sum, p) => sum + p.width, 0);
                let x = -total / 2;
                for (const p of pieces) { p.x = x; x += p.width; }
            }

            // makes sure that text is over the graphics
            bar.sortableChildren = true;
            label.zIndex = 100;

            const width = bounds.width || this.w;
            label.position.set(bounds.x + width / 2, bounds.y + bounds.height / 2);
        });
    } catch (err) {
        console.error(`${MODULE_ID} | Error drawing HP text:`, err);
    }

    try {
        drawAcBadge(this);
    } catch (err) {
        console.error(`${MODULE_ID} | Error drawing AC badge:`, err);
    }

    return result;
}

/** A bar's drawn rectangle in its own coordinates, with everything we add left out. */
function barBounds(bar) {
    const ours = [bar._hpText, bar._tempShield].filter(c => c && !c.destroyed);
    const shown = ours.map(c => c.visible);
    ours.forEach(c => { c.visible = false; });
    const bounds = bar.getLocalBounds();
    ours.forEach((c, i) => { c.visible = shown[i]; });
    return bounds;
}

/**
 * How the scene's grid scales the interface: 1 at 100 px squares, 2 at 200 px. Core sizes its bars
 * by it, so the numbers and the shield do too, keeping them the same size against the token.
 */
function uiScale() {
    const d = canvas?.dimensions;
    return d?.uiScale || (d?.size ? d.size / 100 : 1);
}

/**
 * The resolution our text is rendered at: enough for the closest zoom on this screen, so it stays
 * sharp instead of being a small texture stretched up. Capped, as the texture grows with it.
 */
function textResolution() {
    const zoom = CONFIG.Canvas?.maxZoom ?? 3;
    const dpr = window.devicePixelRatio || 1;
    return Math.min(6, Math.max(2, Math.ceil(zoom * dpr)));
}

/** A text object for our labels, rendered at our own resolution rather than the screen's. */
function newText() {
    const TextClass = foundry.canvas.containers?.PreciseText ?? PIXI.Text;
    const text = new TextClass('', getStyle());
    // PreciseText would pick its own resolution and undo ours.
    if ('_autoResolution' in text) text._autoResolution = false;
    text.resolution = textResolution();
    return text;
}

/** Sets a text's content and style only if they differ, so PIXI doesn't render it again. */
function setText(text, content, textStyle) {
    const resolution = textResolution();
    if (text.resolution !== resolution) text.resolution = resolution;
    if (text.text !== content) text.text = content;
    if (text.style !== textStyle) text.style = textStyle;
}

/**
 * The numbers for the HP text. dnd5e's bar already counts temp HP into its value, so the actor's own
 * HP is the base; taking the bar's value counted the temp HP twice (3 temp HP showed as 6).
 */
export function barHP(attr, hp = {}) {
    const temp = Number(hp.temp) || 0;
    const value = Number.isFinite(Number(hp.value)) && hp.value !== null
        ? Number(hp.value)
        : (Number(attr.value) || 0) - temp;
    return { value, max: attr.max, temp };
}

/** The HP text as three pieces, so the temp HP can have a colour of its own. */
function hpTextContainer(bar) {
    let label = bar._hpText;
    if (label && !label.destroyed && label._value) return label;
    if (label && !label.destroyed) label.destroy();
    label = new PIXI.Container();
    label.eventMode = 'none';
    for (const key of ['_value', '_temp', '_max']) {
        label[key] = label.addChild(newText());
        label[key].anchor.set(0, 0.5);
    }
    bar._hpText = bar.addChild(label);
    return label;
}

/**
 * The HP text in pieces, so temp HP can have a colour of its own. With 100 temp HP on 243:
 * - `separate`: `243 +100 / 243`, the `+100` in blue
 * - `combined`: `343 / 243`, temp HP counted into the first number
 * - `hidden`:   `243 / 243`, temp HP left to the bar
 */
export function hpLabel({ value, max, temp }, mode = 'combined') {
    const t = Number(temp) || 0;
    if (t > 0 && mode === 'separate') return { value: `${value} `, temp: `+${t}`, max: ` / ${max}` };
    if (t > 0 && mode === 'combined') return { value: `${(Number(value) || 0) + t}`, temp: null, max: ` / ${max}` };
    return { value: `${value}`, temp: null, max: ` / ${max}` };
}

/**
 * How much of the bar the temp HP covers, the way dnd5e measures it: against the maximum plus
 * any temporary maximum, never more than the whole bar.
 */
export function tempFraction({ temp, max, tempmax }) {
    const t = Number(temp) || 0;
    const displayMax = (Number(max) || 0) + Math.max(0, Number(tempmax) || 0);
    if (t <= 0 || displayMax <= 0) return 0;
    return Math.min(t, displayMax) / displayMax;
}

/** The colour dnd5e uses for temp HP, so ours matches its stripe and any palette it swaps in. */
function tempColor() {
    return CONFIG.DND5E?.tokenHPColors?.temp ?? 0x66ccff;
}

/**
 * A see-through blue layer over the bar for temp HP, full height with a light edge, reading as a
 * shield over the green. It sits above dnd5e's thin stripe and below the numbers.
 */
function drawTempShield(bar, hp, b) {
    const fraction = hp && b ? tempFraction(hp) : 0;
    let shield = bar._tempShield;
    if (!fraction) {
        if (shield && !shield.destroyed) shield.visible = false;
        return;
    }
    if (!shield || shield.destroyed) {
        shield = bar._tempShield = bar.addChild(new PIXI.Graphics());
        bar.sortableChildren = true;
        shield.zIndex = 50;
    }
    shield.visible = true;
    const s = canvas?.dimensions?.uiScale ?? 1;
    const key = `${b.x},${b.y},${b.width},${b.height},${fraction},${s},${tempColor()}`;
    if (shield._key === key) return;
    shield._key = key;

    const inset = s;
    const w = Math.max(0, b.width * fraction - 2 * inset);
    const h = Math.max(0, b.height - 2 * inset);
    shield.clear();
    shield.lineStyle(Math.max(1, s), 0xe6f7ff, 0.9);
    shield.beginFill(tempColor(), 0.55);
    shield.drawRoundedRect(b.x + inset, b.y + inset, w, h, 2 * s);
    shield.endFill();
}


// AC badge
// A small shield with the AC, pinned to the left end of bar1. It lives in the token's bars
// container, so it shows and hides with the bars (hover, owner, always).
function drawAcBadge(token) {
    const bars = token.bars;
    if (!bars) return;
    const ac = readAc(token.actor);
    const show = ac && canSee(token, 'acVisibleTo');

    if (!show) {
        if (bars._acBadge) bars._acBadge.visible = false;
        return;
    }

    let badge = bars._acBadge;
    if (!badge || badge.destroyed) {
        badge = new PIXI.Container();
        badge.eventMode = 'none';
        badge._shape = badge.addChild(new PIXI.Graphics());
        badge._text = badge.addChild(newText());
        badge._text.anchor.set(0.5, 0.5);
        bars._acBadge = bars.addChild(badge);
        bars.sortableChildren = true;
        badge.zIndex = 200;
    }

    // Sized from the HP font, so one setting scales both, and with the grid like the bars.
    const size = settings().fontSize * uiScale();
    const w = Math.round(size * 1.6);
    const h = Math.round(size * 1.8);
    const adjusted = ac.adjustment !== 0;

    // Redrawn only when something on it changed; Foundry redraws bars far more often than that.
    // getStyle comes first: a scene with another grid size bumps styleVersion there.
    const textStyle = getStyle();
    const key = `${ac.value}|${Math.sign(ac.adjustment)}|${size}|${styleVersion}`;
    if (badge._key !== key) {
        badge._key = key;
        badge._shape.clear();
        badge._shape.lineStyle(Math.max(1, size / 8), adjusted ? BADGE_BORDER_ADJUSTED : BADGE_BORDER, 1);
        badge._shape.beginFill(BADGE_FILL, 0.9);
        drawShield(badge._shape, w, h);
        badge._shape.endFill();

        if (adjusted) drawSign(badge._shape, w / 2, -h / 2, size * 0.36, ac.adjustment > 0);

        setText(badge._text, String(ac.value), textStyle);
        badge._text.scale.set(0.8);
        badge._text.position.set(0, -h * 0.06);
    }

    // Just left of bar1, overlapping it only a little so the numbers stay clear, vertically on
    // its middle. No bar1 → just left of the token's bottom-left corner.
    const overlap = w * 0.2;
    const bar = bars.bar1;
    if (bar?.visible) {
        const b = bar._hpBounds ?? barBounds(bar);
        badge.position.set(bar.x + b.x - w / 2 + overlap, bar.y + b.y + b.height / 2);
    } else {
        badge.position.set(-w / 2 + overlap, token.h - h / 2);
    }
    badge.visible = true;
}

/** A heater shield centred on 0,0: flat top, sides that curve into a point at the bottom. */
function drawShield(g, w, h) {
    const x = w / 2, top = -h / 2, bottom = h / 2, shoulder = top + h * 0.45;
    g.moveTo(-x, top);
    g.lineTo(x, top);
    g.lineTo(x, shoulder);
    g.quadraticCurveTo(x, bottom - h * 0.15, 0, bottom);
    g.quadraticCurveTo(-x, bottom - h * 0.15, -x, shoulder);
    g.closePath();
}

/** A small disc with a plus or minus, so an adjusted AC doesn't rest on the border colour alone. */
function drawSign(g, x, y, r, plus) {
    g.lineStyle(0);
    g.beginFill(BADGE_BORDER_ADJUSTED);
    g.drawCircle(x, y, r);
    g.endFill();
    const arm = r * 0.6;
    g.lineStyle(Math.max(1, r * 0.35), BADGE_FILL, 1);
    g.moveTo(x - arm, y);
    g.lineTo(x + arm, y);
    if (!plus) return;
    g.moveTo(x, y - arm);
    g.lineTo(x, y + arm);
}

/** The actor's derived AC, its active adjustment and any manual override, or null if it has none. */
function readAc(actor) {
    const ac = actor?.system?.attributes?.ac;
    if (!ac || !Number.isFinite(ac.value)) return null;
    const effect = adjustmentEffect(actor);
    const override = Number.isFinite(ac.override) ? ac.override : null;
    return { value: ac.value, adjustment: effect ? adjustmentOf(effect) : 0, override, effect };
}

function adjustmentEffect(actor) {
    return actor.effects.find(e => e.getFlag(MODULE_ID, AC_FLAG)) ?? null;
}

/** What the effect actually adds, read from its change so edits on the sheet count too. */
export function adjustmentOf(effect) {
    if (effect.disabled) return 0;
    const changes = effect.system?.changes ?? effect.changes ?? [];
    const value = Number(changes.find(c => c.key === AC_BONUS_KEY)?.value);
    return Number.isFinite(value) ? value : 0;
}

/**
 * What an AC edit means. `+2`/`-2` shift the adjustment; a bare number is the AC you want, kept
 * as the difference from now; `0`, `=` or nothing clears it. With a manual override set, the
 * system ignores bonuses, so edits go to the override instead.
 * @returns {{action: 'none'|'clear'|'adjust'|'override', adjustment?: number, override?: number}}
 */
export function planAcEdit(input, { value, adjustment = 0, override = null }) {
    const raw = String(input ?? '').trim().replace(/\s+/g, '');
    if (raw === '' || raw === '=' || raw === '0') return adjustment ? { action: 'clear' } : { action: 'none' };

    const match = /^([+-])?(\d+)$/.exec(raw);
    if (!match) return { action: 'none' };
    const n = Number(match[2]);
    const delta = match[1] ? (match[1] === '-' ? -n : n) : null;

    if (override !== null) {
        const next = Math.max(0, delta === null ? n : override + delta);
        return next === override ? { action: 'none' } : { action: 'override', override: next };
    }

    const next = delta === null ? adjustment + (n - value) : adjustment + delta;
    if (next === adjustment) return { action: 'none' };
    return next === 0 ? { action: 'clear' } : { action: 'adjust', adjustment: next };
}

/** The effect data for an adjustment, in the shape this core generation expects. */
export function adjustmentEffectData(adjustment, { generation, name, addMode }) {
    const change = generation >= 14
        ? { key: AC_BONUS_KEY, type: 'add', value: adjustment }
        : { key: AC_BONUS_KEY, mode: addMode, value: String(adjustment) };
    const data = {
        name,
        img: 'icons/magic/defensive/shield-barrier-blue.webp',
        disabled: false,
        flags: { [MODULE_ID]: { [AC_FLAG]: true } }
    };
    if (generation >= 14) data.system = { changes: [change] };
    else data.changes = [change];
    return data;
}

async function applyAcEdit(actor, input) {
    const ac = readAc(actor);
    if (!ac) return;
    const plan = planAcEdit(input, ac);

    if (plan.action === 'none') return;
    if (plan.action === 'override') {
        await actor.update({ 'system.attributes.ac.override': plan.override });
        return;
    }
    if (plan.action === 'clear') {
        await ac.effect?.delete();
        return;
    }

    const data = adjustmentEffectData(plan.adjustment, {
        generation: game.release.generation,
        name: game.i18n.localize('HPINBAR.AcAdjustment'),
        addMode: CONST.ACTIVE_EFFECT_MODES?.ADD
    });
    if (ac.effect) {
        const update = { disabled: false };
        if (data.system) update['system.changes'] = data.system.changes;
        else update.changes = data.changes;
        await ac.effect.update(update);
    } else {
        await actor.createEmbeddedDocuments('ActiveEffect', [data]);
    }

    // If the system didn't add it up as expected (an older dnd5e, a calc that ignores bonuses),
    // say so, but only for players who asked: effects that move AC on their own trip it too.
    if (!game.settings.get(MODULE_ID, 'acWarning')) return;
    const expected = ac.value + (plan.adjustment - ac.adjustment);
    const now = actor.system.attributes.ac.value;
    if (now !== expected) {
        ui.notifications.warn(game.i18n.format('HPINBAR.AcMismatch', { expected, now }));
    }
}


// Token HUD: an AC box under the HP box, for anyone who can edit the actor.
Hooks.on('renderTokenHUD', (hud, html) => {
    try {
        const root = html instanceof HTMLElement ? html : html?.[0];
        const token = hud.object;
        const actor = token?.actor;
        const ac = readAc(actor);
        if (!root || !ac || !actor.isOwner || !canSee(token, 'acVisibleTo')) return;
        root.querySelector('.hp-in-bar-ac')?.remove();

        const box = document.createElement('div');
        box.className = 'attribute hp-in-bar-ac';
        box.style.position = 'absolute';
        box.style.boxSizing = 'border-box';

        // The shield hangs off the box's left edge, so the box itself can match the HP box.
        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-shield-halved';
        icon.style.color = ac.adjustment ? '#f2c14e' : 'inherit';
        Object.assign(icon.style, { position: 'absolute', right: '100%', top: '50%',
            transform: 'translateY(-50%)', marginRight: '6px' });

        const input = document.createElement('input');
        input.type = 'text';
        input.value = String(ac.value);
        Object.assign(input.style, { textAlign: 'center', width: '100%', height: '100%', boxSizing: 'border-box' });
        input.dataset.tooltip = acTooltip(ac);
        input.setAttribute('aria-label', game.i18n.localize('HPINBAR.AcLabel'));
        box.append(icon, input);

        // Next to the HP box if there is one, else at the bottom of the middle column.
        const hpInput = root.querySelector('input[name="bar1.value"]');
        const anchor = hpInput?.closest('.attribute') ?? null;
        const column = anchor?.parentElement ?? root.querySelector('.col.middle') ?? root;
        column.append(box);
        if (anchor) {
            placeUnder(box, anchor, column);
            // The HUD may still be laying itself out; measure again once it has.
            requestAnimationFrame(() => placeUnder(box, anchor, column));
        } else {
            box.style.left = '0';
            box.style.right = '0';
            box.style.top = '100%';
        }

        // Ours alone: keep the HUD's own form from seeing these events.
        let done = false;
        const commit = () => {
            if (done) return;
            done = true;
            applyAcEdit(actor, input.value).catch(err => console.error(`${MODULE_ID} | AC edit failed:`, err));
        };
        input.addEventListener('focus', () => input.select());
        input.addEventListener('change', ev => ev.stopPropagation());
        input.addEventListener('keydown', ev => {
            ev.stopPropagation();
            if (ev.key === 'Enter') { ev.preventDefault(); commit(); input.blur(); }
            if (ev.key === 'Escape') { ev.preventDefault(); done = true; input.value = String(ac.value); input.blur(); }
        });
        input.addEventListener('blur', commit);
    } catch (err) {
        console.error(`${MODULE_ID} | Error adding the AC box to the token HUD:`, err);
    }
});

/**
 * Puts the box exactly under the HP box, measured where the HP box really is on screen. Core
 * centres it with CSS (transforms, margins), so its offsetLeft says nothing, and the HUD is
 * scaled with the canvas zoom, so screen pixels get divided back into the column's own.
 */
function placeUnder(box, anchor, column) {
    if (!box.isConnected) return;
    // Absolute positions count from the box's containing block, which may not be the column.
    const origin = box.offsetParent ?? column;
    const a = anchor.getBoundingClientRect();
    const c = origin.getBoundingClientRect();
    if (!a.width || !origin.offsetWidth) return;
    const scale = c.width / origin.offsetWidth || 1;
    const gap = 6;
    box.style.left = `${(a.left - c.left) / scale - origin.clientLeft}px`;
    box.style.top = `${(a.bottom - c.top) / scale - origin.clientTop + gap}px`;
    box.style.width = `${a.width / scale}px`;
    box.style.height = `${a.height / scale}px`;
}

function acTooltip(ac) {
    const i18n = game.i18n;
    if (ac.override !== null) return i18n.format('HPINBAR.AcTooltipOverride', { value: ac.value });
    if (!ac.adjustment) return i18n.localize('HPINBAR.AcTooltip');
    const sign = ac.adjustment > 0 ? '+' : '−';
    return i18n.format('HPINBAR.AcTooltipAdjusted', {
        base: ac.value - ac.adjustment, adjustment: `${sign}${Math.abs(ac.adjustment)}`
    });
}


// AC follows armour, items and effects, not just actor fields, so redraw on those too.
for (const hook of ['updateActor', 'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect',
    'createItem', 'updateItem', 'deleteItem']) {
    Hooks.on(hook, doc => {
        const actor = doc instanceof Actor ? doc : (doc.parent instanceof Actor ? doc.parent : doc.parent?.actor);
        actor?.getActiveTokens?.().forEach(t => t.renderFlags?.set({ refreshBars: true }));
    });
}

/** Whether a bar shows dnd5e hit points with a maximum worth dividing by. */
export function isHPBar(attr) {
    return !!attr && attr.type === 'bar' && attr.attribute === HP_ATTRIBUTE && attr.max > 0;
}

/** Whether this user gets the numbers on this token, per the world's setting. */
function canSeeNumbers(token) {
    return canSee(token, 'visibleTo');
}

function canSee(token, setting) {
    return numbersVisible(settings()[setting], {
        isGM: game.user.isGM,
        isOwner: token.document.isOwner
    });
}

export function numbersVisible(visibleTo, { isGM, isOwner }) {
    if (visibleTo === 'off') return false;
    if (visibleTo === 'everyone') return true;
    if (visibleTo === 'gm') return isGM;
    return isGM || isOwner;
}


// Patching & Cleanup
// Wrapped at setup, after libWrapper is ready and before the canvas draws its first token.
Hooks.once('setup', () => {
    // V13 token path for libWrapper
    const target = 'foundry.canvas.placeables.Token.prototype.drawBars';
    const TokenClass = foundry.canvas.placeables.Token;

    if (typeof libWrapper !== 'undefined') {
        libWrapper.register(MODULE_ID, target, drawBarsWrapper, 'WRAPPER');
    } else {
        const orig = TokenClass.prototype.drawBars;
        TokenClass.prototype.drawBars = function (...args) {
            return drawBarsWrapper.call(this, orig, ...args);
        };
    }
});


// Helpers
// any changes in settings render token fresh aswell. Every setting calls this from onChange,
// which fires for client settings too (updateSetting only fires for world ones).
function redrawAll() {
    style = tempStyle = cfg = null;
    styleVersion++;
    if (canvas?.ready) canvas.tokens.placeables.forEach(t => t.renderFlags?.set({ refreshBars: true }));
}

// The grid scale the style was built for; a scene with another grid size rebuilds it.
let styleScale = null;

/**
 * The HP text style. Font size and outline are set for a 100 px grid and scaled with the scene's
 * grid in the font itself, not by stretching the finished text, so it renders sharp at any size.
 */
function getStyle() {
    const s = uiScale();
    if (style && styleScale !== s) {
        style = tempStyle = null;
        styleVersion++;
    }
    styleScale = s;
    style ??= new PIXI.TextStyle({
        fontFamily: 'Signika, Arial, sans-serif',
        fontSize: game.settings.get(MODULE_ID, 'fontSize') * s,
        fill: cssColor(game.settings.get(MODULE_ID, 'textColor'), '#ffffff'),
        stroke: cssColor(game.settings.get(MODULE_ID, 'strokeColor'), '#000000'),
        strokeThickness: game.settings.get(MODULE_ID, 'strokeWidth') * s,
        // Round joins keep the outline from spiking out at sharp corners.
        lineJoin: 'round',
        align: 'center'
    });
    return style;
}

function getTempStyle() {
    if (!tempStyle) {
        tempStyle = getStyle().clone();
        tempStyle.fill = foundry.utils.Color.from(tempColor()).css;
    }
    return tempStyle;
}

/** A setting's colour as #rrggbb, whether it comes back as a string or a Color. */
function cssColor(value, fallback) {
    try {
        const color = foundry.utils.Color.from(value);
        return color.valid ? color.css : fallback;
    } catch {
        return fallback;
    }
}
