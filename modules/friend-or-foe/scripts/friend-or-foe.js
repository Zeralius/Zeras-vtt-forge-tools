const MODULE_ID = 'friend-or-foe';

// Foundry tells friend from foe by the colour of a border, red against green, and only while the
// mouse is on the token. This puts a badge into the top right corner of each: a star for foes, a
// circle for friends, a square for everyone else. The same shape stands in the combat tracker.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** What a token's disposition is called here. A secret one is told to nobody but its owners. */
export function sideOf(disposition, { mayKnow = false } = {}) {
    const { SECRET, HOSTILE, NEUTRAL, FRIENDLY } = CONST.TOKEN_DISPOSITIONS;
    if (disposition === SECRET) return mayKnow ? 'secret' : null;
    return { [HOSTILE]: 'foe', [NEUTRAL]: 'neutral', [FRIENDLY]: 'friend' }[disposition] ?? null;
}

/** The corners of a side's shape around 0,0 as [x, y]. A friend's has none, it's a circle. */
export function corners(side, r) {
    const around = (count, radius, turn = -90) => Array.from({ length: count }, (_, i) => {
        const angle = ((turn + (i * 360) / count) * Math.PI) / 180;
        const at = radius(i);
        return [Math.round(Math.cos(angle) * at * 100) / 100, Math.round(Math.sin(angle) * at * 100) / 100];
    });
    if (side === 'foe') return around(8, i => (i % 2 ? r * 0.45 : r * 1.2));
    if (side === 'neutral') return around(4, () => r * 1.2, -45);
    if (side === 'secret') return around(3, () => r * 1.15);
    return [];
}

/** How big a badge gets: by the map's grid, but never too big for a tiny creature. */
export function badgeRadius(grid, width, scale = 1) {
    return Math.min(grid * 0.12, width * 0.24) * scale;
}


// ── On the map ───────────────────────────────────────────────────────────────────────────────────

const FILL = { foe: 0xb8440f, friend: 0x1f5f9e, neutral: 0x3b3838, secret: 0x3b3838 };
const SIZES = { small: 0.8, medium: 1, large: 1.4 };
const setting = key => game.settings.get(MODULE_ID, key);
const knownSide = token => sideOf(token.disposition, { mayKnow: token.isOwner });

function drawBadge(token) {
    const side = token.isPreview || !setting('tokens') ? null : knownSide(token.document);
    let badge = token._friendOrFoe;
    if (!side) { if (badge && !badge.destroyed) badge.visible = false; return; }
    if (!badge || badge.destroyed || badge.parent !== token) {
        badge = token._friendOrFoe = token.addChild(new PIXI.Graphics());
        badge.eventMode = 'none';
        badge.zIndex = 100;
    }
    const { width } = token.document.getSize?.() ?? { width: token.w };
    const r = badgeRadius(canvas.dimensions.size, width, SIZES[setting('size')] ?? 1);
    // Foundry refreshes tokens all the time; the shape is only drawn when it changed.
    const key = `${side}|${r}`;
    if (badge._key !== key) {
        badge._key = key;
        const line = Math.max(1.5, r * 0.2);
        const shape = () => (side === 'friend' ? badge.drawCircle(0, 0, r) : badge.drawPolygon(corners(side, r).flat()));
        badge.clear().lineStyle({ width: line * 2, color: 0x121010, join: PIXI.LINE_JOIN.ROUND });
        shape();
        badge.lineStyle({ width: line, color: 0xffffff, join: PIXI.LINE_JOIN.ROUND }).beginFill(FILL[side]);
        shape();
        badge.endFill();
    }
    badge.position.set(width - r * 1.3, r * 1.3);
    badge.visible = true;
}

Hooks.on('refreshToken', drawBadge);

function redrawAll() {
    for (const token of canvas?.tokens?.placeables ?? []) drawBadge(token);
    ui.combat?.render();
}


// ── In the combat tracker ────────────────────────────────────────────────────────────────────────

function icon(side) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-13 -13 26 26');
    svg.setAttribute('class', `${MODULE_ID}-icon ${side}`);
    svg.setAttribute('role', 'img');
    const label = game.i18n.localize(`FOF.Side.${side}`);
    svg.setAttribute('aria-label', label);
    svg.dataset.tooltipText = label;
    const shape = document.createElementNS(ns, side === 'friend' ? 'circle' : 'polygon');
    if (side === 'friend') shape.setAttribute('r', '9');
    else shape.setAttribute('points', corners(side, 9).map(point => point.join(',')).join(' '));
    svg.append(shape);
    return svg;
}

Hooks.on('renderCombatTracker', (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root || !app.viewed || !setting('tracker')) return;
    for (const row of root.querySelectorAll('[data-combatant-id]')) {
        const token = app.viewed.combatants.get(row.dataset.combatantId)?.token;
        const side = token && knownSide(token);
        const name = row.querySelector('.token-name .name');
        if (side && name && !name.querySelector(`.${MODULE_ID}-icon`)) name.prepend(icon(side));
    }
});

Hooks.on('updateToken', (token, changes) => { if ('disposition' in changes && token.inCombat) ui.combat?.render(); });

Hooks.once('init', () => {
    const { BooleanField, StringField } = foundry.data.fields;
    const add = (key, type) => game.settings.register(MODULE_ID, key, {
        name: `FOF.Setting.${key}`, hint: `FOF.Setting.${key}Hint`, scope: 'user', config: true, type, onChange: redrawAll
    });
    add('tokens', new BooleanField({ initial: true }));
    add('size', new StringField({ required: true, initial: 'medium', choices: { small: 'FOF.Size.small', medium: 'FOF.Size.medium', large: 'FOF.Size.large' } }));
    add('tracker', new BooleanField({ initial: true }));
});
