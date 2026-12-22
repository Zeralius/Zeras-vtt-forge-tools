// Meows Kit: imports a one-shot kit written by Meows' Familiar tab.
//
// A kit is a folder somewhere under Data with a kit.json in it and the pictures beside it. Meows
// has already done the work that needs a desktop: the maps are fitted and framed, the tokens cut
// round, the grid worked out or deliberately switched off. This module does the part that needs
// Foundry: a Folder named after the kit, one Scene per map, one JournalEntry per handout and per
// note, one Actor per token, and the run sheet as a journal entry per scene with the fights on
// it, the tokens placed hidden on the map. Five maps in the kit, five scenes in the folder, in
// order.
//
// Nothing here talks to Meows. The folder is the whole interface, which is why it is a kit.json
// and not a socket: it can be uploaded through Foundry's own file picker, dropped on the server
// by hand, or written there by Meows once it can reach the server.

const MODULE_ID = 'meows-kit';
const KIT_VERSION = 1;

// Where 0.1.0 and 0.2.0 sent kits. Foundry replaces a module's folder when it updates the module,
// so anything uploaded in here is deleted by the next update. Kits go in the world now, and the
// ones still in here get moved out on the next start.
const OLD_KITS_ROOT = 'modules/meows-kit/kits';

// Foundry will not take a square grid smaller than this.
const MIN_GRID_SIZE = 50;

// The gap Foundry leaves between things sorted by hand.
const SORT_STEP = 100000;

Hooks.once('init', () => {
    game.settings.register(MODULE_ID, 'lastFolder', {
        name: 'Last kit folder',
        scope: 'world',
        config: false,
        type: String,
        default: ''
    });
    game.settings.register(MODULE_ID, 'makeActors', {
        name: 'MEOWSKIT.MakeActors',
        hint: 'MEOWSKIT.MakeActorsHint',
        scope: 'world',
        config: true,
        type: Boolean,
        default: true
    });
    game.settings.register(MODULE_ID, 'placeTokens', {
        name: 'MEOWSKIT.PlaceTokens',
        hint: 'MEOWSKIT.PlaceTokensHint',
        scope: 'world',
        config: true,
        type: Boolean,
        default: true
    });
    game.settings.registerMenu(MODULE_ID, 'import', {
        name: 'MEOWSKIT.Import',
        label: 'MEOWSKIT.ImportLabel',
        hint: 'MEOWSKIT.ImportHint',
        icon: 'fas fa-basket-shopping',
        type: ImportKitMenu,
        restricted: true
    });
});

