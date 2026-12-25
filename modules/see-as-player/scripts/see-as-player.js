const MODULE_ID = 'see-as-player';

// The canvas decides what to show by asking `game.user`. While a GM looks through a player's eyes,
// those questions, and only those, get the player as an answer: each wrapped method below sets
// `acting`, runs, and clears it again. Everything else, like moving tokens or saving, still runs as
// the GM.
//
// The fog of war is the one thing that would save: exploration is committed as tokens see. In this
// view the player's own explored map is loaded and nothing is written back, neither theirs nor ours.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** Users worth looking as: everyone but GMs, who is online first, then by name. */
export function viewableUsers(users) {
    return [...users].filter(u => !u.isGM)
        .sort((a, b) => (Number(b.active) - Number(a.active)) || a.name.localeCompare(b.name));
}

/** Who to start with: the one looked at last, if they are still around, or the first. */
export function firstUser(users, lastId) {
    const list = viewableUsers(users);
    return list.find(u => u.id === lastId) ?? list[0] ?? null;
}

/**
 * Whether a token lends the player its eyes. Selecting some of their tokens narrows it to those,
 * as it does for the player.
 */
export function lendsSight({ hasSight, hidden, onLevel, observed, controlled }, otherControlled) {
    if (!hasSight || hidden || !onLevel || !observed) return false;
    return controlled || !otherControlled;
}

/** Whether the scene shares one explored map. Foundry 13 has no such modes, so there it never does. */
export function isSharedFog(mode, modes) {
    return modes?.SHARED !== undefined && mode === modes.SHARED;
}


// ── The swap ─────────────────────────────────────────────────────────────────────────────────────

/** The player being looked as, or null; and the same user while a wrapped method runs. */
let viewed = null;
let acting = null;
let lastId = null;

function asPlayer(fn) {
    if (!viewed) return fn();
    const before = acting;
    acting = viewed;
    try { return fn(); } finally { acting = before; }
}

/** The property as defined on the object or up its chain. */
function descriptorOf(object, name) {
    for (let o = object; o; o = Object.getPrototypeOf(o)) {
        const found = Object.getOwnPropertyDescriptor(o, name);
        if (found) return [o, found];
    }
    return [null, null];
}

/** Makes a method or getter, where a class defines it itself, run through `wrapper`. */
function wrapOwn(proto, name, wrapper) {
    const found = Object.getOwnPropertyDescriptor(proto, name);
    if (!found?.configurable) return;
    if (found.get) {
        const { get } = found;
        Object.defineProperty(proto, name, { ...found, get() { return wrapper.call(this, () => get.call(this), []); } });
    } else if (typeof found.value === 'function') {
        const original = found.value;
        Object.defineProperty(proto, name, {
            ...found, value(...args) { return wrapper.call(this, (...a) => original.apply(this, a.length ? a : args), args); }
        });
    }
}

/** The same for every class in the chain, since a subclass may or may not call its parent. */
function wrapChain(cls, name, wrapper) {
    for (let proto = cls?.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
        if (wrapped.has(proto) && wrapped.get(proto).has(name)) continue;
        if (!wrapped.has(proto)) wrapped.set(proto, new Set());
        wrapped.get(proto).add(name);
        wrapOwn(proto, name, wrapper);
    }
}
const wrapped = new Map();

const swap = function (original) { return asPlayer(original); };

