const MODULE_ID = 'situational-buttons';

// Buttons under the "Situational Bonus?" field of dnd5e's roll dialog. A button only writes into
// that field, so the roll, its formula and its chat card are all dnd5e's own work.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** The kinds of rolls a button can be for. */
export const KINDS = ['attack', 'damage', 'check', 'save'];

/** Which kind a dialog is for, from the names dnd5e calls its hooks by; null for hit dice and others. */
export function kindOf(hookNames) {
    // dnd5e writes them with and without a capital: "attack", but "SavingThrow".
    const names = new Set((hookNames ?? []).map(name => name.toLowerCase()));
    if (names.has('attack')) return 'attack';
    if (names.has('damage')) return 'damage';
    if (['savingthrow', 'deathsave', 'concentration'].some(name => names.has(name))) return 'save';
    if (names.has('abilitycheck') || names.has('initiativedialog')) return 'check';
    return null;
}

/** The signed terms of a bonus: "1d4 - 2" gives ['+1d4', '-2']. Brackets keep their contents together. */
export function termsOf(text) {
    const terms = [];
    let depth = 0, sign = '+', term = '';
    const push = () => { if (term.trim()) terms.push(sign + term.replace(/\s+/g, ' ').trim()); term = ''; };
    for (const c of String(text ?? '').replace(/[−–]/g, '-')) {
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
        // A sign right after "*", as in "2 * -1", belongs to the number.
        if (depth === 0 && (c === '+' || c === '-') && !/[*/%]\s*$/.test(term)) {
            const pending = !term.trim();
            push();
            sign = pending && sign === '-' ? (c === '-' ? '+' : '-') : c;
        } else term += c;
    }
    push();
    return terms;
}

/** Signed terms as a bonus to put into the field. */
export function joinTerms(terms) {
    return terms.map((term, i) => {
        const [sign, rest] = [term[0], term.slice(1)];
        if (i) return ` ${sign} ${rest}`;
        return sign === '-' ? `-${rest}` : rest;
    }).join('');
}

/** What is left when `part` is taken out once, or null if it isn't all in there. */
function without(terms, part) {
    const rest = [...terms];
    for (const term of part) {
        const i = rest.findIndex(t => t.toLowerCase() === term.toLowerCase());
        if (i < 0) return null;
        rest.splice(i, 1);
    }
    return part.length ? rest : null;
}

/** Whether a bonus already has everything a button adds. */
export function isOn(text, formula) {
    return without(termsOf(text), termsOf(formula)) !== null;
}

/** The bonus with a button's formula added, or taken out again if the button is lit. */
export function toggle(text, formula, lit = isOn(text, formula)) {
    const [terms, part] = [termsOf(text), termsOf(formula)];
    return joinTerms((lit && without(terms, part)) || [...terms, ...part]);
}

/** Which buttons are lit, left to right. A bonus counts for one button only: 1d4 is Bless or Guidance, not both. */
export function litButtons(text, formulas, pressed = []) {
    let rest = termsOf(text);
    const lit = formulas.map(() => false);
    const take = i => {
        const left = without(rest, termsOf(formulas[i]));
        if (left) { rest = left; lit[i] = true; }
    };
    pressed.filter(i => i in formulas).forEach(take);
    formulas.forEach((_, i) => { if (!lit[i]) take(i); });
    return lit;
}

/** What the spells behind our own buttons are called. D&D 5e's effects are English in every language. */
const SPELL_NAMES = [
    ['bless', 'segnen'], ['bane', 'verderben'], ['guidance', 'göttliche führung'], ['bardic inspiration', 'bardische inspiration']
];

/**
 * Whether an effect on the character already adds what a button would: the button's name is in the
 * effect's ("Bless" in "Blessed", also when the button says "Segnen"), and it changes this kind of roll by the same bonus. `effects` is
 * [{ name, changes: [{ key, value }] }].
 */
export function isCounted({ name, formula }, effects, kind, skill = null) {
    const terms = joinTerms(termsOf(formula)).toLowerCase();
    const word = name.trim().toLowerCase();
    const words = SPELL_NAMES.find(names => names.includes(word)) ?? [word];
    return Boolean(word) && effects.some(effect => words.some(w => effect.name.toLowerCase().includes(w)) && effect.changes.some(({ key, value }) => {
        if (!key.includes(kind) || joinTerms(termsOf(value)).toLowerCase() !== terms) return false;
        const only = /skills\.(\w+)/.exec(key)?.[1];
        return !only || only === skill;
    }));
}

