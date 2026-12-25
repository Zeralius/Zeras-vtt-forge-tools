const MODULE_ID = 'purse';

// Purse puts a button next to the coins on a dnd5e sheet. It asks for an amount the way people say
// it ("7 sp", "1 gp 5 sp", "2,5 GM"), shows which coins change hands, and pays or receives it.
// Paying breaks a bigger coin when the small ones don't reach, and never overdraws.
//
// dnd5e has CurrencyManager.deductActorCurrency, but that hands electrum back as change and only
// works on actors, so the coin maths here is our own.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────
//
// `values` maps each denomination to its worth in the smallest unit: { pp: 1000, gp: 100, … cp: 1 }.

/** Coins nobody is given as change. */
const NOT_AS_CHANGE = new Set(['ep']);

/** Words for the standard coins in English and German; the sheet's own names are added to these. */
const ALIASES = {
    pp: ['pp', 'p', 'pm', 'platinum', 'platin'],
    gp: ['gp', 'g', 'gm', 'gold'],
    ep: ['ep', 'e', 'em', 'electrum', 'elektrum'],
    sp: ['sp', 's', 'sm', 'silver', 'silber'],
    cp: ['cp', 'c', 'km', 'k', 'copper', 'kupfer']
};

/** Each coin's worth in the smallest one, from dnd5e's "how many of these make one gold". */
export function coinValues(currencies) {
    const usable = Object.entries(currencies ?? {}).filter(([, c]) => Number(c?.conversion) > 0);
    const most = Math.max(...usable.map(([, c]) => Number(c.conversion)));
    return Object.fromEntries(usable.map(([key, c]) => [key, Math.max(1, Math.round(most / Number(c.conversion)))]));
}

/** Coins from the most to the least valuable. */
const byValue = values => Object.keys(values).sort((a, b) => values[b] - values[a]);

/** Which coin a word means. `names` are extra words per coin, e.g. from the sheet's translation. */
export function coinWords(values, names = {}) {
    const words = {};
    const add = (word, key) => { const w = String(word ?? '').trim().toLowerCase(); if (w) words[w] ??= key; };
    for (const key of Object.keys(values)) add(key, key);
    for (const key of Object.keys(values)) for (const name of names[key] ?? []) add(name, key);
    for (const key of Object.keys(values)) for (const name of ALIASES[key] ?? []) add(name, key);
    return words;
}

/** "1.5", "1,5", "1,000" and "1.234,50" as numbers; NaN for anything unclear. */
export function parseNumber(text) {
    // "0.500" is half a coin: no number starts its thousands with a zero.
    if (/^[1-9]\d{0,2}(?:,\d{3})+$|^[1-9]\d{0,2}(?:\.\d{3})+$/.test(text)) return Number(text.replace(/[.,]/g, ''));
    const m = text.match(/^([\d.,]*?)(?:[.,](\d+))?$/);
    if (!m) return NaN;
    const whole = m[1] || '0';
    const last = text.at(-1 - (m[2]?.length ?? 0));
    if (!/^\d+$/.test(whole)) {
        const other = last === ',' ? '.' : ',';
        if (!whole.split(other).every((part, i) => (i ? /^\d{3}$/ : /^\d{1,3}$/).test(part))) return NaN;
    }
    return Number(`${whole.replace(/[.,]/g, '')}.${m[2] ?? 0}`);
}

/**
 * Coins as typed, { gp: 1, sp: 5 }, or null when it can't be read. A lone number is `fallback`;
 * next to other coins a number needs its own coin, so "1 gp 5" isn't guessed at.
 */