function install() {
    // `game.user` and `User#isSelf` answer as the player while a wrapped method runs.
    const [, user] = descriptorOf(game, 'user');
    const base = user.get ? () => user.get.call(game) : () => user.value;
    Object.defineProperty(game, 'user', { configurable: true, enumerable: true, get: () => acting ?? base() });
    const [userProto] = descriptorOf(CONFIG.User.documentClass.prototype, 'isSelf');
    wrapOwn(userProto, 'isSelf', function (original) { return acting ? this.id === acting.id : original(); });

    // What is visible.
    for (const type of ['Token', 'Note', 'Tile', 'Drawing', 'Region', 'MeasuredTemplate', 'AmbientLight', 'AmbientSound', 'Wall']) {
        wrapChain(CONFIG[type]?.objectClass, 'isVisible', swap);
    }
    const Door = CONFIG.Canvas.doorControlClass ?? foundry.canvas.containers.DoorControl;
    for (const name of ['isVisible', '_getTexture']) wrapChain(Door, name, swap);
    const visibility = CONFIG.Canvas.groups.visibility.groupClass;
    for (const name of ['refresh', 'restrictVisibility', 'testVisibility']) wrapChain(visibility, name, swap);

    // Name and bars above tokens, which roofs open up, what is heard.
    const Token = CONFIG.Token.objectClass;
    for (const name of ['_canViewMode', 'drawBars', '_refreshState']) wrapChain(Token, name, swap);
    wrapChain(CONFIG.Canvas.layers.tokens.layerClass, '_getOccludableTokens', swap);
    wrapChain(CONFIG.Canvas.layers.sounds.layerClass, 'getListenerPositions', swap);

    // Whose eyes: the player's, and only tokens they could select can be selected.
    wrapChain(Token, '_isVisionSource', function (original) {
        if (!viewed) return original();
        if (!canvas.visibility.tokenVision) return false;
        const observed = token => !!token.actor?.testUserPermission(viewed, 'OBSERVER');
        return lendsSight({
            hasSight: this.hasSight,
            hidden: this.document.hidden,
            // Scene levels are new in Foundry 14.
            onLevel: !canvas.level || this.document.level === canvas.level.id,
            observed: observed(this),
            controlled: this.controlled
        }, this.layer.controlled.some(t => !t.document.hidden && t.hasSight && observed(t)));
    });
    wrapChain(Token, '_canControl', function (original, args) {
        return viewed ? asPlayer(() => original(viewed, ...args.slice(1))) : original();
    });

    // The explored map: load theirs, write nothing.
    const Fog = CONFIG.Canvas.fogManager ?? canvas.fog.constructor;
    wrapChain(Fog, 'commit', function (original) {
        const result = original();
        if (viewed) this._updated = false;
        return result;
    });
    wrapChain(Fog, 'save', function (original) { return viewed ? Promise.resolve() : original(); });
    const [FogDocument] = descriptorOf(CONFIG.FogExploration.documentClass, 'load');
    wrapOwn(FogDocument, 'load', async function (original, [query, ...rest]) {
        if (!viewed) return original();
        const shared = isSharedFog(canvas.scene?.fog?.mode, CONST.FOG_EXPLORATION_MODES);
        if (!shared) return original({ ...query, user: viewed }, ...rest);
        // Everyone's exploration is loaded and joined; leaving out our own keeps the GM's private part out.
        await original();
        return null;
    });
}

/** Works everything out again after the eyes have changed. */
function refresh() {
    for (const token of canvas.tokens.placeables) token.initializeVisionSource();
    for (const layer of canvas.layers) {
        for (const object of layer.placeables ?? []) object.renderFlags?.set({ refresh: true });
    }
    for (const door of canvas.controls.doors?.children ?? []) door.draw();
    const M = CONST.TOKEN_OCCLUSION_MODES;
    if (M) canvas.tokens.occlusionMode = viewed ? M.OWNED | M.VISIBLE : M.CONTROLLED | M.VISIBLE | M.HIGHLIGHTED;
    canvas.perception.initialize();
}

/** One change at a time: loading the explored map takes a moment. */
let turn = Promise.resolve();
function change(user) {
    turn = turn.then(async () => {
        if (user === viewed) return;
        // Ours is written down first, while it is still ours.
        if (!viewed && canvas.ready) await canvas.fog.save();
        if (canvas.ready) canvas.tokens.releaseAll();
        viewed = user;
        if (user) lastId = user.id;
        if (canvas.ready) {
            if (user) canvas.tokens.activate();
            await canvas.fog.load();
            refresh();
        }
    }).catch(async err => {
        console.error(`${MODULE_ID} |`, err);
        ui.notifications.error('SAP.Failed', { localize: true });
        // Back to our own map, so nothing of the player's is ever saved as ours.
        viewed = null;
        await canvas.fog.load();
        refresh();
    }).then(() => {
        drawBanner();
        ui.controls.render({ reset: true });
        Hooks.callAll('seeAsPlayer', viewed);
    });
    return turn;
}