/** Stored buttons that make sense: a name or a formula, and at least one kind of roll. */
export function cleanPresets(list) {
    if (!Array.isArray(list)) return [];
    return list.map(p => ({
        name: String(p?.name ?? '').trim(),
        formula: String(p?.formula ?? '').trim(),
        on: KINDS.filter(kind => p?.on?.includes?.(kind))
    })).filter(p => p.formula && p.on.length);
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** What the GM starts with. No cover: dnd5e adds that itself when a token has a cover marker. */
const defaults = () => [
    { name: t('SITB.Bless'), formula: '+1d4', on: ['attack', 'save'] },
    { name: t('SITB.Bane'), formula: '-1d4', on: ['attack', 'save'] },
    { name: t('SITB.Guidance'), formula: '+1d4', on: ['check'] },
    { name: t('SITB.Bardic'), formula: '+1d6', on: ['attack', 'check', 'save'] }
];

const stored = setting => {
    const list = game.settings.get(MODULE_ID, setting);
    return setting === 'everyone' && !list ? defaults() : cleanPresets(list);
};

/** For the button only: German dice are "1W4". The formula itself needs its "d". */
const signed = formula => joinTerms(termsOf(formula)).replace(/^(?!-)/, '+').replace(/^-/, '−').replace(/(\d)d(?=\d)/g, `$1${t('SITB.Die')}`);

/** Per dialog: the buttons pressed, so that of two with the same bonus the right one lights up. */
const pressed = new WeakMap();

Hooks.on('renderRollConfigurationDialog', (app, element) => {
    const kind = kindOf(app.config?.hookNames);
    if (!kind) return;
    const presets = [...stored('everyone'), ...stored('mine')].filter(p => p.on.includes(kind));
    // Damage of several types is several rolls. A bonus counts once, so it goes with the first.
    const input = element.querySelector('input[name="roll.0.situational"]');
    if (!presets.length || !input || element.querySelector(`.${MODULE_ID}`)) return;

    const state = pressed.get(app) ?? { on: [], focus: -1 };
    pressed.set(app, state);
    const lit = litButtons(input.value, presets.map(p => p.formula), state.on);
    const subject = app.config.subject;
    const actor = subject?.actor ?? subject;
    const effects = [...(actor?.appliedEffects ?? [])].map(e => ({ name: e.name, changes: e.system?.changes ?? e.changes ?? [] }));
    const row = document.createElement('div');
    row.className = MODULE_ID;
    row.role = 'group';
    row.ariaLabel = t('SITB.Group');
    presets.forEach((preset, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.ariaPressed = String(lit[i]);
        button.append(preset.name, Object.assign(document.createElement('b'), { textContent: signed(preset.formula) }));
        // The spell is already on the character and in the formula. Once more would count it twice.
        if (isCounted(preset, effects, kind, app.config.skill)) {
            button.disabled = true;
            button.classList.add('counted');
            button.append(Object.assign(document.createElement('i'), { className: 'fa-solid fa-check', inert: true }));
            button.title = button.ariaLabel = t('SITB.Counted', { name: preset.name });
        }
        button.addEventListener('click', event => {
            event.preventDefault();
            const field = element.querySelector('input[name="roll.0.situational"]');
            state.on = lit[i] ? state.on.filter(n => n !== i) : [...state.on, i];
            state.focus = i;
            field.value = toggle(field.value, preset.formula, lit[i]);
            // Works the formula out again and draws it, which draws these buttons again too.
            app.rebuild();
        });
        row.append(button);
    });
    (input.closest('.form-group') ?? input).after(row);
    if (state.focus >= 0) row.children[state.focus]?.focus({ preventScroll: true });
    state.focus = -1;
});


// ── Setting the buttons up ───────────────────────────────────────────────────────────────────────

function editorRow(preset = { name: '', formula: '', on: ['attack', 'check', 'save'] }) {
    const row = document.createElement('div');
    row.className = 'preset';
    const field = (cls, value, label, placeholder) => {
        const input = Object.assign(document.createElement('input'), { type: 'text', className: cls, value, placeholder, ariaLabel: label, autocomplete: 'off' });
        row.append(input);
        return input;
    };
    field('name', preset.name, t('SITB.Name'), t('SITB.Bless'));
    const formula = field('formula', preset.formula, t('SITB.Bonus'), '+1d4');
    const check = () => {
        const text = formula.value.trim();
        const fine = !text || (termsOf(text).length > 0 && Roll.validate(joinTerms(termsOf(text))));
        formula.setCustomValidity(fine ? '' : t('SITB.BadFormula'));
        formula.classList.toggle('invalid', !fine);
    };
    formula.addEventListener('input', check);
    check();
    for (const kind of KINDS) {
        const box = Object.assign(document.createElement('input'), { type: 'checkbox', className: 'kind', checked: preset.on.includes(kind), ariaLabel: t(`SITB.Kind.${kind}`) });
        box.dataset.kind = kind;
        row.append(box);
    }
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'remove icon fa-solid fa-trash', ariaLabel: t('SITB.Remove') });
    remove.dataset.tooltip = '';
    remove.addEventListener('click', () => { game.tooltip.deactivate(); row.remove(); });
    row.append(remove);
    return row;
}

