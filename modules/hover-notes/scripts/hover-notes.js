const MODULE_ID = 'hover-notes';

// A button in the text editor that puts a note behind a word.
//
// The note is kept in the text itself, as an attribute Foundry shows as a tooltip on its own:
//   <span data-hover-note="" data-tooltip-text="The note">word</span>
// So the notes stay if this module goes. While it's on, they can also be reached with Tab.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** Marks a span as one of ours, for the underline and for finding it again. */
export const MARKER = 'data-hover-note';
export const TEXT = 'data-tooltip-text';

/** A span's attributes with a note on them. Whatever else was there, such as a style, stays. */
export function withNote(attrs, note) {
    return { ...attrs, _preserve: { ...attrs?._preserve, [MARKER]: '', [TEXT]: note, 'data-tooltip-class': MODULE_ID } };
}

/** A span's attributes without the note, or null if nothing else was on it. */
export function withoutNote(attrs) {
    const { [MARKER]: _marker, [TEXT]: _text, 'data-tooltip-class': _class, ...rest } = attrs?._preserve ?? {};
    return Object.keys(rest).length || attrs?.classes ? { ...attrs, _preserve: rest } : null;
}

/** The note on a span's attributes, or null. */
export function noteOf(attrs) {
    return attrs?._preserve && MARKER in attrs._preserve ? attrs._preserve[TEXT] ?? '' : null;
}

