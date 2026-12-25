const MODULE_ID = 'macro-folder-wheel';

// The macro folders of the sidebar as a wheel around the mouse. The folders are the setup: whatever
// is in a folder is on its wheel, in the same order, and a folder in a folder opens another wheel.


// ── Pure helpers, no Foundry needed (tested in tests/modules.test.mjs) ─────────────────────────

/** The most entries on one wheel; what doesn't fit goes on the next one. */
export const MOST = 12;

/**
 * What is in a macro folder (null for the top level): folders first, then macros. Folders with
 * nothing usable in them are left out. `folders` and `macros` are plain lists of
 * { id, name, sort, folder: parent id or null }; a folder also has `sorting`, 'a' or 'm'.
 */
export function entriesOf(id, folders, macros, sorting = 'a') {
    const hasMacros = (folderId, seen = new Set()) => {
        if (seen.has(folderId)) return false;
        seen.add(folderId);
        return macros.some(m => m.folder === folderId)
            || folders.some(f => f.folder === folderId && hasMacros(f.id, seen));
    };
    const mode = folders.find(f => f.id === id)?.sorting ?? sorting;
    const order = mode === 'm' ? (a, b) => (a.sort ?? 0) - (b.sort ?? 0) : (a, b) => a.name.localeCompare(b.name);
    // A macro in a folder this user can't see would otherwise be out of reach.
    const parentOf = entry => (folders.some(f => f.id === entry.folder) ? entry.folder : null);
    return [
        ...folders.filter(f => parentOf(f) === id && hasMacros(f.id)).sort(order).map(f => ({ type: 'folder', id: f.id, name: f.name })),
        ...macros.filter(m => parentOf(m) === id).sort(order).map(m => ({ type: 'macro', id: m.id, name: m.name }))
    ];
}

/** One wheel's worth of entries, with a last one that leads on to the rest. */
export function page(entries, index, most = MOST) {
    if (entries.length <= most) return entries;
    const size = most - 1;
    const pages = Math.ceil(entries.length / size);
    const at = ((index % pages) + pages) % pages;
    return [...entries.slice(at * size, (at + 1) * size), { type: 'more', page: (at + 1) % pages, pages }];
}

/** How far the slots sit from the middle, so that they never touch. */
export function radius(count, slot = 56, gap = 22, least = 92) {
    return Math.max(least, Math.round((count * (slot + gap)) / (2 * Math.PI)));
}

/** Where a slot sits around the middle: the first at the top, then clockwise. */
export function slotPosition(i, count, r) {
    const angle = (i / count) * 2 * Math.PI - Math.PI / 2;
    return { x: Math.round(Math.cos(angle) * r), y: Math.round(Math.sin(angle) * r) };
}

/** Which slot lies in the direction of the mouse, or -1 in the middle and far outside. */
export function slotAt(dx, dy, count, r) {
    const distance = Math.hypot(dx, dy);
    if (!count || distance < r * 0.4 || distance > r + 60) return -1;
    const turn = (Math.atan2(dy, dx) + Math.PI / 2) / (2 * Math.PI);
    return Math.round(((turn + 1) % 1) * count) % count;
}

/** The middle of the wheel, moved in from the edges of the window so all of it can be seen. */
export function fitCenter(x, y, r, width, height, margin = 44) {
    const fit = (v, size) => (size < 2 * (r + margin) ? size / 2 : Math.min(Math.max(v, r + margin), size - r - margin));
    return { x: fit(x, width), y: fit(y, height) };
}


// ── The wheel ────────────────────────────────────────────────────────────────────────────────────

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

const mouse = { x: 0, y: 0 };
let wheel = null;

/** Folders and macros this user can use, as plain data. */
function library() {
    const plain = doc => ({ id: doc.id, name: doc.name, sort: doc.sort, sorting: doc.sorting, folder: doc.folder?.id ?? null });
    return {
        folders: game.folders.filter(f => f.type === 'Macro').map(plain),
        macros: game.macros.filter(m => m.visible && m.canExecute).map(plain)
    };
}

