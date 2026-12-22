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
 * GM, 'skip' does nothing, 'again' makes a second set anyway.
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
        const again = await foundry.applications.api.DialogV2.confirm({
            window: { title: game.i18n.localize('MEOWSKIT.AlreadyImportedTitle') },
            content: `<p>${game.i18n.format('MEOWSKIT.AlreadyImported', { title: foundry.utils.escapeHTML(title) })}</p>`
        });
        if (!again) return null;
    }

    const folders = [];
    const failed = [];          // names of what could not be made
    // Marked until the import is through, so one cut off by a reload can be told from a whole one.
    const makeFolder = async type => {
        const folder = await Folder.create({ name: title, type, sorting: 'm', color: '#6b4e2a', flags: { [MODULE_ID]: { kit: base, unfinished: true } } });
        folders.push(folder);
        return folder;
    };
    const steps = ['scenes', 'handouts', 'notes', 'tokens', 'encounters'].reduce((sum, key) => sum + (kit[key]?.length ?? 0), 0);
    const progress = progressBar(game.i18n.format('MEOWSKIT.Importing', { title }), steps);
    let made;
    try {
        made = await makeEverything(kit, { title, fileUrl, makeFolder, failed, progress });
    } finally {
        progress.end();
    }
    for (const done of folders) await done.unsetFlag(MODULE_ID, 'unfinished');

    const missing = await missingPictures(kit, fileUrl);
    if (missing.length) {
        ui.notifications.warn(game.i18n.format('MEOWSKIT.MissingPictures', { folder: shownFolder, files: missing.join(', ') }), { permanent: true });
    }

    if (failed.length) {
        ui.notifications.warn(game.i18n.format('MEOWSKIT.SomeFailed', { names: failed.join(', ') }), { permanent: true });
    }

    ui.notifications.info(game.i18n.format('MEOWSKIT.Done', { title, ...made }));
    console.log(`${MODULE_ID} | imported "${title}" from ${base}:`, made);
    // Meows up to 6.4.0 puts kits for a server in the module folder. Get them out right away.
    if (base.startsWith(`${OLD_KITS_ROOT}/`)) await relocateOldKits();
    return made;
}