// A button at the top of the Scenes sidebar, where a GM looking for a way to bring maps in
// would look first. The hook hands a jQuery object on v12 and an element on v13+, so both are
// taken.
Hooks.on('renderSceneDirectory', (app, html) => {
    if (!game.user.isGM) return;
    const root = html instanceof HTMLElement ? html : html[0];
    if (!root || root.querySelector(`.${MODULE_ID}-import`)) return;
    const header = root.querySelector('.directory-header .action-buttons') ?? root.querySelector('.directory-header');
    if (!header) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${MODULE_ID}-import`;
    button.innerHTML = `<i class="fas fa-basket-shopping"></i> ${game.i18n.localize('MEOWSKIT.ImportLabel')}`;
    button.addEventListener('click', () => chooseKit());
    header.appendChild(button);
});

/** The settings-menu shape Foundry wants: something with render(). It just asks for the kit. */
class ImportKitMenu extends foundry.applications.api.ApplicationV2 {
    async render() {
        chooseKit();
        return this;
    }
}

function filePicker() {
    return foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
}

/** Where kits live: in the world, so they travel with it and no module update touches them. */
function kitsRoot() {
    return `worlds/${game.world.id}/meows-kits`;
}

/** Makes every folder along the path that is not there yet. */
async function ensureDirectory(path, source = 'data') {
    const Picker = filePicker();
    let current = '';
    for (const segment of path.split('/').filter(Boolean)) {
        current = current ? `${current}/${segment}` : segment;
        try {
            await Picker.browse(source, current);
        } catch {
            await Picker.createDirectory(source, current);
        }
    }
}

let busy = false;

/** Runs one upload or import at a time, and never lets one fail without a word. */
async function oneAtATime(work) {
    if (busy) {
        ui.notifications.warn(game.i18n.localize('MEOWSKIT.Busy'));
        return null;
    }
    busy = true;
    try {
        return await work();
    } catch (error) {
        console.error(`${MODULE_ID} |`, error);
        ui.notifications.error(game.i18n.format('MEOWSKIT.ImportStopped', { error: error.message }), { permanent: true });
        return null;
    } finally {
        busy = false;
    }
}

/** A progress bar in the notifications: call it with the name of each step as it starts. */
function progressBar(message, total) {
    const bar = ui.notifications.info(message, { progress: true, console: false });
    let done = 0;
    return {
        step: name => bar.update({ pct: Math.min(done++ / Math.max(total, 1), 0.99), message: `${message} ${name}` }),
        end: () => bar.update({ pct: 1, message })
    };
}

/** Uploads one file, trying again when the connection drops. Foundry's upload doesn't throw then. */
export async function uploadFile(Picker, source, directory, file, pause = 1000) {
    for (let attempt = 1; ; attempt++) {
        const result = await Picker.upload(source, directory, file, {}, { notify: false });
        if (result?.path) return result.path;
        if (attempt === 3) throw new Error(file.name);
        await new Promise(resolve => setTimeout(resolve, attempt * pause));
    }
}

/** Where the kit is: on the GM's computer, or already on the server. */
async function chooseKit() {
    await foundry.applications.api.DialogV2.wait({
        window: { title: game.i18n.localize('MEOWSKIT.Import'), icon: 'fas fa-basket-shopping' },
        content: `<p>${game.i18n.localize('MEOWSKIT.ChooseHint')}</p>`,
        rejectClose: false,
        buttons: [
            { action: 'computer', icon: 'fas fa-upload', label: 'MEOWSKIT.FromComputer', default: true, callback: () => pickFromComputer() },
            { action: 'server', icon: 'fas fa-server', label: 'MEOWSKIT.FromServer', callback: () => { pickAndImport(); } }
        ]
    });
}

/** The browser's own folder dialog. Foundry's picker can choose a folder but not upload one. */
function pickFromComputer() {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.addEventListener('change', () => oneAtATime(async () => {
        const base = await uploadKit([...input.files]);
        if (base) await buildKit(base);
    }));
    input.click();
}

/**
 * The files of a chosen folder that belong to its kit, with their paths inside it. Null when
 * there is no kit.json at the top: that is some other folder, and nothing of it is uploaded.
 */
export function kitFiles(files) {
    const inside = files.map(file => ({ file, path: (file.webkitRelativePath || file.name).split('/').slice(1).join('/') }));
    if (!inside.some(({ path }) => path === 'kit.json')) return null;
    return inside.filter(({ path }) => path === 'kit.json' || /^(maps|tokens|handouts|notes)\/[^/]+$/.test(path));
}

/** Copies a kit from the GM's computer into the world's kits folder. Returns where it is now. */
async function uploadKit(files) {
    if (!files.length) return null;
    const folder = (files[0].webkitRelativePath || '').split('/')[0];
    const kit = kitFiles(files);
    if (!kit) {
        ui.notifications.error(game.i18n.format('MEOWSKIT.NotAKit', { folder }));
        return null;
    }

    const Picker = filePicker();
    const source = globalThis.ForgeVTT?.usingTheForge ? 'forgevtt' : 'data';
    const root = `${kitsRoot()}/${folder}`;
    // kit.json last, so a half-finished upload is not mistaken for a kit.
    kit.sort((a, b) => (a.path === 'kit.json') - (b.path === 'kit.json'));
    let base = null;
    const progress = progressBar(game.i18n.format('MEOWSKIT.Uploading', { count: kit.length, folder }), kit.length);
    try {
        for (const directory of new Set(kit.map(({ path }) => `${root}/${path}`.split('/').slice(0, -1).join('/')))) {
            await ensureDirectory(directory, source);
        }
        for (const { file, path } of kit) {
            const directory = `${root}/${path}`.split('/').slice(0, -1).join('/');
            progress.step(path);
            const uploaded = await uploadFile(Picker, source, directory, file);
            if (path === 'kit.json') base = uploaded.replace(/\/kit\.json.*$/, '');
        }
    } catch (error) {
        console.error(`${MODULE_ID} | uploading ${folder}`, error);
        ui.notifications.error(game.i18n.format('MEOWSKIT.UploadFailed', { folder, error: error.message }), { permanent: true });
        return null;
    } finally {
        progress.end();
    }
    return base;
}

/** Foundry's own folder picker, starting where the last kit was, then the import. */
async function pickAndImport() {
    let start = game.settings.get(MODULE_ID, 'lastFolder');
    if (!start || start.startsWith(OLD_KITS_ROOT)) {
        start = kitsRoot();
        try {
            await ensureDirectory(start);
        } catch (error) {
            console.warn(`${MODULE_ID} | could not make ${start}`, error);
        }
    }
    const Picker = filePicker();
    const picker = new Picker({
        type: 'folder',
        current: start,
        callback: async (folder, chosen) => {
            // The picker hands back a path without its bucket, which leads nowhere from here.
            if (chosen?.activeSource === 's3') {
                ui.notifications.error(game.i18n.localize('MEOWSKIT.NotFromS3'));
                return;
            }
            await game.settings.set(MODULE_ID, 'lastFolder', folder.split('/').slice(0, -1).join('/'));
            await importKit(folder);
        }
    });
    picker.render(true);
}

/**
 * Reads kit.json from the folder and builds everything it describes.
 *
 * `ifExists` decides what happens when the kit was imported before: 'ask' (the default) asks the
 * GM, 'update' brings that import up to date, 'skip' does nothing, 'again' makes a second set.
 */
export function importKit(folder, options) {
    return oneAtATime(() => buildKit(folder, options));
}

async function buildKit(folder, { ifExists = 'ask' } = {}) {
    const base = encodePath(folder.replace(/\/+$/, ''));
    const fileUrl = file => `${base}/${encodePath(file)}`;
    const shownFolder = decodePath(base);
    let kit;
    try {
        const response = await fetch(`${base}/kit.json`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        const text = await response.text();
        try {
            kit = JSON.parse(text);
        } catch (error) {
            ui.notifications.error(game.i18n.format('MEOWSKIT.BadManifest', { folder: shownFolder, error: error.message }));
            return null;
        }
    } catch (error) {
        ui.notifications.error(game.i18n.format('MEOWSKIT.NoManifest', { folder: shownFolder, error: error.message }));
        return null;
    }

    if (kit?.meowsKit !== KIT_VERSION) {
        ui.notifications.error(game.i18n.format('MEOWSKIT.WrongVersion', { found: String(kit?.meowsKit ?? '?'), wanted: String(KIT_VERSION) }));
        return null;
    }

    const title = kit.title || shownFolder.split('/').pop();

    let world = null;   // what an earlier import made, when this one is to update it
    const unfinished = game.folders.filter(f => f.getFlag(MODULE_ID, 'unfinished') && f.getFlag(MODULE_ID, 'kit') === base);
    if (unfinished.length && ifExists !== 'again') {
        if (ifExists === 'skip') return null;
        const redo = await foundry.applications.api.DialogV2.confirm({
            window: { title: game.i18n.localize('MEOWSKIT.UnfinishedTitle') },
            content: `<p>${game.i18n.format('MEOWSKIT.Unfinished', { title: foundry.utils.escapeHTML(title) })}</p>`
        });
        if (!redo) return null;
        for (const old of unfinished) await old.delete({ deleteSubfolders: true, deleteContents: true });
    } else if (ifExists !== 'again' && alreadyImported(base)) {
        if (ifExists === 'skip') return null;
        const choice = ifExists === 'update' ? 'update' : await foundry.applications.api.DialogV2.wait({
            window: { title: game.i18n.localize('MEOWSKIT.AlreadyImportedTitle') },
            content: `<p>${game.i18n.format('MEOWSKIT.AlreadyImported', { title: foundry.utils.escapeHTML(title) })}</p>`,
            rejectClose: false,
            buttons: [
                { action: 'update', icon: 'fas fa-rotate', label: 'MEOWSKIT.Update', default: true },
                { action: 'again', icon: 'fas fa-copy', label: 'MEOWSKIT.Again' },
                { action: 'cancel', icon: 'fas fa-xmark', label: 'MEOWSKIT.Cancel' }
            ]
        });
        if (choice === 'update') world = await kitInWorld(base, title);
        else if (choice !== 'again') return null;
    }

    const folders = [];
    const failed = [];          // names of what could not be made
    // Marked until the import is through, so one cut off by a reload can be told from a whole one.
    // An update isn't: running it again picks up where it stopped.
    const makeFolder = async type => {
        const folder = await Folder.create({ name: title, type, sorting: 'm', color: '#6b4e2a', flags: { [MODULE_ID]: { kit: base, ...(world ? {} : { unfinished: true }) } } });
        folders.push(folder);
        return folder;
    };
    const steps = ['scenes', 'handouts', 'notes', 'tokens', 'encounters'].reduce((sum, key) => sum + (kit[key]?.length ?? 0), 0);
    const progress = progressBar(game.i18n.format(world ? 'MEOWSKIT.Updating' : 'MEOWSKIT.Importing', { title }), steps);
    let made, report;
    try {
        ({ made, report } = await makeEverything(kit, { title, base, fileUrl, makeFolder, failed, progress, world }));
    } finally {
        progress.end();
    }
    if (!world) for (const done of folders) await done.unsetFlag(MODULE_ID, 'unfinished');

    const missing = await missingPictures(kit, fileUrl);
    if (missing.length) {
        ui.notifications.warn(game.i18n.format('MEOWSKIT.MissingPictures', { folder: shownFolder, files: missing.join(', ') }), { permanent: true });
    }

    if (failed.length) {
        ui.notifications.warn(game.i18n.format('MEOWSKIT.SomeFailed', { names: failed.join(', ') }), { permanent: true });
    }

    if (report.kept.length) ui.notifications.warn(game.i18n.format('MEOWSKIT.Kept', { names: report.kept.join(', ') }), { permanent: true });
    if (report.resized.length) ui.notifications.warn(game.i18n.format('MEOWSKIT.Resized', { names: report.resized.join(', ') }), { permanent: true });
    if (report.leftover.length) ui.notifications.info(game.i18n.format('MEOWSKIT.Leftover', { names: report.leftover.join(', ') }), { permanent: true });
    if (report.repainted) ui.notifications.info(game.i18n.localize('MEOWSKIT.Repainted'), { permanent: true });

    const something = Object.values(made).some(count => count > 0);
    ui.notifications.info(game.i18n.format(!world ? 'MEOWSKIT.Done' : something ? 'MEOWSKIT.UpdateDone' : 'MEOWSKIT.UpdateNothing', { title, ...made }));
    console.log(`${MODULE_ID} | ${world ? 'updated' : 'imported'} "${title}" from ${base}:`, made, report);
    // Meows up to 6.4.0 puts kits for a server in the module folder. Get them out right away.
    if (base.startsWith(`${OLD_KITS_ROOT}/`)) await relocateOldKits();
    return made;
}

/**
 * The scenes, journal entries, actors and tokens a kit describes. What fails is added to `failed`.
 *
 * With `world` (from `kitInWorld`) it brings an earlier import up to date instead: what is there
 * already is changed only where the kit changed since, what is new is made, nothing is deleted.
 */
async function makeEverything(kit, { title, base, fileUrl, makeFolder, failed, progress, world = null }) {
    const made = { scenes: 0, journals: 0, actors: 0, tokens: 0, updated: 0 };
    const report = { kept: [], resized: [], leftover: [], repainted: 0 };
    const source = file => `${home(base)}/${encodePath(file)}`;
    const scenes = new Map();   // map file -> Scene
    const actors = new Map();   // token file -> Actor

    // One folder per document type, all named after the kit, since Foundry folders are per type.
    const folders = {};
    const folderFor = async type => (folders[type] ??= world?.folders[type] ?? await makeFolder(type)).id;

    const maps = kit.scenes ?? [];
    const handouts = kit.handouts ?? [];
    const tokens = kit.tokens ?? [];
    // A picture renamed in Meows has a new file and a new name, but still the same size.
    const sizes = new Map(await Promise.all([...maps, ...handouts, ...tokens].map(async ({ file }) => [file, await fileSize(fileUrl(file))])));
    const sizeKey = file => sizes.get(file) && `bytes:${sizes.get(file)}`;
    const oldScenes = matchItems(maps.map(m => [source(m.file), `name:${m.name}`, sizeKey(m.file)]), world?.scenes);
    for (const [index, map] of maps.entries()) {
        progress.step(map.name);
        const fit = fitGrid(map);
        if (fit.scale !== 1) console.log(`${MODULE_ID} | ${map.name}: scaled by ${fit.scale.toFixed(3)} so the grid is a whole ${fit.gridSize} px`);
        // What the kit says, kept on the scene so the next update knows what Meows changed.
        const now = { name: map.name, src: fileUrl(map.file), fit: fitKey(fit), caption: map.caption || '', bytes: sizes.get(map.file) };
        try {
            const old = oldScenes.get(index);
            if (old) {
                scenes.set(map.file, old);
                if (await updateScene(old, fit, now, source(map.file), report)) made.updated++;
                continue;
            }
            const scene = await Scene.create({
                name: map.name,
                folder: await folderFor('Scene'),
                width: fit.width,
                height: fit.height,
                // A picture moved back needs room beside it, or its edge is cut off. Foundry rounds
                // the padding up to whole squares, so its smallest step is one square or a few.
                padding: fit.offsetX || fit.offsetY ? 0.05 : 0,
                // In the evening's order, which the names alone don't give.
                sort: (index + 1) * SORT_STEP,
                // The grid starts at the canvas's corner; the map's own lines start a few pixels
                // in. Moving the picture back by that much puts the two on top of each other.
                ...backgroundData(now.src, fit.offsetX, fit.offsetY),
                grid: { type: gridType(fit), size: fit.gridSize },
                // A kit has no walls or lights, and without this players see nothing but black.
                environment: { globalLight: { enabled: true } },
                navigation: false,
                navName: map.name,
                flags: { [MODULE_ID]: { source: source(map.file), made: now, caption: now.caption } }
            });
            scenes.set(map.file, scene);
            made.scenes++;
        } catch (error) {
            console.error(`${MODULE_ID} | scene ${map.name}`, error);
            ui.notifications.warn(game.i18n.format('MEOWSKIT.SceneFailed', { name: map.name, error: error.message }));
        }
    }

    // The run sheet: one journal entry per scene that has fights on it, a page per fight; fights
    // on no map go in an entry named after the kit.
    const sheets = new Map();   // map file, or '' -> its fights
    for (const encounter of kit.encounters ?? []) {
        const file = scenes.has(encounter.map) ? encounter.map : '';
        if (!sheets.has(file)) sheets.set(file, []);
        sheets.get(file).push(encounter);
    }
    const notes = await Promise.all((kit.notes ?? []).map(async file => {
        const note = { file, name: file.split('/').pop().replace(/\.md$/i, '') };
        try {
            const response = await fetch(fileUrl(file), { cache: 'no-store' });
            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
            note.markdown = await response.text();
        } catch (error) {
            note.error = error;
        }
        return note;
    }));
    const sheetName = file => file
        ? game.i18n.format('MEOWSKIT.RunSheetFor', { scene: scenes.get(file).name })
        : game.i18n.format('MEOWSKIT.RunSheet', { title });
    // A scene leads to its run sheet, whatever either is called by now.
    const linked = new Map([...scenes].filter(([, scene]) => scene.journal).map(([file, scene]) => [scene.journal.id, source(`#${file}`)]));
    const journalKeys = [
        ...handouts.map(h => [source(h.file), `image:${h.name}`, sizeKey(h.file)]),
        ...notes.map(n => [source(n.file), `text:${n.name}`, n.markdown && `hash:${textHash(n.markdown)}`]),
        ...[...sheets.keys()].map(file => [source(`#${file}`), `text:${sheetName(file)}`])
    ];
    const oldEntries = matchItems(journalKeys, world?.journals.map(({ doc, keys }) => ({ doc, keys: [...keys, linked.get(doc.id)] })));
    let entries = 0;   // handouts, then notes, then the run sheets, in the kit's order

    for (const handout of handouts) {
        progress.step(handout.name);
        const index = entries++;
        const src = fileUrl(handout.file);
        const now = { name: handout.name, src, caption: handout.caption || '', bytes: sizes.get(handout.file) };
        try {
            const old = oldEntries.get(index);
            if (old) {
                if (await updateHandout(old, now, source(handout.file), report)) made.updated++;
                continue;
            }
            await JournalEntry.create({
                name: handout.name,
                folder: await folderFor('JournalEntry'), sort: (index + 1) * SORT_STEP,
                pages: [{ name: handout.name, type: 'image', src, image: { caption: now.caption } }],
                flags: { [MODULE_ID]: { source: source(handout.file), made: now } }
            });
            made.journals++;
        } catch (error) {
            console.error(`${MODULE_ID} | handout ${handout.name}`, error);
            failed.push(handout.name);
        }
    }

    for (const { file, name, markdown, error: unread } of notes) {
        progress.step(file);
        const index = entries++;
        try {
            if (unread) throw unread;
            const old = oldEntries.get(index);
            if (old) {
                const page = old.pages.contents.find(p => p.type === 'text');
                const formerName = decodePath((old.getFlag(MODULE_ID, 'source') ?? '').split('/').pop()).replace(/\.md$/i, '');
                const rename = formerName !== name && old.name === formerName;
                await old.update({ ...(rename ? { name } : {}), flags: { [MODULE_ID]: { source: source(file) } } });
                const changed = page && await updatePage(page, markdown, report, name);
                if (page && rename) await page.update({ name });
                if (changed || rename) made.updated++;
                continue;
            }
            await JournalEntry.create({
                name,
                folder: await folderFor('JournalEntry'), sort: (index + 1) * SORT_STEP,
                pages: [markdownPage(name, markdown)],
                flags: { [MODULE_ID]: { source: source(file) } }
            });
            made.journals++;
        } catch (error) {
            console.error(`${MODULE_ID} | note ${file}`, error);
            ui.notifications.warn(game.i18n.format('MEOWSKIT.NoteFailed', { note: file, error: error.message }));
        }
    }

    const renamed = new Map();   // a monster's name at the last import -> its name now
    if (game.settings.get(MODULE_ID, 'makeActors') && tokens.length) {
        const type = firstActorType(game.documentTypes?.Actor ?? Object.keys(CONFIG.Actor.dataModels ?? {}));
        if (!type) ui.notifications.warn(game.i18n.localize('MEOWSKIT.NoActorType'));
        const oldActors = matchItems(tokens.map(t => [source(t.file), `name:${t.name}`, sizeKey(t.file)]), world?.actors);
        for (const [index, token] of tokens.entries()) {
            if (!type) break;
            progress.step(token.name);
            const src = fileUrl(token.file);
            const now = { name: token.name, src, disposition: dispositionOf(token.side), bytes: sizes.get(token.file) };
            try {
                const old = oldActors.get(index);
                if (old) {
                    actors.set(token.file, old);
                    renamed.set(old.getFlag(MODULE_ID, 'made')?.name ?? old.name, token.name);
                    if (await updateActor(old, now, source(token.file), home(base), report)) made.updated++;
                    continue;
                }
                const actor = await Actor.create({
                    name: token.name,
                    type,
                    folder: await folderFor('Actor'),
                    img: src,
                    prototypeToken: { name: token.name, texture: { src }, disposition: now.disposition },
                    flags: { [MODULE_ID]: { source: source(token.file), made: now } }
                });
                actors.set(token.file, actor);
                made.actors++;
            } catch (error) {
                console.error(`${MODULE_ID} | token ${token.name}`, error);
                failed.push(token.name);
            }
        }
    }

    const labels = {
        onTheMap: game.i18n.localize('MEOWSKIT.OnTheMap'),
        unnamed: game.i18n.localize('MEOWSKIT.UnnamedFight')
    };
    for (const [file, fights] of sheets) {
        const scene = file ? scenes.get(file) : null;
        const name = sheetName(file);
        progress.step(name);
        const index = entries++;
        // Written with the kit's name for the map, so renaming the scene here is no change to the text.
        const mapName = maps.find(m => m.file === file)?.name;
        const pages = fights.map(fight => {
            const page = markdownPage(fight.name || labels.unnamed, runSheetPage(fight, mapName, labels));
            Object.assign(page.flags[MODULE_ID], { fight: page.name, groups: groupCounts(fight.groups) });
            return page;
        });

        // The fights with tokens still to place: all of a new sheet, only what was added to an old one.
        let toPlace = fights;
        try {
            const old = oldEntries.get(index);
            if (old) {
                toPlace = await updateSheet(old, fights, pages, { made, report, renamed });
                if (!old.getFlag(MODULE_ID, 'source')) await old.setFlag(MODULE_ID, 'source', source(`#${file}`));
                if (scene && !scene.journal) await scene.update({ journal: old.id });
            } else {
                const entry = await JournalEntry.create({
                    name, folder: await folderFor('JournalEntry'), sort: (index + 1) * SORT_STEP, pages,
                    flags: { [MODULE_ID]: { source: source(`#${file}`) } }
                });
                made.journals++;
                // The notes button on the scene opens it. A journal the GM linked instead stays.
                if (scene && !scene.journal) await scene.update({ journal: entry.id });
            }
        } catch (error) {
            console.error(`${MODULE_ID} | run sheet ${name}`, error);
            failed.push(name);
            if (world) continue;
        }

        if (scene && game.settings.get(MODULE_ID, 'placeTokens')) {
            made.tokens += await placeTokens(scene, toPlace, { actors, tokens, fileUrl });
        }
    }

    if (world) {
        report.leftover.push(
            ...leftovers(home(base), world.scenes, maps.map(m => source(m.file)), oldScenes),
            ...leftovers(home(base), world.journals, journalKeys.map(([key]) => key), oldEntries),
            ...leftovers(home(base), world.actors, tokens.map(t => source(t.file)), actors)
        );
    }
    return { made, report };
}

/** Puts the fights' tokens on the scene, hidden, in rows along the top. Returns how many. */
async function placeTokens(scene, fights, { actors, tokens, fileUrl }) {
    // A token's footprint in grid squares: its actor's prototype size where there is an actor,
    // one square otherwise.
    const sizeOf = tokenFile => {
        const prototype = actors.get(tokenFile)?.prototypeToken;
        return { width: prototype?.width || 1, height: prototype?.height || 1 };
    };
    const step = scene.grid.size;
    const there = scene.tokens.contents;
    const taken = there.map(t => ({ x: t.x, y: t.y, width: t.width * step, height: t.height * step }));
    const spots = layoutTokens(fights, { step, sceneWidth: scene.width, origin: firstSquare(scene), sizeOf, taken });
    const nameOf = numberer(fights, name => highestNumber(name, there.map(t => t.name)));

    const placed = [];
    for (const { group, x, y } of spots) {
        const actor = actors.get(group.token);
        if (actor) {
            const doc = await actor.getTokenDocument({ x, y, hidden: true });
            placed.push({ ...doc.toObject(), name: nameOf(group.token, doc.name) });
        } else {
            placed.push({
                name: nameOf(group.token, group.name),
                x, y, hidden: true,
                texture: { src: fileUrl(group.token) },
                disposition: dispositionOf(tokens.find(t => t.file === group.token)?.side)
            });
        }
    }
    if (!placed.length) return 0;
    try {
        await scene.createEmbeddedDocuments('Token', placed);
        return placed.length;
    } catch (error) {
        console.error(`${MODULE_ID} | tokens on ${scene.name}`, error);
        ui.notifications.warn(game.i18n.format('MEOWSKIT.TokensFailed', { name: scene.name, error: error.message }));
        return 0;
    }
}

// ---- bringing an earlier import up to date ----

/** Where a kit's file lives, whether the path is from before or after the kits left the module folder. */
function home(src) {
    return encodePath(relocatedPath(decodePath(src ?? ''), kitsRoot()) ?? src ?? '');
}

/**
 * What the world has of a kit: its folders, and every document that may be part of it with the
 * keys it can be recognised by. Newest first, so of two sets the later one is brought up to date.
 */
async function kitInWorld(base, title) {
    const flagged = game.folders.filter(f => home(f.getFlag(MODULE_ID, 'kit')) === home(base));
    const folders = {};
    const inFolder = {};
    for (const type of ['Scene', 'JournalEntry', 'Actor']) {
        // 0.2.0 left no mark on its folders, only the kit's name.
        let own = flagged.filter(f => f.type === type);
        if (!own.length) own = game.folders.filter(f => f.type === type && f.name === title && !f.getFlag(MODULE_ID, 'kit'));
        folders[type] = own.sort(newestFirst)[0];
        inFolder[type] = doc => own.some(f => f.id === doc.folder?.id);
    }
    const candidates = (collection, type, keysOf) => Promise.all(collection.contents.sort(newestFirst).map(async doc => {
        const flag = doc.getFlag(MODULE_ID, 'source');
        const picture = pictureOf(doc);
        const ours = home(flag ?? picture).startsWith(`${home(base)}/`);
        // Up to 0.3.0 no size was kept, but the old picture is still in the kit's folder.
        const bytes = ours && (doc.getFlag(MODULE_ID, 'made')?.bytes ?? (!flag && await fileSize(encodePath(picture))));
        return { doc, keys: [ours && flag && home(flag), bytes && `bytes:${bytes}`, ...keysOf(doc, inFolder[type](doc))].filter(Boolean) };
    }));
    return {
        folders,
        scenes: await candidates(game.scenes, 'Scene', (s, inside) => [...sceneImages(s).map(({ src }) => src && home(src)), inside && `name:${s.name}`]),
        journals: await candidates(game.journal, 'JournalEntry', (j, inside) => {
            const pages = j.pages.contents;
            // The words of a note, by which one renamed in Meows is still known.
            return [...pages.map(p => p.src && home(p.src)), inside && `${pages[0]?.type}:${j.name}`,
                inside && pages.length === 1 && `hash:${pages[0].getFlag(MODULE_ID, 'hash')}`];
        }),
        actors: await candidates(game.actors, 'Actor', (a, inside) => [a.img && home(a.img), inside && `name:${a.name}`])
    };
}

/** The picture a scene, journal entry or actor shows first. */
function pictureOf(doc) {
    if (doc.documentName === 'Scene') return sceneImages(doc)[0]?.src;
    return doc.documentName === 'Actor' ? doc.img : doc.pages.contents[0]?.src;
}

/**
 * Whether nobody has changed a document since it was made, by Foundry's own dates. The import
 * itself comes back to some, and Foundry can take a moment, so two seconds still count as made.
 */
function asMade({ _stats }) {
    return !!_stats?.createdTime && _stats.modifiedTime - _stats.createdTime < 2000;
}

/** The fields of a document from 0.3.0 or older that the GM may have changed, so they stay. */
function unsureFields(doc, src, ...others) {
    if (asMade(doc)) return ['bytes'];
    // Meows names a picture's file after it, so a name like the file's is still the kit's.
    const named = decodePath((src ?? '').split('/').pop()).replace(/\.[^.]+$/, '') === doc.name;
    return ['bytes', ...others, ...(named ? [] : ['name'])];
}

function newestFirst(a, b) {
    return (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0);
}

/**
 * Finds each item's document: by its first key where any document has that, then by its second,
 * and so on. Of several, the one that fits the most keys wins. No document is taken twice.
 * Returns item index -> document.
 */
export function matchItems(items, candidates = []) {
    const found = new Map();
    const taken = new Set();
    const passes = Math.max(0, ...items.map(keys => keys.length));
    for (let pass = 0; pass < passes; pass++) {
        items.forEach((keys, index) => {
            if (found.has(index) || !keys[pass]) return;
            const fits = candidate => keys.filter(key => candidate.keys.includes(key)).length;
            const best = candidates
                .filter(c => !taken.has(c.doc) && c.keys.includes(keys[pass]))
                .reduce((a, b) => (!a || fits(b) > fits(a) ? b : a), null);
            if (!best) return;
            found.set(index, best.doc);
            taken.add(best.doc);
        });
    }
    return found;
}

/** Names of what came from the kit and is in it no more. Older sets of the same things don't count. */
function leftovers(base, candidates, current, matched) {
    const used = new Set(matched.values());
    return candidates.filter(({ doc }) => {
        const source = home(doc.getFlag(MODULE_ID, 'source'));
        return source.startsWith(`${base}/`) && !current.includes(source) && !used.has(doc);
    }).map(({ doc }) => doc.name);
}

/**
 * The fields to change: those the kit changed since the last import, and the document doesn't
 * have yet. `before` is what the kit said then. Without it (0.3.0 and older) a field counts as
 * changed when it differs, except those in `unsure`, where the GM may be the one who changed it.
 */
export function changedFields(now, before, current, unsure = []) {
    return Object.keys(now).filter(key => (before ? now[key] !== before[key] : !unsure.includes(key)) && now[key] !== current[key]);
}

function gridType(fit) {
    return fit.gridless ? CONST.GRID_TYPES.GRIDLESS : CONST.GRID_TYPES.SQUARE;
}

/** Size, grid and shift as one value: they only make sense together. */
function fitKey(fit) {
    return [fit.width, fit.height, gridType(fit), fit.gridSize, fit.offsetX, fit.offsetY].join(' ');
}

/** Whether a picture was drawn anew under the same name, seen from the file's size only. */
function isRepainted(changed, before, now, report) {
    const repainted = changed.includes('bytes') && !!before?.bytes && !!now.bytes && before.src === now.src;
    if (repainted) report.repainted++;
    return repainted;
}

/** Brings a scene up to date. Walls, lights and tokens move along with the picture. */
async function updateScene(scene, fit, now, source, report) {
    const before = scene.getFlag(MODULE_ID, 'made');
    const levels = scenesHaveLevels();
    const [shiftX, shiftY] = levels ? [scene.shiftX, scene.shiftY] : [scene.background.offsetX, scene.background.offsetY];
    const images = sceneImages(scene);
    const picture = images.find(({ src }) => src && (src === before?.src || home(src) === source)) ?? images[0];
    const current = {
        name: scene.name,
        src: picture?.src ?? '',
        fit: [scene.width, scene.height, scene.grid.type, scene.grid.size, shiftX, shiftY].join(' '),
        caption: scene.getFlag(MODULE_ID, 'caption') ?? ''
    };
    const changed = changedFields(now, before, current, unsureFields(scene, picture?.src));
    const repainted = isRepainted(changed, before, now, report);

    const update = { flags: { [MODULE_ID]: { source, made: now } } };
    const options = {};
    if (changed.includes('name')) Object.assign(update, { name: now.name, navName: now.name });
    if (changed.includes('caption')) update.flags[MODULE_ID].caption = now.caption;
    if (changed.includes('fit')) {
        Object.assign(update, { width: fit.width, height: fit.height, grid: { type: gridType(fit), size: fit.gridSize } });
        if (levels) Object.assign(update, { shiftX: fit.offsetX, shiftY: fit.offsetY });
        else update.background = { offsetX: fit.offsetX, offsetY: fit.offsetY };
        if ((fit.offsetX || fit.offsetY) && !scene.padding) update.padding = 0.05;
        options.autoReposition = true;
        const placed = ['walls', 'lights', 'tokens', 'tiles', 'drawings', 'notes', 'sounds'].some(key => scene[key]?.size);
        if (placed && (fit.width !== scene.width || fit.height !== scene.height)) report.resized.push(scene.name);
    }
    if (changed.includes('src') && !levels) update.background = { ...update.background, src: now.src };
    await scene.update(update, options);
    if (changed.includes('src') && levels) {
        await scene.updateEmbeddedDocuments('Level', [{ _id: picture?.level ?? scene.initialLevel?.id, 'background.src': now.src }]);
    }

    if (repainted || changed.includes('src') || changed.includes('fit')) {
        try {
            // The old picture may still be loaded under this name. On the canvas it has to stay.
            if (canvas.scene !== scene) await PIXI.Assets.unload(now.src);
            const { thumb } = await scene.createThumbnail();
            await scene.update({ thumb });
        } catch (error) {
            console.warn(`${MODULE_ID} | thumbnail of ${scene.name}`, error);
        }
    }
    return repainted || changed.some(key => key !== 'bytes');
}

async function updateHandout(entry, now, source, report) {
    const before = entry.getFlag(MODULE_ID, 'made');
    const page = entry.pages.contents.find(p => p.type === 'image');
    if (!page) return false;
    const changed = changedFields(now, before, { name: entry.name, src: page.src, caption: page.image.caption ?? '' }, asMade(entry) && asMade(page) ? ['bytes'] : unsureFields(entry, page.src, 'caption'));
    const repainted = isRepainted(changed, before, now, report);
    await entry.update({ ...(changed.includes('name') ? { name: now.name } : {}), flags: { [MODULE_ID]: { source, made: now } } });
    const update = { _id: page.id };
    if (changed.includes('name')) update.name = now.name;
    if (changed.includes('src')) update.src = now.src;
    if (changed.includes('caption')) update['image.caption'] = now.caption;
    const anything = Object.keys(update).length > 1;
    if (anything) await entry.updateEmbeddedDocuments('JournalEntryPage', [update]);
    return repainted || anything;
}

/** Brings an actor's name, picture and side up to date, and leaves the rest of the sheet alone. */
async function updateActor(actor, now, source, base, report) {
    const before = actor.getFlag(MODULE_ID, 'made');
    const token = actor.prototypeToken;
    const changed = changedFields(now, before, { name: actor.name, src: actor.img, disposition: token.disposition }, unsureFields(actor, actor.img, 'disposition'));
    const repainted = isRepainted(changed, before, now, report);
    // A picture the GM chose stays, on the sheet and on the token each for itself.
    const ours = src => !src || src === before?.src || home(src).startsWith(`${base}/`);
    const update = { flags: { [MODULE_ID]: { source, made: now } } };
    const prototypeToken = {};
    if (changed.includes('name')) {
        if (!before || actor.name === before.name) update.name = now.name;
        if (!before || token.name === before.name) prototypeToken.name = now.name;
    }
    if (changed.includes('src')) {
        if (ours(actor.img)) update.img = now.src;
        if (ours(token.texture.src)) prototypeToken.texture = { src: now.src };
    }
    if (changed.includes('disposition')) prototypeToken.disposition = now.disposition;
    if (Object.keys(prototypeToken).length) update.prototypeToken = prototypeToken;
    const anything = Object.keys(update).length > 1;   // counted first: Foundry adds to what it is given
    await actor.update(update);
    return repainted || anything;
}

/** A page's markdown. Up to 0.2.0 it was put where Foundry wants HTML. */
function textOf(page) {
    return page.text.markdown || page.text.content;
}

/** Whether nobody has edited a page since the module wrote it. */
export function untouched(page) {
    const mark = page.flags?.[MODULE_ID]?.hash;
    if (mark) return textHash(textOf(page)) === mark;
    // Written by 0.3.0 or older, without a mark: Foundry's own dates tell.
    return asMade(page);
}

/** Gives a page the kit's new text, unless the GM has edited it. Then theirs stays, and is reported. */
async function updatePage(page, markdown, report, name, flags = {}) {
    const mark = page.getFlag(MODULE_ID, 'hash');
    const hash = textHash(markdown);
    const same = mark ? mark === hash : textHash(textOf(page)) === hash;
    if (same) {
        const text = page.text.markdown ? {} : { text: { markdown, content: markdownToHTML(markdown) } };
        if (!mark || Object.keys(flags).length) await page.update({ ...text, flags: { [MODULE_ID]: { hash, ...flags } } });
        return false;
    }
    if (!untouched(page)) {
        // Said once for each new text from Meows, not at every update.
        if (page.getFlag(MODULE_ID, 'declined') !== hash) report.kept.push(name);
        await page.update({ flags: { [MODULE_ID]: { declined: hash, ...flags } } });
        return false;
    }
    await page.update({ text: { markdown, content: markdownToHTML(markdown) }, flags: { [MODULE_ID]: { hash, ...flags } } });
    return true;
}

/**
 * Brings a run sheet up to date, page by page. Returns the fights with only the tokens that are
 * new since the last import, so the ones already on the map are not placed again.
 */
async function updateSheet(entry, fights, pages, { made, report, renamed }) {
    const countsOf = page => (page.getFlag(MODULE_ID, 'groups') ?? countsFromText(textOf(page)))
        .map(([name, count]) => [renamed.get(name) ?? name, count]);
    const old = matchItems(
        // A renamed fight is still the same one when it has the same monsters.
        fights.map((fight, i) => [`fight:${pages[i].name}`, countsKey(groupCounts(fight.groups))]),
        entry.pages.contents.filter(p => p.type === 'text')
            .map(doc => ({ doc, keys: [`fight:${doc.getFlag(MODULE_ID, 'fight') ?? doc.name}`, countsKey(countsOf(doc))] }))
    );
    const toPlace = [];
    for (const [i, fight] of fights.entries()) {
        const page = old.get(i);
        const { fight: name, groups } = pages[i].flags[MODULE_ID];
        if (!page) {
            await entry.createEmbeddedDocuments('JournalEntryPage', [{ ...pages[i], sort: (i + 1) * SORT_STEP }]);
            made.updated++;
            toPlace.push(fight);
            continue;
        }
        const before = countsOf(page);
        const formerName = page.getFlag(MODULE_ID, 'fight') ?? page.name;
        // The text first: renaming the page would make it look edited.
        const rename = name !== formerName && page.name === formerName;
        const changed = await updatePage(page, pages[i].text.markdown, report, name, { fight: name, groups });
        if (rename) await page.update({ name });
        if (changed || name !== formerName) made.updated++;
        toPlace.push({ ...fight, groups: addedGroups(fight.groups, before) });
    }
    const used = new Set(old.values());
    report.leftover.push(...entry.pages.contents
        .filter(p => p.getFlag(MODULE_ID, 'groups') && !used.has(p) && !fights.some((_, i) => pages[i].name === p.getFlag(MODULE_ID, 'fight')))
        .map(p => p.name));
    return toPlace;
}

/** How many of each monster a fight has, as pairs, since names may hold dots Foundry would split. */
export function groupCounts(groups = []) {
    const counts = new Map();
    for (const { name, count } of groups) counts.set(name, (counts.get(name) ?? 0) + (count || 1));
    return [...counts];
}

/** The same from a page's text, for run sheets written before the numbers were kept. */
export function countsFromText(markdown) {
    return groupCounts([...(markdown ?? '').matchAll(/^- (?:(\d+) × )?\*\*(.+)\*\*$/gm)].map(([, count, name]) => ({ name, count: Number(count ?? 1) })));
}

/** A key for a fight's monsters. None for a fight without any, or all of those would look alike. */
function countsKey(counts) {
    return counts.length ? `groups:${JSON.stringify([...counts].sort())}` : null;
}

/** The groups with only as many as were added since `before`. */
export function addedGroups(groups = [], before) {
    const left = new Map(before);
    const added = [];
    for (const group of groups) {
        const count = group.count || 1;
        const known = Math.min(count, left.get(group.name) ?? 0);
        left.set(group.name, (left.get(group.name) ?? 0) - known);
        if (count > known) added.push({ ...group, count: count - known });
    }
    return added;
}

/** A short mark for a text, to tell later whether it is still the same. */
export function textHash(text) {
    let hash = 5381;
    for (const char of (text ?? '').replace(/\r\n/g, '\n').trim()) hash = (Math.imul(hash, 33) ^ char.codePointAt(0)) >>> 0;
    return hash.toString(36);
}

/** A file's size on the server, or null when it doesn't say. */
async function fileSize(url) {
    try {
        const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        return response.ok ? Number(response.headers.get('Content-Length')) || null : null;
    } catch {
        return null;
    }
}

/** The kit's pictures that are not in its folder. Foundry makes the scene or actor anyway, blank. */
async function missingPictures(kit, fileUrl) {
    const files = [...(kit.scenes ?? []), ...(kit.tokens ?? []), ...(kit.handouts ?? [])].map(({ file }) => file);
    const there = await Promise.all(files.map(async file => {
        try {
            return (await fetch(fileUrl(file), { method: 'HEAD', cache: 'no-store' })).status !== 404;
        } catch {
            return true;   // a server that refuses the question says nothing about the file
        }
    }));
    return files.filter((_, i) => !there[i]);
}

/** The canvas position of the first grid square that lies wholly on the scene's picture. */
function firstSquare(scene) {
    const { sceneX, sceneY, size } = scene.getDimensions();
    return { x: Math.ceil(sceneX / size) * size, y: Math.ceil(sceneY / size) * size };
}

/**
 * A path as Foundry stores it: every part URL-encoded once, whether or not it came in that way.
 * Without it a `#` in a file name cuts the address short and the picture stays blank.
 */
export function encodePath(path) {
    // Hosts that keep files elsewhere hand out whole addresses.
    const host = path.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i)?.[0] ?? '';
    return host + path.slice(host.length).split('/').map(part => encodeURIComponent(decodePath(part))).join('/');
}