/** Looks at the map as this user, or as yourself again without one. */
export function seeAs(user) {
    if (!game.users.get(game.userId)?.isGM) return turn;
    if (user?.isGM) return turn;
    return change(user ?? null);
}

function toggle(on = !viewed) {
    if (!on) return seeAs(null);
    const user = firstUser(game.users, lastId);
    if (user) return seeAs(user);
    ui.notifications.warn('SAP.NoPlayers', { localize: true });
    return ui.controls.render({ reset: true });
}


// ── What the GM sees of it ───────────────────────────────────────────────────────────────────────

const t = key => game.i18n.localize(key);

function drawBanner() {
    const old = document.getElementById(`${MODULE_ID}-banner`);
    // Drawn anew at every change, so whoever is on it with the keyboard stays where they were.
    const focused = old?.contains(document.activeElement) ? document.activeElement.localName : null;
    old?.remove();
    if (!viewed) return;
    const banner = document.createElement('div');
    banner.id = `${MODULE_ID}-banner`;
    banner.style.setProperty('--sap-color', viewed.color?.css ?? String(viewed.color ?? '#ffffff'));

    const label = document.createElement('label');
    label.append(Object.assign(document.createElement('i'), { className: 'fa-solid fa-eye', inert: true }), t('SAP.Seeing'));
    const select = document.createElement('select');
    for (const user of viewableUsers(game.users)) {
        const character = user.character ? ` (${user.character.name})` : '';
        const option = new Option(`${user.name}${character}${user.active ? '' : ` · ${t('SAP.Offline')}`}`, user.id);
        option.selected = user === viewed;
        select.append(option);
    }
    select.addEventListener('change', () => seeAs(game.users.get(select.value)));
    label.append(select);

    const stop = document.createElement('button');
    stop.type = 'button';
    // Otherwise Foundry takes Tab from it for the map.
    stop.dataset.keyboardFocus = 'true';
    stop.append(Object.assign(document.createElement('i'), { className: 'fa-solid fa-xmark', inert: true }), t('SAP.Stop'));
    stop.addEventListener('click', () => seeAs(null));
    banner.append(label, stop);

    // Nothing to see is a fair answer, but say why.
    if (canvas.ready && canvas.scene?.tokenVision && !canvas.tokens.placeables.some(tk => tk.vision?.active)) {
        banner.append(Object.assign(document.createElement('p'), { textContent: t('SAP.NoEyes') }));
    }
    document.body.append(banner);
    if (focused) banner.querySelector(focused)?.focus();
}

Hooks.once('init', () => {
    game.keybindings.register(MODULE_ID, 'toggle', {
        name: 'SAP.Tool', hint: 'SAP.KeyHint', editable: [], restricted: true,
        onDown: () => { toggle(); return true; }
    });
});

// After every system and module has set its canvas classes, before the first scene is drawn.
Hooks.once('setup', () => { if (game.user.isGM) install(); });

Hooks.once('ready', () => { game.modules.get(MODULE_ID).api = { seeAs, get user() { return viewed; } }; });

Hooks.on('getSceneControlButtons', controls => {
    const tools = controls.tokens?.tools;
    if (!tools || !game.user.isGM) return;
    tools[MODULE_ID] = {
        name: MODULE_ID,
        title: 'SAP.Tool',
        icon: 'fa-solid fa-street-view',
        order: Object.keys(tools).length + 1,
        toggle: true,
        active: !!viewed,
        onChange: (event, active) => { toggle(active); }
    };
});

Hooks.on('canvasReady', () => { if (viewed) { refresh(); drawBanner(); } });

// Someone coming online, a new character, a new name; or they became a GM, or are gone.
for (const hook of ['updateUser', 'userConnected', 'createUser']) Hooks.on(hook, () => {
    if (viewed?.isGM) seeAs(null);
    else drawBanner();
});
Hooks.on('deleteUser', user => { if (user === viewed) seeAs(null); else drawBanner(); });

// The player can see through other tokens now.
Hooks.on('updateActor', (actor, changes) => { if (viewed && 'ownership' in changes && canvas.ready) { refresh(); drawBanner(); } });