class Wheel {
    constructor(folderId) {
        // Where to go back to, the wheel opened first at the front.
        this.path = [folderId];
        this.page = 0;
        this.hot = -1;
        this.opened = Date.now();
        this.start = { ...mouse };
        this.before = document.activeElement;
        // Near the edge of the window the wheel moves in, and a slot can be under the mouse without anyone aiming.
        this.aimed = false;

        this.element = document.createElement('div');
        this.element.id = `${MODULE_ID}-overlay`;
        this.element.addEventListener('pointermove', event => this.#aim(event));
        this.element.addEventListener('click', event => this.#click(event));
        this.element.addEventListener('contextmenu', event => { event.preventDefault(); this.back(); });
        this.onKey = event => this.#key(event);
        window.addEventListener('keydown', this.onKey, true);
        document.body.append(this.element);
        this.draw();
    }

    get folder() { return this.path.at(-1); }

    draw() {
        const { folders, macros } = library();
        this.entries = page(entriesOf(this.folder, folders, macros, game.macros.sortingMode), this.page);
        const count = this.entries.length;
        this.r = radius(count);
        this.center = fitCenter(this.start.x, this.start.y, this.r, window.innerWidth, window.innerHeight);

        const ring = document.createElement('div');
        ring.className = 'ring';
        ring.role = 'menu';
        ring.style.left = `${this.center.x}px`;
        ring.style.top = `${this.center.y}px`;
        ring.style.setProperty('--r', `${this.r}px`);

        this.title = game.folders.get(this.folder)?.name ?? t('MFW.Macros');
        ring.ariaLabel = this.title;
        this.middle = document.createElement('button');
        this.middle.type = 'button';
        this.middle.className = 'middle';
        ring.append(this.middle);

        this.buttons = this.entries.map((entry, i) => this.#slot(entry, i, count));
        ring.append(...this.buttons);
        this.element.replaceChildren(ring);
        this.heat(-1);
        this.middle.focus({ preventScroll: true });
    }

    #slot(entry, i, count) {
        const button = document.createElement('button');
        button.type = 'button';
        button.role = 'menuitem';
        button.className = `slot ${entry.type}`;
        const { x, y } = slotPosition(i, count, this.r);
        button.style.translate = `${x}px ${y}px`;
        button.ariaLabel = this.#label(entry);
        const macro = entry.type === 'macro' ? game.macros.get(entry.id) : null;
        const folder = entry.type === 'folder' ? game.folders.get(entry.id) : null;
        if (macro) {
            button.append(Object.assign(document.createElement('img'), { src: macro.img, alt: '' }),
                Object.assign(document.createElement('span'), { className: 'name', textContent: entry.name }));
        }
        else button.append(Object.assign(document.createElement('i'), { className: `fa-solid ${folder ? 'fa-folder' : 'fa-ellipsis'}`, inert: true }));
        if (folder) {
            const name = Object.assign(document.createElement('span'), { className: 'name', textContent: entry.name });
            button.append(name);
            if (folder.color) button.style.setProperty('--folder', folder.color.css ?? String(folder.color));
        }
        if (i < 9) button.append(Object.assign(document.createElement('kbd'), { textContent: String(i + 1) }));
        button.addEventListener('focus', () => this.heat(i));
        return button;
    }

    #label(entry) {
        return entry.type === 'more' ? t('MFW.More', { page: entry.page + 1, pages: entry.pages }) : entry.name;
    }

    /** Marks a slot and names it in the middle. */
    heat(i) {
        this.hot = i;
        this.buttons.forEach((button, at) => button.classList.toggle('hot', at === i));
        const text = this.entries[i] ? this.#label(this.entries[i]) : this.entries.length ? this.title : t('MFW.Empty');
        this.middle.textContent = text;
        this.middle.ariaLabel = this.path.length > 1 ? t('MFW.Back') : t('MFW.Close');
    }

    #aim(event) {
        if (Math.hypot(event.clientX - this.start.x, event.clientY - this.start.y) > 24) this.aimed = true;
        const i = slotAt(event.clientX - this.center.x, event.clientY - this.center.y, this.entries.length, this.r);
        if (i !== this.hot) this.heat(i);
    }