function decodePath(path) {
    try {
        return decodeURIComponent(path);
    } catch {
        return path;   // a lone % in a plain file name
    }
}

/** Whether anything in the world already points into this kit's folder. */
function alreadyImported(base) {
    const prefix = `${home(base)}/`;
    const inKit = src => typeof src === 'string' && home(src).startsWith(prefix);
    return game.folders.some(f => home(f.getFlag(MODULE_ID, 'kit')) === home(base))
        || game.scenes.some(s => sceneImages(s).some(({ src }) => inKit(src)))
        || game.actors.some(a => inKit(a.img))
        || game.journal.some(j => j.pages.some(p => inKit(p.src)));
}

/** Whether scenes keep their picture on a level, which they do from Foundry 14 on. */
function scenesHaveLevels() {
    return !!foundry.documents.BaseLevel;
}

/**
 * A scene's picture as this Foundry wants it. Foundry 14 moved it from the scene to the scene's
 * first level, and drops the old `background` without a word: the scene comes out empty.
 */
export function backgroundData(src, offsetX, offsetY, levels = scenesHaveLevels()) {
    if (!levels) return { background: { src, offsetX, offsetY } };
    const id = foundry.documents.BaseScene.metadata.defaultLevelId;
    const name = game.i18n.localize(foundry.documents.BaseLevel.metadata.label);
    return { levels: [{ _id: id, name, background: { src } }], initialLevel: id, shiftX: offsetX, shiftY: offsetY };
}