export function parseCoins(text, words, fallback = 'gp') {
    const source = String(text ?? '').trim().toLowerCase();
    if (!source) return null;
    const pattern = /(\d+(?:[.,]\d+)*|[.,]\d+)\s*(\p{L}*)/gu;
    const parts = [...source.matchAll(pattern)];
    // Whatever is left between the amounts may only be glue.
    if (!parts.length || !/^(?:[\s,;+&]|\b(?:and|und|pieces?|coins?|stücke?|münzen?)(?!\p{L}))*$/u.test(source.replace(pattern, ' '))) return null;
    const coins = {};
    for (const [, number, word] of parts) {
        const key = word ? (Object.hasOwn(words, word) ? words[word] : null) : (parts.length === 1 ? fallback : null);
        const n = parseNumber(number);
        if (!key || !Number.isFinite(n)) return null;
        coins[key] = (coins[key] ?? 0) + n;
    }
    return coins;
}

/** What coins are worth in the smallest unit, or null if it isn't a whole number of them. */
export function worth(coins, values) {
    let total = 0;
    for (const [key, n] of Object.entries(coins)) total += n * (values[key] ?? 0);
    const whole = Math.round(total);
    return Math.abs(total - whole) < 1e-6 ? whole : null;
}

/** An amount in as few coins as possible, leaving out those not given as change. */
export function toCoins(amount, values, below = Infinity) {
    const coins = {};
    let rest = amount;
    for (const key of byValue(values)) {
        if (values[key] >= below || (NOT_AS_CHANGE.has(key) && values[key] > 1)) continue;
        const n = Math.floor(rest / values[key]);
        if (n) { coins[key] = n; rest -= n * values[key]; }
    }
    return coins;
}

/** Whole coins in a purse. A fraction of a coin (some tables keep them) is never spent. */
const wholeCoins = (purse, key) => Math.max(0, Math.floor(Number(purse?.[key]) || 0));

/** The purse with coins added or taken, plus what changed hands: { after, out, back }. */
function settle(purse, delta) {
    const after = {}, out = {}, back = {};
    for (const [key, n] of Object.entries(delta)) {
        if (!n) continue;
        after[key] = (Number(purse?.[key]) || 0) + n;
        (n < 0 ? out : back)[key] = Math.abs(n);
    }
    return { after, out, back };
}

/**
 * Pays coins from a purse. The coins asked for go first, then whatever else fits exactly, and only
 * then is one bigger coin broken, the smallest that covers the rest.
 * Returns { after, out, back }, or { short } with how much is missing in the smallest unit.
 */
export function pay(purse, coins, values) {
    const amount = worth(coins, values);
    if (!amount || amount < 0) return null;
    const left = Object.fromEntries(Object.keys(values).map(key => [key, wholeCoins(purse, key)]));
    const total = worth(left, values);
    if (total < amount) return { short: amount - total };

    const delta = {};
    let rest = amount;
    const take = (key, wanted) => {
        const n = Math.min(left[key], wanted, Math.floor(rest / values[key]));
        if (n <= 0) return;
        left[key] -= n;
        rest -= n * values[key];
        delta[key] = (delta[key] ?? 0) - n;
    };
    const order = byValue(values);
    for (const key of order) take(key, Math.floor(coins[key] ?? 0));
    for (const key of order) take(key, Infinity);

    if (rest > 0) {
        const broken = order.findLast(key => left[key] > 0 && values[key] > rest);
        delta[broken] = (delta[broken] ?? 0) - 1;
        const change = toCoins(values[broken] - rest, values, values[broken]);
        for (const [key, n] of Object.entries(change)) delta[key] = (delta[key] ?? 0) + n;
    }
    return settle(purse, delta);
}