    #click(event) {
        if (event.target.closest('.middle')) return this.back();
        const at = this.buttons.indexOf(event.target.closest('.slot'));
        const i = at >= 0 ? at : this.hot;
        return i >= 0 ? this.pick(i) : this.close();
    }

    #key(event) {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const count = this.entries.length;
        const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1];
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
            ?? (event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0);
        if (event.key === 'Escape') this.close();
        else if (event.key === 'Backspace') this.back();
        else if (digit) { if (!event.repeat && digit <= count) this.pick(digit - 1); }
        else if (step && count) this.#turn(step);
        else if (event.key === 'Enter' || event.key === ' ') { if (this.hot >= 0) this.pick(this.hot); else this.back(); }
        else return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    /** Moves on by a slot; from the middle to the first or last. */
    #turn(step) {
        const count = this.entries.length;
        const i = this.hot < 0 ? (step > 0 ? 0 : count - 1) : (this.hot + step + count) % count;
        this.aimed = true;
        this.heat(i);
        this.buttons[i].focus({ preventScroll: true });
    }

    pick(i) {
        const entry = this.entries[i];
        if (!entry) return;
        if (entry.type === 'more') { this.page = entry.page; this.draw(); return; }
        if (entry.type === 'folder') { this.path.push(entry.id); this.page = 0; this.draw(); return; }
        this.close();
        game.macros.get(entry.id)?.execute();
    }

    back() {
        if (this.path.length < 2) { this.close(); return; }
        this.path.pop();
        this.page = 0;
        this.draw();
    }

    close() {
        window.removeEventListener('keydown', this.onKey, true);
        this.element.remove();
        if (wheel === this) wheel = null;
        if (this.before?.isConnected) this.before.focus?.({ preventScroll: true });
    }
}

/** Opens the wheel of a macro folder, given as a Folder, its id or its name; without one, the top level. */
export function openWheel(which) {
    wheel?.close();
    let folder = which?.id ? which : null;
    if (typeof which === 'string') {
        const macroFolders = game.folders.filter(f => f.type === 'Macro');
        folder = macroFolders.find(f => f.id === which) ?? macroFolders.find(f => f.name === which);
        if (!folder) { ui.notifications.warn(t('MFW.Gone')); return; }
    }
    const { folders, macros } = library();
    let id = folder?.id ?? null;
    // A single folder and nothing else: no point in a wheel with one slot.
    const top = id ? [] : entriesOf(null, folders, macros);
    if (top.length === 1 && top[0].type === 'folder') id = top[0].id;
    if (!id && !top.length) { ui.notifications.info(t('MFW.NoMacros')); return; }
    wheel = new Wheel(id);
}

/** Puts a macro on the hotbar that opens this folder's wheel. */
async function toHotbar(folder) {
    const macro = await Macro.implementation.create({
        name: folder.name, type: 'script', img: 'icons/svg/circle.svg',
        command: `game.modules.get('${MODULE_ID}')?.api?.open('${folder.id}');`
    });
    if (macro) await game.user.assignHotbarMacro(macro);
}


// ── Foundry glue ─────────────────────────────────────────────────────────────────────────────────

Hooks.once('init', () => {
    window.addEventListener('pointermove', event => { mouse.x = event.clientX; mouse.y = event.clientY; }, { capture: true, passive: true });
    game.keybindings.register(MODULE_ID, 'open', {
        name: 'MFW.Key',
        hint: 'MFW.KeyHint',
        editable: [{ key: 'KeyG' }],
        onDown: context => {
            if (context.repeat) return true;
            if (wheel) wheel.close(); else openWheel();
            return true;
        },
        // Held down, the wheel picks what the mouse is on when the key is let go.
        onUp: () => {
            if (wheel?.aimed && wheel.hot >= 0 && Date.now() - wheel.opened > 250) wheel.pick(wheel.hot);
            return false;
        }
    });
    game.modules.get(MODULE_ID).api = { open: openWheel };
});

// Foundry 14 renamed the fields of a menu entry; 13 only knows the old names.
const menuEntry = ({ label, icon, visible, onClick }) => (game.release.generation >= 14
    ? { label, icon, visible, onClick: (event, li) => onClick(li) }
    : { name: label, icon: `<i class="${icon}"></i>`, condition: visible, callback: onClick });

Hooks.on('getFolderContextOptions', (app, options) => {
    if (app.documentName !== 'Macro') return;
    const folderOf = li => game.folders.get((li.closest?.('[data-folder-id]') ?? li[0]?.closest('[data-folder-id]'))?.dataset.folderId);
    options.push(
        menuEntry({ label: 'MFW.OpenFolder', icon: 'fa-solid fa-dharmachakra', visible: () => true, onClick: li => openWheel(folderOf(li)) }),
        menuEntry({
            label: 'MFW.ToHotbar', icon: 'fa-solid fa-table-cells', onClick: li => toHotbar(folderOf(li)),
            visible: () => game.user.can('MACRO_SCRIPT') && Macro.implementation.canUserCreate(game.user)
        })
    );
});