/** Every picture a scene shows, with the level it is on (null before Foundry 14). */
export function sceneImages(scene) {
    if (scene.levels) return [...scene.levels].map(level => ({ level: level.id, src: level.background?.src }));
    return [{ level: null, src: scene.background?.src }];
}

/** A text page holding markdown: the source in `markdown`, the HTML Foundry shows in `content`. */
function markdownPage(name, markdown) {
    return {
        name,
        type: 'text',
        text: { format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.MARKDOWN, markdown, content: markdownToHTML(markdown) },
        flags: { [MODULE_ID]: { hash: textHash(markdown) } }
    };
}

function markdownToHTML(markdown) {
    const converter = globalThis.showdown
        ? new globalThis.showdown.Converter({ ...CONST.SHOWDOWN_OPTIONS })
        : foundry.applications.sheets.journal.JournalEntryPageTextSheet?._converter;
    return converter ? converter.makeHtml(markdown) : `<pre>${foundry.utils.escapeHTML(markdown)}</pre>`;
}

/**
 * The scene's size and grid for one map. Foundry wants a whole-pixel grid of at least 50, and
 * the grid Meows measures is rarely either, so the scene is scaled until it is. The background
 * stretches to the scene, so the map scales with it and its lines stay under the grid.
 */
export function fitGrid(map, minimum = MIN_GRID_SIZE) {
    if (map.gridless) {
        return { gridless: true, gridSize: 100, width: map.width, height: map.height, offsetX: 0, offsetY: 0, scale: 1 };
    }
    const measured = measuredGrid(map);
    const gridSize = Math.max(minimum, Math.round(measured));
    const scale = gridSize / measured;
    return {
        gridless: false,
        gridSize,
        width: Math.round(map.width * scale),
        height: Math.round(map.height * scale),
        // Foundry subtracts these, so they are positive to move the picture left and up. Whole
        // squares are left out: the lines land in the same place without them.
        offsetX: wrap(Math.round((map.gridOffsetX || 0) * scale), gridSize),
        offsetY: wrap(Math.round((map.gridOffsetY || 0) * scale), gridSize),
        scale
    };
}