/** The scenes, journal entries, actors and tokens a kit describes. Adds what fails to `failed`. */
async function makeEverything(kit, { title, fileUrl, makeFolder, failed, progress }) {
    const made = { scenes: 0, journals: 0, actors: 0, tokens: 0 };
    const scenes = new Map();   // map file -> Scene
    const actors = new Map();   // token file -> Actor

    // One folder per document type, all named after the kit, since Foundry folders are per type.
    const sceneFolder = kit.scenes?.length ? await makeFolder('Scene') : null;

    for (const [index, map] of (kit.scenes ?? []).entries()) {
        progress.step(map.name);
        const fit = fitGrid(map);
        if (fit.scale !== 1) console.log(`${MODULE_ID} | ${map.name}: scaled by ${fit.scale.toFixed(3)} so the grid is a whole ${fit.gridSize} px`);
        const data = {
            name: map.name,
            folder: sceneFolder?.id,
            width: fit.width,
            height: fit.height,
            // A picture moved back needs room beside it, or its edge is cut off. Foundry rounds
            // the padding up to whole squares, so its smallest step is one square or a few.
            padding: fit.offsetX || fit.offsetY ? 0.05 : 0,
            // In the evening's order, which the names alone don't give.
            sort: (index + 1) * SORT_STEP,
            // The grid starts at the canvas's corner; the map's own lines start a few pixels
            // in. Moving the picture back by that much puts the two on top of each other.
            ...backgroundData(fileUrl(map.file), fit.offsetX, fit.offsetY),
            grid: {
                type: fit.gridless ? CONST.GRID_TYPES.GRIDLESS : CONST.GRID_TYPES.SQUARE,
                size: fit.gridSize
            },
            // A kit has no walls or lights, and without this players see nothing but black.
            environment: { globalLight: { enabled: true } },
            navigation: false,
            navName: map.name
        };
        if (map.caption) data.flags = { [MODULE_ID]: { caption: map.caption } };
        try {
            const scene = await Scene.create(data);
            scenes.set(map.file, scene);
            made.scenes++;
        } catch (error) {
            console.error(`${MODULE_ID} | scene ${map.name}`, error);
            ui.notifications.warn(game.i18n.format('MEOWSKIT.SceneFailed', { name: map.name, error: error.message }));
        }
    }

    const journalItems = (kit.handouts?.length ?? 0) + (kit.notes?.length ?? 0) + (kit.encounters?.length ?? 0);
    const journalFolder = journalItems ? await makeFolder('JournalEntry') : null;
    let entries = 0;   // handouts, then notes, then the run sheets, in the kit's order

    for (const handout of kit.handouts ?? []) {
        progress.step(handout.name);
        try {
            await JournalEntry.create({
                name: handout.name,
                folder: journalFolder?.id, sort: ++entries * SORT_STEP,
                pages: [{
                    name: handout.name,
                    type: 'image',
                    src: fileUrl(handout.file),
                    image: { caption: handout.caption || '' }
                }]
            });
            made.journals++;
        } catch (error) {
            console.error(`${MODULE_ID} | handout ${handout.name}`, error);
            failed.push(handout.name);
        }
    }

    for (const note of kit.notes ?? []) {
        progress.step(note);
        try {
            const response = await fetch(fileUrl(note), { cache: 'no-store' });
            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
            const markdown = await response.text();
            const name = note.split('/').pop().replace(/\.md$/i, '');
            await JournalEntry.create({
                name,
                folder: journalFolder?.id, sort: ++entries * SORT_STEP,
                pages: [markdownPage(name, markdown)]
            });
            made.journals++;
        } catch (error) {
            console.error(`${MODULE_ID} | note ${note}`, error);
            ui.notifications.warn(game.i18n.format('MEOWSKIT.NoteFailed', { note, error: error.message }));
        }
    }

    if (game.settings.get(MODULE_ID, 'makeActors') && kit.tokens?.length) {
        const type = firstActorType(game.documentTypes?.Actor ?? Object.keys(CONFIG.Actor.dataModels ?? {}));
        if (type) {
            const actorFolder = await makeFolder('Actor');
            for (const token of kit.tokens) {
                progress.step(token.name);
                try {
                    const src = fileUrl(token.file);
                    const actor = await Actor.create({
                        name: token.name,
                        type,
                        folder: actorFolder.id,
                        img: src,
                        prototypeToken: {
                            name: token.name,
                            texture: { src },
                            disposition: dispositionOf(token.side)
                        }
                    });
                    actors.set(token.file, actor);
                    made.actors++;
                } catch (error) {
                    console.error(`${MODULE_ID} | token ${token.name}`, error);
                    failed.push(token.name);
                }
            }
        } else {
            ui.notifications.warn(game.i18n.localize('MEOWSKIT.NoActorType'));
        }
    }

    // The run sheet: one journal entry per scene that has fights on it, a page per fight,
    // linked from the scene so the notes button on the scene opens it; fights on no map go in
    // an entry named after the kit. The tokens are placed hidden in rows along the top, a row
    // per fight, so the GM drags them where they go and reveals them when the fight starts.
    if (kit.encounters?.length) {
        const bySceneFile = new Map();
        for (const encounter of kit.encounters) {
            const key = scenes.has(encounter.map) ? encounter.map : '';
            if (!bySceneFile.has(key)) bySceneFile.set(key, []);
            bySceneFile.get(key).push(encounter);
        }
        const tokenByFile = new Map((kit.tokens ?? []).map(t => [t.file, t]));
        const labels = {
            onTheMap: game.i18n.localize('MEOWSKIT.OnTheMap'),
            unnamed: game.i18n.localize('MEOWSKIT.UnnamedFight')
        };

        for (const [file, fights] of bySceneFile) {
            const scene = file ? scenes.get(file) : null;
            const name = scene ? game.i18n.format('MEOWSKIT.RunSheetFor', { scene: scene.name }) : game.i18n.format('MEOWSKIT.RunSheet', { title });
            progress.step(name);
            const pages = fights.map(f => markdownPage(f.name || labels.unnamed, runSheetPage(f, scene?.name, labels)));
            try {
                const entry = await JournalEntry.create({ name, folder: journalFolder?.id, sort: ++entries * SORT_STEP, pages });
                made.journals++;
                if (scene) await scene.update({ journal: entry.id });
            } catch (error) {
                console.error(`${MODULE_ID} | run sheet ${name}`, error);
                failed.push(name);
            }

            if (!scene || !game.settings.get(MODULE_ID, 'placeTokens')) continue;

            // A token's footprint in grid squares: its actor's prototype size where there is an
            // actor, one square otherwise.
            const sizeOf = tokenFile => {
                const prototype = actors.get(tokenFile)?.prototypeToken;
                return { width: prototype?.width || 1, height: prototype?.height || 1 };
            };
            const spots = layoutTokens(fights, { step: scene.grid.size, sceneWidth: scene.width, origin: firstSquare(scene), sizeOf });

            const placed = [];
            const nameOf = numberer(fights);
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
                        disposition: dispositionOf(tokenByFile.get(group.token)?.side)
                    });
                }
            }
            if (placed.length) {
                try {
                    await scene.createEmbeddedDocuments('Token', placed);
                    made.tokens += placed.length;
                } catch (error) {
                    console.error(`${MODULE_ID} | tokens on ${scene.name}`, error);
                    ui.notifications.warn(game.i18n.format('MEOWSKIT.TokensFailed', { name: scene.name, error: error.message }));
                }
            }
        }
    }

    return made;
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
    const prefix = `${base}/`;
    const inKit = src => typeof src === 'string' && encodePath(src).startsWith(prefix);
    return game.folders.some(f => encodePath(f.getFlag(MODULE_ID, 'kit') ?? '') === base)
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
        text: { format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.MARKDOWN, markdown, content: markdownToHTML(markdown) }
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
 * where the picture's first whole square is on the canvas.
 */
export function layoutTokens(fights, { step, sceneWidth, origin = { x: 0, y: 0 }, sizeOf = () => ({ width: 1, height: 1 }) }) {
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
                if (x > left && x + width * step > right) {
                    x = left;
                    y += rowHeight;
                    rowHeight = 0;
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
export function numberer(fights) {
    const total = new Map();
    for (const { token, count } of fights.flatMap(fight => fight.groups ?? [])) total.set(token, (total.get(token) ?? 0) + (count || 1));
    const used = new Map();
    return (token, name) => {
        if (total.get(token) < 2) return name;
        used.set(token, (used.get(token) ?? 0) + 1);
        return `${name} (${used.get(token)})`;
    };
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