/** Puts coins into a purse as they were named; a fraction like 2.5 gp becomes 2 gp 5 sp. */
export function receive(purse, coins, values) {
    const amount = worth(coins, values);
    if (!amount || amount < 0) return null;
    const delta = {};
    let rest = amount;
    for (const [key, n] of Object.entries(coins)) {
        delta[key] = Math.floor(n);
        rest -= delta[key] * values[key];
    }
    for (const [key, n] of Object.entries(toCoins(rest, values))) delta[key] = (delta[key] ?? 0) + n;
    return settle(purse, delta);
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

const t = (key, data) => data ? game.i18n.format(key, data) : game.i18n.localize(key);
const esc = s => foundry.utils.escapeHTML(String(s ?? ''));

const currencies = () => CONFIG.DND5E?.currencies ?? {};
const abbreviation = key => t(currencies()[key]?.abbreviation ?? key);

/** Coins as text, most valuable first: "1 gp, 3 sp". */
function coinText(coins, values) {
    const number = new Intl.NumberFormat(game.i18n.lang);
    return byValue(values).filter(key => coins[key]).map(key => `${number.format(coins[key])} ${abbreviation(key)}`).join(', ');
}

function wordsFor(values) {
    return coinWords(values, Object.fromEntries(Object.keys(values)
        .map(key => [key, [abbreviation(key), t(currencies()[key].label ?? key)]])));
}

/** Characters, NPCs, party groups, vehicles and containers: whatever has coins. */
const hasPurse = doc => ['Actor', 'Item'].includes(doc?.documentName) && !!doc.system?.currency;

/** Says who paid what, to whoever the world setting names. */
async function announce(doc, kind, amount, result, note, values) {
    const mode = game.settings.get(MODULE_ID, 'message');
    if (mode === 'none') return;
    const actor = doc.documentName === 'Actor' ? doc : doc.actor;
    const name = doc === actor || !actor ? doc.name : `${actor.name} (${doc.name})`;
    const lines = [t(kind === 'pay' ? 'PURSE.Paid' : 'PURSE.Received', { name, amount })];
    if (note) lines.push(note);
    if (kind === 'pay' && Object.keys(result.back).length) {
        lines.push(t('PURSE.Change', { out: coinText(result.out, values), back: coinText(result.back, values) }));
    }
    const whisper = mode === 'gm' ? [...new Set([...game.users.filter(u => u.isGM).map(u => u.id), game.user.id])] : [];
    await ChatMessage.create({
        content: `<div class="${MODULE_ID}-card">${lines.map(line => `<p>${esc(line)}</p>`).join('')}</div>`,
        speaker: ChatMessage.getSpeaker({ actor }),
        // For Evening Log, which writes payments into the diary.
        flags: { [MODULE_ID]: { text: lines.slice(0, note ? 2 : 1).join(' – ') } },
        whisper
    });
}

/** Asks for an amount and pays or receives it. */
export async function openPurse(doc) {
    if (!hasPurse(doc) || !doc.isOwner) return;
    const values = coinValues(currencies());
    const words = wordsFor(values);
    const fallback = CONFIG.DND5E.defaultCurrency ?? 'gp';
    const read = text => parseCoins(text, words, values[fallback] ? fallback : Object.keys(values)[0]);

    const refresh = form => {
        const text = form.elements.amount.value;
        const coins = read(text);
        const paid = coins && pay(doc.system.currency, coins, values);
        const button = action => form.querySelector(`button[data-action="${action}"]`);
        button('pay').disabled = !paid || 'short' in paid;
        button('receive').disabled = !paid;
        const preview = form.querySelector('.preview');
        preview.classList.toggle('short', !!paid && 'short' in paid);
        if (!text.trim()) preview.textContent = t('PURSE.Has', { coins: coinText(doc.system.currency, values) || t('PURSE.Nothing') });
        else if (!paid) preview.textContent = t('PURSE.Unclear');
        else {
            const paying = 'short' in paid ? t('PURSE.PreviewShort', { coins: coinText(toCoins(paid.short, values), values) })
                : Object.keys(paid.back).length ? t('PURSE.PreviewChange', { out: coinText(paid.out, values), back: coinText(paid.back, values) })
                    : t('PURSE.PreviewExact', { out: coinText(paid.out, values) });
            preview.replaceChildren(...[paying, t('PURSE.PreviewReceive', { coins: coinText(toNamed(coins, values), values) })]
                .map(line => Object.assign(document.createElement('span'), { textContent: line })));
        }
    };

    const answer = kind => (event, button) => ({
        kind, text: button.form.elements.amount.value, note: button.form.elements.note.value.trim()
    });
    const example = `7 ${abbreviation(values.sp ? 'sp' : fallback)}`;
    const result = await foundry.applications.api.DialogV2.wait({
        window: { title: `${t('PURSE.Title')}: ${doc.name}`, icon: 'fa-solid fa-sack-dollar' },
        classes: [MODULE_ID],
        position: { width: 360 },
        content: `<div class="${MODULE_ID}-form">
            <label>${esc(t('PURSE.Amount'))}<input type="text" name="amount" placeholder="${esc(example)}" autocomplete="off" autofocus></label>
            <label>${esc(t('PURSE.Note'))}<input type="text" name="note" placeholder="${esc(t('PURSE.NotePlaceholder'))}" autocomplete="off"></label>
            <p class="preview" aria-live="polite"></p>
        </div>`,
        buttons: [
            { action: 'pay', label: t('PURSE.Pay'), icon: 'fa-solid fa-hand-holding-dollar', default: true, callback: answer('pay') },
            { action: 'receive', label: t('PURSE.Receive'), icon: 'fa-solid fa-sack-dollar', callback: answer('receive') }
        ],
        render: (event, dialog) => {
            const form = dialog.element.querySelector('form') ?? dialog.element;
            form.elements.amount.addEventListener('input', () => refresh(form));
            refresh(form);
        },
        rejectClose: false
    });
    if (!result?.kind) return;

    // Worked out again from the purse as it is now, in case someone else changed it meanwhile.
    const coins = read(result.text);
    if (!coins) return;
    const outcome = (result.kind === 'pay' ? pay : receive)(doc.system.currency, coins, values);
    if (!outcome) return;
    if ('short' in outcome) {
        ui.notifications.warn(t('PURSE.Short', { coins: coinText(toCoins(outcome.short, values), values) }));
        return;
    }
    await doc.update({ 'system.currency': outcome.after });
    const amount = result.kind === 'pay' ? coinText(toNamed(coins, values), values) : coinText(outcome.back, values);
    await announce(doc, result.kind, amount, outcome, result.note, values);
}

/** The amount as it was named, with fractions turned into smaller coins, for the chat message. */
const toNamed = (coins, values) => receive({}, coins, values).back;

Hooks.once('init', () => {
    game.keybindings.register(MODULE_ID, 'open', {
        name: 'PURSE.Open',
        hint: 'PURSE.KeyHint',
        editable: [],
        onDown: () => {
            const doc = canvas?.tokens?.controlled[0]?.actor ?? game.user.character;
            if (!hasPurse(doc)) return false;
            openPurse(doc);
            return true;
        }
    });
    game.settings.register(MODULE_ID, 'message', {
        name: 'PURSE.SettingMessage',
        hint: 'PURSE.SettingMessageHint',
        scope: 'world', config: true, type: String, default: 'gm',
        choices: { gm: 'PURSE.MessageGM', public: 'PURSE.MessagePublic', none: 'PURSE.MessageNone' }
    });
});

// The coin row is part of dnd5e's inventory element, on actor and container sheets alike.
Hooks.on('renderApplicationV2', (app, element) => {
    const doc = app.document;
    if (!hasPurse(doc) || !app.isEditable) return;
    for (const row of element.querySelectorAll('.inventory-element section.currency')) {
        if (row.querySelector(`.${MODULE_ID}-open`)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `${MODULE_ID}-open item-action unbutton always-interactive`;
        button.dataset.tooltip = '';
        button.ariaLabel = t('PURSE.Open');
        button.dataset.keyboardFocus = 'true';
        button.innerHTML = '<i class="fa-solid fa-hand-holding-dollar" inert></i>';
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            game.tooltip.deactivate();
            openPurse(doc);
        });
        row.prepend(button);
    }
});

// Also in the window's menu, for sheets that draw their own coin row.
Hooks.on('getHeaderControlsApplicationV2', (app, controls) => {
    if (!hasPurse(app.document) || !app.isEditable) return;
    controls.push({ icon: 'fa-solid fa-hand-holding-dollar', label: 'PURSE.Open', action: `${MODULE_ID}Open`, onClick: () => openPurse(app.document) });
});