function wrap(value, size) {
    return ((value % size) + size) % size;
}

/**
 * Pixels per square as Meows measured them. Up to Meows 6.4.0 a kit holds that rounded to a whole
 * pixel, so a map fitted to 4096 px says 102 where its squares are 102.4, and the last column ends
 * up 16 px off. The map's size in squares gives the lost part back, as long as both sides agree.
 */
export function measuredGrid(map) {
    const size = map.gridSize > 0 ? map.gridSize : 100;
    if (!Number.isInteger(size) || !(map.columns > 0) || !(map.rows > 0)) return size;
    const padding = map.padding || 0;
    const across = (map.width - padding - (map.gridOffsetX || 0)) / map.columns;
    const down = (map.height - padding - (map.gridOffsetY || 0)) / map.rows;
    const slack = 1 / map.columns + 1 / map.rows;
    const agree = Math.abs(across - down) <= slack && Math.abs(across - size) <= 0.5 && Math.abs(down - size) <= 0.5;
    if (!agree) return size;
    // The longer side has the smaller rounding error per square.
    return map.columns >= map.rows ? across : down;
}

/**
 * Where each fight's tokens go: a row per fight along the top, one square in from the edge,
 * wrapping before the scene's right edge, with big tokens taking the room they need. `origin` is
 * where the picture's first whole square is on the canvas. Squares with a token on them (`taken`)
 * are passed over.
 */