/** Where the word at an offset starts and ends, or null between words. */
export function wordAt(text, offset) {
    const isWord = c => c !== undefined && /[\p{L}\p{M}\p{N}'’_-]/u.test(c);
    let [from, to] = [offset, offset];
    while (isWord(text[from - 1])) from--;
    while (isWord(text[to])) to++;
    return /[\p{L}\p{N}]/u.test(text.slice(from, to)) ? { from, to } : null;
}

/** A selection without the spaces around it, which a double click on Windows takes along; null if that's all there is. */
export function trimmed(from, to, text) {
    if (!text.trim()) return null;
    return { from: from + text.length - text.trimStart().length, to: to - (text.length - text.trimEnd().length) };
}

/**
 * The whole stretch of a note at a position. `pieces` is the paragraph in order as { from, to, note };
 * a note with a bold word in it is several pieces.
 */
export function noteAround(pieces, position) {
    // Right at the end of a note still counts as in it.
    let i = pieces.findIndex(p => p.note !== null && p.from <= position && position < p.to);
    if (i < 0) i = pieces.findIndex(p => p.note !== null && p.to === position);
    if (i < 0) return null;
    const { note } = pieces[i];
    let [first, last] = [i, i];
    while (pieces[first - 1]?.note === note && pieces[first - 1].to === pieces[first].from) first--;
    while (pieces[last + 1]?.note === note && pieces[last + 1].from === pieces[last].to) last++;
    return { from: pieces[first].from, to: pieces[last].to, note };
}


// ── The editor ───────────────────────────────────────────────────────────────────────────────────

const t = key => game.i18n.localize(key);

const spanOf = node => node.marks.find(mark => mark.type.name === 'span');

/** What the button works on: the note at the cursor, the selected text, or the word at the cursor. */
function target(state) {
    const { empty, $from } = state.selection;
    let { from, to } = state.selection;
    if (!empty) {
        const inner = trimmed(from, to, state.doc.textBetween(from, to, '\ufffc', '\ufffc'));
        if (!inner) return null;
        ({ from, to } = inner);
    }
    const start = $from.start();
    const pieces = [];
    // Anything in the line that isn't text, such as a picture, takes up one place.
    let text = '';
    $from.parent.forEach((node, offset) => {
        pieces.push({ from: start + offset, to: start + offset + node.nodeSize, note: noteOf(spanOf(node)?.attrs) });
        text += node.isText ? node.text : '\ufffc'.repeat(node.nodeSize);
    });
    const existing = noteAround(pieces, from);
    if (existing && to <= existing.to) return existing;
    if (!empty) return { from, to, note: null };
    const word = $from.parent.isTextblock ? wordAt(text, from - start) : null;
    return word && { from: start + word.from, to: start + word.to, note: null };
}

/** Puts a note on a stretch of text, or takes it off with null. */
function apply(view, { from, to }, note) {
    const { state } = view;
    const type = state.schema.marks.span;
    const tr = state.tr;
    state.doc.nodesBetween(from, to, (node, position) => {
        if (!node.isText) return;
        const [a, b] = [Math.max(from, position), Math.min(to, position + node.nodeSize)];
        const old = spanOf(node)?.attrs;
        const attrs = note === null ? withoutNote(old) : withNote(old, note);
        if (attrs) tr.addMark(a, b, type.create(attrs));
        else tr.removeMark(a, b, type);
    });
    // Go on writing after the note, not in it.
    tr.setSelection(foundry.prosemirror.TextSelection.create(tr.doc, to));
    tr.setStoredMarks(tr.selection.$from.marks().filter(mark => noteOf(mark.attrs) === null));
    view.dispatch(tr);
    view.focus();
}

async function edit(view) {
    const range = target(view.state);
    if (!range) { ui.notifications.info(t('HNOTES.Select')); return; }
    const textOf = () => view.state.doc.textBetween(range.from, Math.min(range.to, view.state.doc.content.size), ' ', ' ');
    const word = textOf();

    const buttons = [{ action: 'save', label: t('HNOTES.Save'), icon: 'fa-solid fa-check', default: true, callback: (event, button) => ({ note: button.form.elements.note.value.trim() || null }) }];
    if (range.note !== null) buttons.push({ action: 'remove', label: t('HNOTES.Remove'), icon: 'fa-solid fa-trash', callback: () => ({ note: null }) });
    const result = await foundry.applications.api.DialogV2.wait({
        window: { title: t('HNOTES.Title'), icon: 'fa-solid fa-comment-dots' },
        position: { width: 420 },
        content: `<p class="${MODULE_ID}-word"></p><textarea name="note" rows="4" autofocus aria-label="${t('HNOTES.Note')}" placeholder="${t('HNOTES.Placeholder')}"></textarea>`,
        buttons,
        render: (event, dialog) => {
            dialog.element.querySelector(`.${MODULE_ID}-word`).textContent = word.length > 80 ? `${word.slice(0, 79)}…` : word;
            const area = dialog.element.querySelector('textarea');
            area.value = range.note ?? '';
            // Enter is for the note's own lines, so saving gets Ctrl+Enter.
            area.addEventListener('keydown', e => {
                if (e.key !== 'Enter') return;
                e.stopPropagation();
                if (e.ctrlKey || e.metaKey) { e.preventDefault(); dialog.element.querySelector('button[data-action="save"]').click(); }
            });
        },
        rejectClose: false
    });
    if (!result || typeof result !== 'object') return;
    // Others can write in the same text meanwhile.
    if (view.isDestroyed || textOf() !== word) { ui.notifications.warn(t('HNOTES.Changed')); return; }
    if (result.note !== range.note) apply(view, range, result.note);
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

/** Lets Tab stop at the notes of a text on display. Only on the page: the text itself stays as it was written. */
function reachable(root) {
    for (const note of root?.querySelectorAll?.(`[${MARKER}]:not([tabindex])`) ?? []) {
        if (note.closest('.ProseMirror')) continue;
        note.tabIndex = 0;
        note.dataset.keyboardFocus = 'true';
        note.addEventListener('focus', () => game.tooltip.activate(note));
        note.addEventListener('blur', () => game.tooltip.deactivate());
    }
}
Hooks.on('renderApplicationV2', (app, element) => reachable(app.element ?? element));
Hooks.on('renderApplication', (app, html) => reachable(html?.[0] ?? html));
Hooks.on('renderChatMessageHTML', (message, html) => reachable(html));

Hooks.on('getProseMirrorMenuItems', (menu, items) => {
    if (!menu.schema?.marks.span) return;
    // Next to the link button.
    const at = items.findIndex(item => item.action === 'link') + 1 || items.length;
    items.splice(at, 0, {
        action: MODULE_ID,
        title: 'HNOTES.Title',
        icon: '<i class="fa-solid fa-comment-dots fa-fw"></i>',
        weight: 400,
        menu: 'insert',
        scope: menu.constructor._MENU_ITEM_SCOPES?.TEXT ?? 'text',
        cmd: () => edit(menu.view)
    });
});