const readRows = form => cleanPresets([...form.querySelectorAll('.preset')].map(row => ({
    name: row.querySelector('.name').value,
    formula: row.querySelector('.formula').value,
    on: [...row.querySelectorAll('.kind')].filter(box => box.checked).map(box => box.dataset.kind)
})));

/** The window for one of the two lists. */
async function edit(setting) {
    const buttons = [{ action: 'save', label: t('SITB.Save'), icon: 'fa-solid fa-floppy-disk', default: true, callback: (event, button) => ({ list: readRows(button.form) }) }];
    if (setting === 'everyone') buttons.push({ action: 'reset', label: t('SITB.Reset'), icon: 'fa-solid fa-arrow-rotate-left', callback: () => ({ list: null }) });
    const head = ['Name', 'Bonus'].map(k => `<span>${t(`SITB.${k}`)}</span>`).join('') + KINDS.map(k => `<span class="kind">${t(`SITB.Kind.${k}`)}</span>`).join('');
    const result = await foundry.applications.api.DialogV2.wait({
        window: { title: t(setting === 'everyone' ? 'SITB.Everyone' : 'SITB.Mine'), icon: 'fa-solid fa-hand-pointer' },
        classes: [`${MODULE_ID}-editor`],
        position: { width: 620 },
        content: `<p class="hint">${t('SITB.EditorHint')}</p><div class="presets"><div class="head">${head}<span></span></div></div>
            <button type="button" class="add"><i class="fa-solid fa-plus" inert></i> ${t('SITB.Add')}</button>`,
        buttons,
        render: (event, dialog) => {
            // Foundry's dialogs submit without asking the browser whether the fields are fine.
            dialog.element.querySelector('button[data-action="save"]').addEventListener('click', event => {
                if (event.currentTarget.form.reportValidity()) return;
                event.preventDefault();
                event.stopImmediatePropagation();
            }, { capture: true });
            const list = dialog.element.querySelector('.presets');
            const rows = stored(setting);
            list.append(...(rows.length ? rows : [undefined]).map(preset => editorRow(preset)));
            dialog.element.querySelector('.add').addEventListener('click', () => {
                const row = editorRow();
                list.append(row);
                row.querySelector('.name').focus();
            });
        },
        rejectClose: false
    });
    if (result && typeof result === 'object') await game.settings.set(MODULE_ID, setting, result.list);
}

/** Settings menus want a window class; this one opens the editor instead of itself. */
const menuFor = setting => class extends foundry.applications.api.ApplicationV2 {
    async render() { edit(setting); return this; }
};

Hooks.once('init', () => {
    const { ArrayField, ObjectField } = foundry.data.fields;
    const list = options => new ArrayField(new ObjectField(), options);
    game.settings.register(MODULE_ID, 'everyone', { scope: 'world', config: false, type: list({ nullable: true, initial: null }) });
    game.settings.register(MODULE_ID, 'mine', { scope: 'user', config: false, type: list({ initial: [] }) });
    game.settings.registerMenu(MODULE_ID, 'everyone', {
        name: 'SITB.Everyone', hint: 'SITB.EveryoneHint', label: 'SITB.Edit',
        icon: 'fa-solid fa-users', type: menuFor('everyone'), restricted: true
    });
    game.settings.registerMenu(MODULE_ID, 'mine', {
        name: 'SITB.Mine', hint: 'SITB.MineHint', label: 'SITB.Edit',
        icon: 'fa-solid fa-user', type: menuFor('mine'), restricted: false
    });
});