export function layoutTokens(fights, { step, sceneWidth, origin = { x: 0, y: 0 }, sizeOf = () => ({ width: 1, height: 1 }), taken = [] }) {
    const spots = [];
    const left = origin.x + step;
    const right = Math.max(origin.x + sceneWidth - step, left + step);
    let y = origin.y + step;
    for (const fight of fights) {
        let x = left;
        let rowHeight = 0;
        for (const group of fight.groups ?? []) {
            const { width, height } = sizeOf(group.token);
            for (let i = 0; i < (group.count || 1); i++) {
                const covered = () => taken.some(t => x < t.x + t.width && t.x < x + width * step && y < t.y + t.height && t.y < y + height * step);
                const full = () => x > left && x + width * step > right;
                while (full() || covered()) {
                    if (full()) {
                        x = left;
                        y += rowHeight || step;
                        rowHeight = 0;
                    } else {
                        x += step;
                    }
                }
                spots.push({ group, x, y });
                x += width * step;
                rowHeight = Math.max(rowHeight, height * step);
            }
        }
        if (rowHeight) y += rowHeight;
    }
    return spots;
}

/** Numbers tokens that are on a scene more than once, so the combat tracker can tell them apart. */
export function numberer(fights, highest = () => 0) {
    const total = new Map();
    for (const { token, count } of fights.flatMap(fight => fight.groups ?? [])) total.set(token, (total.get(token) ?? 0) + (count || 1));
    const used = new Map();
    return (token, name) => {
        if (!used.has(token)) used.set(token, highest(name));
        if (total.get(token) < 2 && !used.get(token)) return name;
        used.set(token, used.get(token) + 1);
        return `${name} (${used.get(token)})`;
    };
}

/** The last number in use for a name among the tokens already there. Those without one count too. */
export function highestNumber(name, there) {
    return Math.max(there.filter(other => other === name).length, ...there.map(other => {
        return other.startsWith(`${name} (`) ? Number(other.slice(name.length).match(/^ \((\d+)\)$/)?.[1] ?? 0) : 0;
    }));
}

/** One fight as markdown: where, who, and what the GM wrote. */
export function runSheetPage(fight, sceneName, labels) {
    const lines = [];
    if (sceneName) lines.push(`**${labels.onTheMap}** ${sceneName}`, '');
    for (const group of fight.groups ?? []) lines.push(`- ${group.count > 1 ? `${group.count} × ` : ''}**${group.name}**`);
    for (const line of fight.lines ?? []) lines.push(`- ${line}`);
    if ((fight.groups?.length || fight.lines?.length) && fight.notes) lines.push('');
    if (fight.notes) lines.push(fight.notes.trim());
    return lines.join('\n');
}

/** A system's first actor type that is not a base type, or null when the system has none. */
export function firstActorType(types) {
    const usable = types.filter(t => t !== 'base');
    // Prefer the type a monster would be, where the system names one.
    return usable.find(t => /npc|monster|creature/i.test(t)) ?? usable[0] ?? null;
}

/** The kit's word for a side, as the disposition a token carries. */
export function dispositionOf(side) {
    const D = CONST.TOKEN_DISPOSITIONS;
    switch ((side || '').toLowerCase()) {
        case 'friend': return D.FRIENDLY;
        case 'foe':
        case 'boss': return D.HOSTILE;
        case 'neutral': return D.NEUTRAL;
        default: return D.SECRET ?? D.HOSTILE;
    }
}

/** The new home of a path inside the old kits folder, or null for anything else. */
export function relocatedPath(src, newRoot) {
    if (typeof src !== 'string' || !src.startsWith(`${OLD_KITS_ROOT}/`)) return null;
    return `${newRoot}${src.slice(OLD_KITS_ROOT.length)}`;
}

/** The names of the kits these old paths belong to, as folders are named on disk. */
export function kitNames(paths) {
    const names = paths.map(src => decodePath(src.slice(OLD_KITS_ROOT.length + 1).split('/')[0]));
    return [...new Set(names)];
}

/**
 * Moves kits out of the module folder: copies every picture the world uses from there into the
 * world's kits folder, then points the scenes, tokens, actors and journal pages at the copies.
 * The originals are left alone.
 *
 * Foundry empties a module's folder before it unpacks an update, so after updating from 0.2.0 the
 * pictures are gone already. Those get their new address all the same, and the GM is told to
 * upload the kit once more: the same folder lands on that address and everything shows again.
 */
async function relocateOldKits() {
    const root = kitsRoot();
    const move = src => {
        const moved = relocatedPath(src, root);
        return moved && encodePath(moved);
    };

    const sceneUpdates = [];
    const levelUpdates = new Map();   // scene -> level updates, from Foundry 14 on
    const tokenUpdates = new Map();   // scene -> token updates
    const actorUpdates = [];
    const pageUpdates = new Map();    // journal entry -> page updates
    const files = new Set();
    const note = src => { files.add(src); return move(src); };

    for (const scene of game.scenes) {
        for (const { level, src } of sceneImages(scene)) {
            if (!move(src)) continue;
            const update = { _id: level ?? scene.id, 'background.src': note(src) };
            if (level === null) sceneUpdates.push(update);
            else levelUpdates.set(scene, [...(levelUpdates.get(scene) ?? []), update]);
        }
        const tokens = scene.tokens.filter(t => move(t.texture?.src))
            .map(t => ({ _id: t.id, 'texture.src': note(t.texture.src) }));
        if (tokens.length) tokenUpdates.set(scene, tokens);
    }
    for (const actor of game.actors) {
        const update = { _id: actor.id };
        if (move(actor.img)) update.img = note(actor.img);
        if (move(actor.prototypeToken?.texture?.src)) update['prototypeToken.texture.src'] = note(actor.prototypeToken.texture.src);
        if (Object.keys(update).length > 1) actorUpdates.push(update);
    }
    for (const entry of game.journal) {
        const pages = entry.pages.filter(p => move(p.src)).map(p => ({ _id: p.id, src: note(p.src) }));
        if (pages.length) pageUpdates.set(entry, pages);
    }

    if (!files.size) return;

    const gone = new Set();
    await Promise.all([...files].map(async src => {
        const response = await fetch(encodePath(src), { method: 'HEAD', cache: 'no-store' }).catch(() => null);
        if (response?.status === 404) gone.add(src);
    }));

    const key = gone.size ? 'MEOWSKIT.Repair' : 'MEOWSKIT.Relocate';
    const kits = kitNames([...gone]).map(name => `<strong>${foundry.utils.escapeHTML(name)}</strong>`).join(', ');
    const go = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize(`${key}Title`) },
        content: `<p>${game.i18n.format(key, { count: gone.size || files.size, from: OLD_KITS_ROOT, to: root, kits })}</p>`
    });
    if (!go) return;

    const Picker = filePicker();
    const missing = new Set();
    for (const src of files) {
        if (gone.has(src)) continue;
        try {
            const response = await fetch(encodePath(src), { cache: 'no-store' });
            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
            const target = move(src).split('/').map(decodePath).join('/');
            const directory = target.slice(0, target.lastIndexOf('/'));
            const name = target.slice(target.lastIndexOf('/') + 1);
            await ensureDirectory(directory);
            await uploadFile(Picker, 'data', directory, new File([await response.blob()], name));
        } catch (error) {
            console.error(`${MODULE_ID} | could not copy ${src}`, error);
            missing.add(src);
        }
    }

    // Repoint what got copied and what is gone; a picture that failed to copy keeps its old path.
    const copied = update => !Object.entries(update).some(([key, value]) => key !== '_id' && [...missing].some(src => move(src) === value));
    await Scene.updateDocuments(sceneUpdates.filter(copied));
    for (const [scene, updates] of levelUpdates) await scene.updateEmbeddedDocuments('Level', updates.filter(copied));
    for (const [scene, updates] of tokenUpdates) await scene.updateEmbeddedDocuments('Token', updates.filter(copied));
    await Actor.updateDocuments(actorUpdates.filter(copied));
    for (const [entry, updates] of pageUpdates) await entry.updateEmbeddedDocuments('JournalEntryPage', updates.filter(copied));

    const last = game.settings.get(MODULE_ID, 'lastFolder');
    if (last.startsWith(OLD_KITS_ROOT)) await game.settings.set(MODULE_ID, 'lastFolder', decodePath(move(last) ?? root));

    if (missing.size) ui.notifications.warn(game.i18n.format('MEOWSKIT.RelocatePartial', { count: missing.size }));
    if (gone.size) ui.notifications.warn(game.i18n.format('MEOWSKIT.Repaired', { kits: kitNames([...gone]).join(', ') }), { permanent: true });
    if (missing.size || gone.size) return;
    ui.notifications.info(game.i18n.format('MEOWSKIT.Relocated', { count: files.size, to: root }));
}

Hooks.once('ready', () => {
    game.modules.get(MODULE_ID).api = { importKit };
    console.log(`${MODULE_ID} | ready`);
    if (game.user.isGM && game.users.activeGM?.isSelf) {
        relocateOldKits().catch(error => console.error(`${MODULE_ID} | moving old kits`, error));
    }
});
