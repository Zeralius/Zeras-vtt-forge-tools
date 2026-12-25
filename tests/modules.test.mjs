import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadModule } from './foundry-stub.mjs';
import { BUNDLE_ID, NOT_IN_BUNDLE, listModuleIds, moduleDir, readManifest } from '../scripts/lib/modules.mjs';

const meows = await loadModule('meows-kit');
const flipside = await loadModule('flipside');
const hp = await loadModule('hp-in-bar');
const ledger = await loadModule('dice-ledger');
const glance = await loadModule('conditions-at-a-glance');
const purse = await loadModule('purse');
const byType = await loadModule('damage-by-type');
const seeAs = await loadModule('see-as-player');
const wheel = await loadModule('macro-folder-wheel');
const situational = await loadModule('situational-buttons');
const hover = await loadModule('hover-notes');
const picker = await loadModule('target-picker');
const hits = await loadModule('hit-buttons');
const evening = await loadModule('evening-log');
const sides = await loadModule('friend-or-foe');

test('meows-kit: a whole grid of 50 or more keeps the scene as it is', () => {
    const fit = meows.fitGrid({ width: 2000, height: 1500, gridSize: 100, gridOffsetX: 7, gridOffsetY: 3 });
    assert.deepEqual(fit, { gridless: false, gridSize: 100, width: 2000, height: 1500, offsetX: 7, offsetY: 3, scale: 1 });
});

test('meows-kit: a small grid scales the scene up instead of only bumping the grid', () => {
    const fit = meows.fitGrid({ width: 1000, height: 800, gridSize: 25, gridOffsetX: 4, gridOffsetY: 2 });
    assert.equal(fit.gridSize, 50);
    assert.equal(fit.width, 2000);
    assert.equal(fit.height, 1600);
    assert.equal(fit.offsetX, 8);
    assert.equal(fit.offsetY, 4);
});

test('meows-kit: a fractional grid scales to the nearest whole pixel', () => {
    const fit = meows.fitGrid({ width: 1407, height: 704, gridSize: 70.35 });
    assert.equal(fit.gridSize, 70);
    // 20 squares across stays 20 squares across.
    assert.equal(fit.width, Math.round(1407 * 70 / 70.35));
    assert.equal(Math.round(fit.width / fit.gridSize), 20);
});

test('meows-kit: gridless maps keep their size', () => {
    const fit = meows.fitGrid({ width: 1200, height: 900, gridless: true, gridSize: 30 });
    assert.equal(fit.gridless, true);
    assert.equal(fit.width, 1200);
    assert.equal(fit.scale, 1);
});

test('meows-kit: placed tokens wrap before the right edge and never leave the scene', () => {
    const fights = [{ groups: [{ token: 'goblin.png', count: 30 }] }];
    const step = 100;
    const sceneWidth = 1000;
    const spots = meows.layoutTokens(fights, { step, sceneWidth });
    assert.equal(spots.length, 30);
    for (const { x } of spots) assert.ok(x + step <= sceneWidth - step, `x=${x} runs off a ${sceneWidth} px scene`);
    assert.ok(new Set(spots.map(s => s.y)).size > 1, 'should have wrapped onto more rows');
});

test('meows-kit: each fight starts a row of its own, and big tokens take their room', () => {
    const fights = [
        { groups: [{ token: 'ogre.png', count: 1 }, { token: 'goblin.png', count: 1 }] },
        { groups: [{ token: 'goblin.png', count: 1 }] }
    ];
    const sizeOf = file => (file === 'ogre.png' ? { width: 2, height: 2 } : { width: 1, height: 1 });
    const spots = meows.layoutTokens(fights, { step: 100, sceneWidth: 2000, sizeOf });
    assert.deepEqual(spots.map(({ x, y }) => [x, y]), [[100, 100], [300, 100], [100, 300]]);
});

test('meows-kit: run sheet page lists who is in the fight and the notes', () => {
    const page = meows.runSheetPage(
        { groups: [{ name: 'Goblin', count: 3 }, { name: 'Boss', count: 1 }], lines: ['Ambush'], notes: ' Run away at half HP. ' },
        'Cellar',
        { onTheMap: 'On the map:' }
    );
    assert.equal(page, '**On the map:** Cellar\n\n- 3 × **Goblin**\n- **Boss**\n- Ambush\n\nRun away at half HP.');
});

test('meows-kit: actor type prefers a monster type, skips base', () => {
    assert.equal(meows.firstActorType(['base', 'character', 'npc', 'vehicle']), 'npc');
    assert.equal(meows.firstActorType(['base', 'hero']), 'hero');
    assert.equal(meows.firstActorType(['base']), null);
});

test('meows-kit: sides become dispositions', () => {
    assert.equal(meows.dispositionOf('friend'), 1);
    assert.equal(meows.dispositionOf('Boss'), -1);
    assert.equal(meows.dispositionOf('neutral'), 0);
    assert.equal(meows.dispositionOf(undefined), -2);
});

test('meows-kit: only paths in the old kits folder move, and keep their place under the new root', () => {
    const root = 'worlds/campaign/meows-kits';
    assert.equal(meows.relocatedPath('modules/meows-kit/kits/cellar/map 1.webp', root), `${root}/cellar/map 1.webp`);
    assert.equal(meows.relocatedPath('modules/meows-kit/kitsch/x.png', root), null);
    assert.equal(meows.relocatedPath('worlds/campaign/x.png', root), null);
    assert.equal(meows.relocatedPath(undefined, root), null);
});

test('meows-kit: a frame wider than a square shifts by less than one', () => {
    const fit = meows.fitGrid({ width: 2300, height: 1700, gridSize: 100, gridOffsetX: 150, gridOffsetY: 100 });
    assert.deepEqual([fit.offsetX, fit.offsetY], [50, 0]);
});

test('meows-kit: a grid Meows rounded gets its fraction back from the size in squares', () => {
    const map = { width: 4096, height: 2560, gridSize: 102, columns: 40, rows: 25 };
    assert.equal(meows.measuredGrid(map), 102.4);
    const fit = meows.fitGrid(map);
    assert.deepEqual([fit.width, fit.height, fit.gridSize], [4080, 2550, 102]);
    // Exact already, with the frame's padding taken off.
    assert.equal(meows.measuredGrid({ width: 1064, height: 764, padding: 32, gridOffsetX: 32, gridOffsetY: 32, gridSize: 100, columns: 10, rows: 7 }), 100);
    // A map that ends mid-square says nothing about its grid.
    assert.equal(meows.measuredGrid({ width: 2130, height: 1400, gridSize: 70, columns: 30, rows: 20 }), 70);
    assert.equal(meows.measuredGrid({ width: 900, height: 900, gridSize: 70.35, columns: 13, rows: 13 }), 70.35);
});

test('meows-kit: paths are encoded once, however they come in', () => {
    assert.equal(meows.encodePath('worlds/a b/7 Raum #2 50%.png'), 'worlds/a%20b/7%20Raum%20%232%2050%25.png');
    assert.equal(meows.encodePath('worlds/a%20b/K%C3%A4fer.png'), 'worlds/a%20b/K%C3%A4fer.png');
});

test('meows-kit: a dropped upload is tried again, and one that never arrives throws', async () => {
    let calls = 0;
    const flaky = { upload: async () => (++calls < 3 ? {} : { path: 'worlds/w/a.png' }) };
    assert.equal(await meows.uploadFile(flaky, 'data', 'worlds/w', { name: 'a.png' }, 0), 'worlds/w/a.png');
    await assert.rejects(meows.uploadFile({ upload: async () => ({}) }, 'data', 'd', { name: 'a.png' }, 0), /a\.png/);
});

test('meows-kit: tokens on a scene more than once are numbered across its fights', () => {
    const nameOf = meows.numberer([{ groups: [{ token: 'g', count: 2 }, { token: 'b' }] }, { groups: [{ token: 'g' }] }, {}]);
    assert.deepEqual([nameOf('g', 'Goblin'), nameOf('b', 'Boss'), nameOf('g', 'Goblin'), nameOf('g', 'Goblin')], ['Goblin (1)', 'Boss', 'Goblin (2)', 'Goblin (3)']);
});

test('meows-kit: an update finds things by file, then name, then size, and takes none twice', () => {
    const candidates = [
        { doc: 'copy', keys: ['f:a', 'name:A (Copy)'] },
        { doc: 'a', keys: ['f:a', 'name:A'] },
        { doc: 'b', keys: ['f:b.png', 'name:B', 'bytes:5'] },
        { doc: 'c', keys: ['f:c', 'name:C', 'bytes:9'] }
    ];
    const found = meows.matchItems([['f:b.webp', 'name:B'], ['f:a', 'name:A'], ['f:new', 'name:New', 'bytes:9'], ['f:x', 'name:A', undefined]], candidates);
    assert.deepEqual([...found].sort(), [[0, 'b'], [1, 'a'], [2, 'c']]);
    assert.equal(meows.matchItems([['f:a']]).size, 0);
});

test('meows-kit: an update changes what Meows changed and leaves what the GM changed', () => {
    const before = { name: 'Inn', fit: '1', src: 'a' };
    assert.deepEqual(meows.changedFields({ name: 'Inn', fit: '2', src: 'a' }, before, { name: 'My inn', fit: '1', src: 'b' }), ['fit']);
    assert.deepEqual(meows.changedFields({ name: 'Inn', fit: '2' }, undefined, { name: 'My inn', fit: '1' }, ['name']), ['fit']);
    assert.deepEqual(meows.changedFields({ fit: '2' }, before, { fit: '2' }), []);
});

test('meows-kit: only the monsters that were added are placed', () => {
    const groups = [{ name: 'Goblin', token: 'g', count: 5 }, { name: 'Boss', token: 'b' }, { name: 'Goblin', token: 'g', count: 1 }];
    assert.deepEqual(meows.addedGroups(groups, [['Goblin', 3], ['Boss', 1]]), [{ name: 'Goblin', token: 'g', count: 2 }, { name: 'Goblin', token: 'g', count: 1 }]);
    assert.deepEqual(meows.addedGroups(groups, meows.groupCounts(groups)), []);
    const text = meows.runSheetPage({ groups, lines: ['A trap'], notes: '- **not** one' }, 'Inn', { onTheMap: 'On the map:' });
    assert.deepEqual(meows.countsFromText(text), [['Goblin', 6], ['Boss', 1]]);
});

test('meows-kit: added tokens pass over squares that are taken, and count on', () => {
    const fights = [{ groups: [{ token: 'g', name: 'Goblin', count: 3 }] }];
    const spots = meows.layoutTokens(fights, { step: 100, sceneWidth: 500, taken: [{ x: 100, y: 100, width: 200, height: 200 }] });
    assert.deepEqual(spots.map(({ x, y }) => [x, y]), [[300, 100], [300, 200], [100, 300]]);
    assert.equal(meows.highestNumber('Goblin', ['Goblin (2)', 'Goblin (7)', 'Goblin King (9)']), 7);
    assert.equal(meows.highestNumber('Goblin', ['Goblin', 'Goblin', 'Boss']), 2);
    assert.equal(meows.highestNumber('Goblin', []), 0);
    assert.equal(meows.numberer([{ groups: [{ token: 'g' }] }], () => 7)('g', 'Goblin'), 'Goblin (8)');
});

test('meows-kit: a page the GM edited is told from one nobody touched', () => {
    const page = (markdown, hash, _stats) => ({ text: { markdown }, flags: { 'meows-kit': { hash } }, _stats });
    assert.equal(meows.untouched(page('a\r\nb\n', meows.textHash('a\nb'))), true);
    assert.equal(meows.untouched(page('a c', meows.textHash('a b'))), false);
    assert.equal(meows.untouched(page('a', undefined, { createdTime: 1, modifiedTime: 2 })), true);
    assert.equal(meows.untouched(page('a', undefined, { createdTime: 1, modifiedTime: 5000 })), false);
});

test('meows-kit: old paths name the kits they came from', () => {
    const old = 'modules/meows-kit/kits/';
    assert.deepEqual(meows.kitNames([`${old}Der%20Keller/maps/a.png`, `${old}Der Keller/b.png`, `${old}Zwei/c.png`]), ['Der Keller', 'Zwei']);
});

test('meows-kit: a whole address keeps its host', () => {
    assert.equal(meows.encodePath('https://assets.example.com/a b/#1.png'), 'https://assets.example.com/a%20b/%231.png');
});

test('meows-kit: only a folder with a kit.json is uploaded, and only the kit in it', () => {
    const files = ['K/kit.json', 'K/maps/a.png', 'K/notes/b.md', 'K/secret.txt', 'K/originals/a.png'].map(webkitRelativePath => ({ webkitRelativePath }));
    assert.deepEqual(meows.kitFiles(files).map(({ path }) => path), ['kit.json', 'maps/a.png', 'notes/b.md']);
    assert.equal(meows.kitFiles([{ webkitRelativePath: 'Pictures/a.png' }]), null);
    assert.equal(meows.kitFiles([{ webkitRelativePath: 'Exports/K/kit.json' }]), null);
});

test('meows-kit: the picture goes on a level from Foundry 14 on', () => {
    assert.deepEqual(meows.backgroundData('m.png', 13, 7, false), { background: { src: 'm.png', offsetX: 13, offsetY: 7 } });
    assert.deepEqual(meows.sceneImages({ background: { src: 'm.png' } }), [{ level: null, src: 'm.png' }]);
    assert.deepEqual(meows.sceneImages({ levels: [{ id: 'l', background: { src: 'm.png' } }] }), [{ level: 'l', src: 'm.png' }]);
});

test('meows-kit: tokens start inside the picture, not in the margin', () => {
    const spots = meows.layoutTokens([{ groups: [{ token: 'a', count: 1 }] }], { step: 100, sceneWidth: 1000, origin: { x: 100, y: 200 } });
    assert.deepEqual(spots.map(({ x, y }) => [x, y]), [[200, 300]]);
});

test('flipside: faces parse one per line, ignoring blanks', () => {
    assert.deepEqual(flipside.parseFaces(' a.png \n\n b.png\r\n'), ['a.png', 'b.png']);
    assert.deepEqual(flipside.parseFaces(undefined), []);
    assert.deepEqual(flipside.parseFaces(['a.png']), []);
});

test('flipside: picking the next face', () => {
    const faces = ['a', 'b', 'c'];
    assert.equal(flipside.pickFace(faces, 'a', 1, true), 'b');
    assert.equal(flipside.pickFace(faces, 'c', 1, true), 'a');
    assert.equal(flipside.pickFace(faces, 'a', -1, true), 'c');
    assert.equal(flipside.pickFace(faces, 'c', 1, false), null);
    assert.equal(flipside.pickFace(faces, 'a', -1, false), null);
    assert.equal(flipside.pickFace(faces, 'elsewhere', 1, true), 'a');
    assert.equal(flipside.pickFace(['a'], 'a', 1, true), null);
});

test('hp-in-bar: only the dnd5e HP bar gets numbers', () => {
    assert.equal(hp.isHPBar({ type: 'bar', attribute: 'attributes.hp', value: 4, max: 10 }), true);
    assert.equal(hp.isHPBar({ type: 'bar', attribute: 'resources.hpotions', value: 1, max: 3 }), false);
    assert.equal(hp.isHPBar({ type: 'bar', attribute: 'attributes.hp', value: 0, max: 0 }), false);
    assert.equal(hp.isHPBar({ type: 'value', attribute: 'attributes.hp', value: 4 }), false);
    assert.equal(hp.isHPBar(null), false);
});

test('hp-in-bar: who sees the numbers', () => {
    const player = { isGM: false, isOwner: false };
    const owner = { isGM: false, isOwner: true };
    const gm = { isGM: true, isOwner: true };
    assert.deepEqual(['owner', 'everyone', 'gm'].map(v => hp.numbersVisible(v, player)), [false, true, false]);
    assert.deepEqual(['owner', 'everyone', 'gm'].map(v => hp.numbersVisible(v, owner)), [true, true, false]);
    assert.deepEqual(['owner', 'everyone', 'gm'].map(v => hp.numbersVisible(v, gm)), [true, true, true]);
});

test('hp-in-bar: AC visibility can be turned off', () => {
    assert.equal(hp.numbersVisible('off', { isGM: true, isOwner: true }), false);
});

test('hp-in-bar: AC edits become an adjustment, never an overwrite', () => {
    const plain = { value: 15, adjustment: 0, override: null };
    assert.deepEqual(hp.planAcEdit('+2', plain), { action: 'adjust', adjustment: 2 });
    assert.deepEqual(hp.planAcEdit(' - 3 ', plain), { action: 'adjust', adjustment: -3 });
    assert.deepEqual(hp.planAcEdit('17', plain), { action: 'adjust', adjustment: 2 });
    assert.deepEqual(hp.planAcEdit('15', plain), { action: 'none' });
    assert.deepEqual(hp.planAcEdit('', plain), { action: 'none' });
    assert.deepEqual(hp.planAcEdit('abc', plain), { action: 'none' });

    // Shield is on: 15 calculated + 5 shows as 20.
    const shielded = { value: 20, adjustment: 5, override: null };
    assert.deepEqual(hp.planAcEdit('+2', shielded), { action: 'adjust', adjustment: 7 });
    assert.deepEqual(hp.planAcEdit('-5', shielded), { action: 'clear' });
    assert.deepEqual(hp.planAcEdit('15', shielded), { action: 'clear' });
    assert.deepEqual(hp.planAcEdit('18', shielded), { action: 'adjust', adjustment: 3 });
    for (const reset of ['0', '', '=']) assert.deepEqual(hp.planAcEdit(reset, shielded), { action: 'clear' });
});

test('hp-in-bar: with a manual override, AC edits change the override', () => {
    const fixed = { value: 14, adjustment: 0, override: 14 };
    assert.deepEqual(hp.planAcEdit('+2', fixed), { action: 'override', override: 16 });
    assert.deepEqual(hp.planAcEdit('18', fixed), { action: 'override', override: 18 });
    assert.deepEqual(hp.planAcEdit('-20', fixed), { action: 'override', override: 0 });
    assert.deepEqual(hp.planAcEdit('14', fixed), { action: 'none' });
});

test('hp-in-bar: the adjustment effect has the shape each core generation expects', () => {
    const v14 = hp.adjustmentEffectData(3, { generation: 14, name: 'AC adjustment', addMode: 2 });
    assert.deepEqual(v14.system.changes, [{ key: 'system.attributes.ac.bonus', type: 'add', value: 3 }]);
    assert.equal(v14.changes, undefined);
    assert.equal(v14.flags['hp-in-bar'].acAdjustment, true);

    const v13 = hp.adjustmentEffectData(-2, { generation: 13, name: 'AC adjustment', addMode: 2 });
    assert.deepEqual(v13.changes, [{ key: 'system.attributes.ac.bonus', mode: 2, value: '-2' }]);
    assert.equal(v13.system, undefined);
});

test('hp-in-bar: the adjustment is read from the effect, so sheet edits count', () => {
    const change = value => [{ key: 'system.attributes.ac.bonus', value }];
    assert.equal(hp.adjustmentOf({ system: { changes: change(4) } }), 4);
    assert.equal(hp.adjustmentOf({ changes: change('-1') }), -1);
    assert.equal(hp.adjustmentOf({ disabled: true, system: { changes: change(4) } }), 0);
    assert.equal(hp.adjustmentOf({ system: { changes: change('1d4') } }), 0);
});

test('hp-in-bar: temp HP shows as its own piece of the text', () => {
    assert.deepEqual(hp.hpLabel({ value: 243, max: 243, temp: 12 }, 'separate'), { value: '243 ', temp: '+12', max: ' / 243' });
    assert.deepEqual(hp.hpLabel({ value: 40, max: 50, temp: 0 }), { value: '40', temp: null, max: ' / 50' });
    assert.deepEqual(hp.hpLabel({ value: 40, max: 50, temp: null }), { value: '40', temp: null, max: ' / 50' });
    assert.deepEqual(hp.hpLabel({ value: 243, max: 243, temp: 100 }, 'combined'), { value: '343', temp: null, max: ' / 243' });
    // Added in is the default.
    assert.deepEqual(hp.hpLabel({ value: 243, max: 243, temp: 100 }), { value: '343', temp: null, max: ' / 243' });
    assert.deepEqual(hp.hpLabel({ value: 243, max: 243, temp: 100 }, 'hidden'), { value: '243', temp: null, max: ' / 243' });
    assert.deepEqual(hp.hpLabel({ value: 40, max: 50, temp: 0 }, 'combined'), { value: '40', temp: null, max: ' / 50' });
});

test('hp-in-bar: temp HP is counted once, though dnd5e already adds it to the bar', () => {
    // dnd5e's getBarAttribute gives value 20 + 3 temp = 23 for an actor on 20 HP with 3 temp.
    const parts = hp.barHP({ value: 23, max: 20 }, { value: 20, temp: 3 });
    assert.deepEqual(parts, { value: 20, max: 20, temp: 3 });
    assert.deepEqual(hp.hpLabel(parts), { value: '23', temp: null, max: ' / 20' });
    assert.deepEqual(hp.hpLabel(parts, 'separate'), { value: '20 ', temp: '+3', max: ' / 20' });
    assert.deepEqual(hp.hpLabel(parts, 'hidden'), { value: '20', temp: null, max: ' / 20' });
    // Without the actor's own value, the temp HP comes off the bar's.
    assert.deepEqual(hp.barHP({ value: 23, max: 20 }, { value: null, temp: 3 }), { value: 20, max: 20, temp: 3 });
});

test('hp-in-bar: the temp HP shield is measured the way dnd5e measures its stripe', () => {
    assert.equal(hp.tempFraction({ temp: 25, max: 100, tempmax: 0 }), 0.25);
    assert.equal(hp.tempFraction({ temp: 25, max: 80, tempmax: 20 }), 0.25);
    assert.equal(hp.tempFraction({ temp: 25, max: 100, tempmax: -20 }), 0.25);
    assert.equal(hp.tempFraction({ temp: 500, max: 100, tempmax: 0 }), 1);
    assert.equal(hp.tempFraction({ temp: 0, max: 100 }), 0);
    assert.equal(hp.tempFraction({ temp: 5, max: 0 }), 0);
});

// Every string key a script uses has to be in every language file it ships, or players see the
// raw key.
for (const id of listModuleIds({ includeBundle: false })) {
    const manifest = readManifest(id);
    if (!manifest.languages?.length) continue;
    test(`${id}: every language file has every key the scripts use`, () => {
        const used = new Set();
        for (const script of manifest.esmodules ?? []) {
            const source = fs.readFileSync(path.join(moduleDir(id), script), 'utf8');
            for (const [, key] of source.matchAll(/['"`]([A-Z][A-Z0-9]+(?:\.[A-Za-z0-9]+)+)['"`]/g)) used.add(key);
        }
        assert.ok(used.size > 0, 'expected the scripts to use some translated strings');
        for (const language of manifest.languages) {
            const strings = JSON.parse(fs.readFileSync(path.join(moduleDir(id), language.path), 'utf8'));
            const missing = [...used].filter(key => !(key in strings));
            assert.deepEqual(missing, [], `${language.path} is missing keys`);
        }
    });
}

// A die as Foundry hands it over: a denomination, faces and results, some set aside.
const d = (faces, ...results) => ({
    denomination: 'd', faces,
    results: results.map(r => typeof r === 'number' ? { result: r, active: true } : r)
});

test('dice-ledger: only the dice count, never bonuses, coins or fate dice', () => {
    const rolls = [{ dice: [d(20, 17), d(6, 3, 5),
        { denomination: 'f', faces: 3, results: [{ result: 1, active: true }] },
        { denomination: 'c', faces: 2, results: [{ result: 1, active: true }] }] }];
    assert.deepEqual(ledger.diceOf(rolls), [
        { faces: 20, results: [{ face: 17, dropped: false }] },
        { faces: 6, results: [{ face: 3, dropped: false }, { face: 5, dropped: false }] }
    ]);
    assert.deepEqual(ledger.diceOf([]), []);
    assert.deepEqual(ledger.diceOf(undefined), []);
});

test('dice-ledger: the lower die of advantage is counted as rolled and as dropped', () => {
    const dice = ledger.diceOf([{ dice: [d(20, { result: 1, active: false, discarded: true }, 14)] }]);
    const tally = ledger.addDice({}, 'u1', dice);
    assert.deepEqual(tally.u1[20], { rolled: { 1: 1, 14: 1 }, dropped: { 1: 1 } });

    const all = ledger.summarize(20, [tally.u1[20]]);
    assert.equal(all.total, 2);
    assert.equal(all.lowest, 1);
    const kept = ledger.summarize(20, [tally.u1[20]], { includeDropped: false });
    assert.equal(kept.total, 1);
    assert.equal(kept.lowest, 0);
    assert.equal(kept.average, 14);
});

test('dice-ledger: a hundred d20s, how many came up 1', () => {
    const tally = {};
    for (let i = 0; i < 100; i++) ledger.addDice(tally, 'u1', [{ faces: 20, results: [{ face: (i % 20) + 1, dropped: false }] }]);
    const s = ledger.summarize(20, [tally.u1[20]]);
    assert.equal(s.total, 100);
    assert.equal(s.lowest, 5);
    assert.equal(s.highest, 5);
    assert.equal(s.average, 10.5);
    assert.equal(s.expected, 10.5);
});

test('dice-ledger: sessions add up into the campaign', () => {
    const one = ledger.addDice({}, 'u1', [{ faces: 20, results: [{ face: 20, dropped: false }] }]);
    const two = ledger.addDice({}, 'u1', [{ faces: 20, results: [{ face: 20, dropped: false }, { face: 1, dropped: true }] }]);
    ledger.addDice(two, 'u2', [{ faces: 8, results: [{ face: 8, dropped: false }] }]);
    const all = ledger.mergeTallies(one, two);
    assert.deepEqual(all.u1[20], { rolled: { 20: 2, 1: 1 }, dropped: { 1: 1 } });
    assert.deepEqual(all.u2[8].rolled, { 8: 1 });
    assert.deepEqual(one.u1[20].rolled, { 20: 1 }, 'merging leaves the sessions alone');
    assert.deepEqual(ledger.dieSizes(all), [20, 8]);
});

test('dice-ledger: who sees which rolls', () => {
    assert.equal(ledger.visibilityOf({ whisper: [], blind: false }), 'public');
    assert.equal(ledger.visibilityOf({ whisper: ['gm'], blind: false }), 'private');
    assert.equal(ledger.visibilityOf({ whisper: ['me'], blind: false }), 'private', 'a self roll');
    assert.equal(ledger.visibilityOf({ whisper: ['gm'], blind: true }), 'blind');
    assert.equal(ledger.visibilityOf({}), 'public');

    const session = { public: { a: 1 }, private: { me: 2, other: 3 }, blind: { me: 4 } };
    assert.deepEqual(ledger.visibleTallies(session, 'gm', true), [{ a: 1 }, { me: 2, other: 3 }, { me: 4 }]);
    assert.deepEqual(ledger.visibleTallies(session, 'me', false), [{ a: 1 }, { me: 2 }],
        'a player sees their own whispers, not those of other players or their blind rolls');
    assert.deepEqual(ledger.visibleTallies(session, 'nobody', false), [{ a: 1 }]);
});

test('dice-ledger: a missing or broken ledger becomes an empty one', () => {
    assert.deepEqual(ledger.normalizeLedger(undefined), { version: 1, active: null, names: {}, sessions: [] });
    const fixed = ledger.normalizeLedger({ active: 'gone', sessions: [{ id: 'a', name: 'S1' }] });
    assert.equal(fixed.active, null, 'an active session that no longer exists is not running');
    assert.deepEqual(fixed.sessions[0].public, {});
    assert.deepEqual(fixed.sessions[0].blind, {}, 'sessions from before blind rolls were kept apart get an empty blind part');
});

test('conditions-at-a-glance: conditions read in roll terms, implied ones left out', () => {
    const effects = [
        { id: 'p', name: 'Paralyzed', statuses: ['paralyzed', 'incapacitated'] },
        { id: 'x', name: 'Exhaustion', statuses: ['exhaustion'] },
        { id: 'o', name: 'Poisoned', statuses: ['poisoned'] },
        { id: 'b', name: 'Burning', statuses: ['burning'] }
    ];
    const out = glance.summarize(effects, { exhaustion: 2 });
    assert.deepEqual(out[0].lines, [{ i18n: 'CAG.Rule.paralyzed' }], 'incapacitated is part of the paralyzed line');
    assert.deepEqual(out[1].lines, [{ i18n: 'CAG.Rule.exhaustion', data: { level: 2, penalty: 4, speed: 10, meters: { number: 3 } } }]);
    assert.deepEqual(out[2].lines, [{ i18n: 'CAG.Rule.poisoned' }]);
    assert.deepEqual(out[3].lines, [], 'nothing known about burning, but it is still listed');

    const legacy = glance.summarize([{ id: 'g', statuses: ['grappled'] }, { id: 'x', statuses: ['exhaustion'] }], { legacy: true, exhaustion: 3 });
    assert.deepEqual(legacy[0].lines, [{ i18n: 'CAG.Rule.grappledLegacy' }]);
    assert.deepEqual(legacy[1].lines[0].data.effects.list,
        ['CAG.Rule.exhaustionLegacy1', 'CAG.Rule.exhaustionLegacy2', 'CAG.Rule.exhaustionLegacy3']);
    assert.equal(glance.conditionLine('exhaustion', { exhaustion: 0 }), null, 'exhaustion 0 says nothing');
});

test('conditions-at-a-glance: spells by flag or by name, the GM\'s words first', () => {
    const out = glance.summarize([
        { id: 1, name: 'Whatever', flags: { key: 'bane' } },
        { id: 2, name: "hunter's  mark" },
        { id: 3, name: 'Bless', flags: { rule: '  Only on Tuesdays. ' } },
        { id: 4, name: 'Segnen' }
    ], { spellNames: glance.spellNameIndex({ bless: ['Segnen'] }) });
    assert.deepEqual(out[0].lines, [{ i18n: 'CAG.Spell.bane.Rule' }]);
    assert.deepEqual(out[1].lines, [{ i18n: 'CAG.Spell.huntersMark.Rule' }]);
    assert.deepEqual(out[2].lines, [{ text: 'Only on Tuesdays.' }]);
    assert.deepEqual(out[3].lines, [{ i18n: 'CAG.Spell.bless.Rule' }], 'a localised spell name is recognised');
    assert.deepEqual(glance.spellLine('guidance', true), { i18n: 'CAG.Spell.guidance.RuleLegacy' });
    assert.deepEqual(glance.spellLine('bless', true), { i18n: 'CAG.Spell.bless.Rule' }, 'no legacy text, the same rule');
});

test('conditions-at-a-glance: unknown effects are described from their changes', () => {
    const lines = glance.describeChanges([
        ...['mwak', 'rwak', 'msak', 'rsak'].map(k => ({ key: `system.bonuses.${k}.attack`, value: '1d4', mode: 2 })),
        { key: 'system.bonuses.mwak.attack', value: '+2', type: 'add' },
        { key: 'system.bonuses.rwak.attack', value: '+2', type: 'add' },
        { key: 'system.attributes.ac.bonus', value: '-2', type: 'add' },
        { key: 'system.abilities.dex.save.roll.mode', value: 1, type: 'add' },
        { key: 'system.skills.ste.roll.mode', value: -1, type: 'add' },
        { key: 'system.abilities.wis.bonuses.save', value: '1', mode: 2 },
        { key: 'system.attributes.ac.bonus', value: '5', type: 'override' },
        { key: 'system.attributes.movement.walk', value: '10', type: 'add' }
    ]);
    assert.deepEqual(lines, [
        { i18n: 'CAG.Change.bonus', data: { value: '+1d4', target: { i18n: 'CAG.Target.attacks' } } },
        { i18n: 'CAG.Change.bonus', data: { value: '+2', target: { i18n: 'CAG.Target.weaponAttacks' } } },
        { i18n: 'CAG.Change.bonus', data: { value: '−2', target: { i18n: 'CAG.Target.ac' } } },
        { i18n: 'CAG.Change.advantage', data: { target: { i18n: 'CAG.Target.abilitySave', ability: 'dex' } } },
        { i18n: 'CAG.Change.disadvantage', data: { target: { i18n: 'CAG.Target.skillNamed', skill: 'ste' } } },
        { i18n: 'CAG.Change.bonus', data: { value: '+1', target: { i18n: 'CAG.Target.abilitySave', ability: 'wis' } } }
    ], 'overrides and movement are not about rolls');
});

test('conditions-at-a-glance: repeat saves and turn order', () => {
    assert.deepEqual(glance.validSave({ ability: 'wis', dc: '15', when: 'end' }), { ability: 'wis', dc: 15, when: 'end' });
    assert.equal(glance.validSave({ ability: 'wis', dc: '' }), null, 'no DC, no save');
    assert.equal(glance.validSave({ ability: 'luck', dc: 12 }), null);
    assert.equal(glance.validSave({ ability: 'con', dc: 12, when: 'whenever' }).when, 'end');

    assert.equal(glance.movedForward({ round: 0, turn: null }, { round: 1, turn: 0 }), true, 'combat starting');
    assert.equal(glance.movedForward({ round: 1, turn: 0 }, { round: 1, turn: 1 }), true);
    assert.equal(glance.movedForward({ round: 1, turn: 3 }, { round: 2, turn: 0 }), true);
    assert.equal(glance.movedForward({ round: 2, turn: 0 }, { round: 1, turn: 3 }), false, 'going back posts nothing');
    assert.equal(glance.movedForward({ round: 1, turn: 2 }, { round: 1, turn: 2 }), false);
    assert.equal(glance.signed('-1d4'), '−1d4');
    assert.equal(glance.signed('0'), '');
});

test('conditions-at-a-glance: every rule, spell and target has its text in every language', () => {
    const id = 'conditions-at-a-glance';
    const source = fs.readFileSync(path.join(moduleDir(id), 'scripts', `${id}.js`), 'utf8');
    const keys = new Set([...source.matchAll(/['"`](CAG(?:\.[A-Za-z0-9]+)+)['"`]/g)].map(m => m[1]));
    for (const c of glance.CONDITIONS) {
        if (c === 'exhaustion') continue;
        keys.add(glance.conditionLine(c).i18n);
        keys.add(glance.conditionLine(c, { legacy: true }).i18n);
    }
    for (let i = 1; i <= 6; i++) keys.add(`CAG.Rule.exhaustionLegacy${i}`);
    for (const key of Object.keys(glance.SPELLS)) {
        keys.add(`CAG.Spell.${key}.Name`);
        keys.add(glance.spellLine(key).i18n);
        keys.add(glance.spellLine(key, true).i18n);
    }
    for (const t of ['attacks', 'weaponAttacks', 'spellAttacks', 'mwak', 'rwak', 'msak', 'rsak', 'damage', 'check', 'save', 'skill']) {
        keys.add(`CAG.Target.${t}`);
    }
    for (const lang of ['en', 'de']) {
        const strings = JSON.parse(fs.readFileSync(path.join(moduleDir(id), 'lang', `${lang}.json`), 'utf8'));
        assert.deepEqual([...keys].filter(k => !(k in strings)), [], `${lang}.json is missing keys`);
    }
});

const DND_COINS = { pp: { conversion: 0.1 }, gp: { conversion: 1 }, ep: { conversion: 2 }, sp: { conversion: 10 }, cp: { conversion: 100 } };
const coins = purse.coinValues(DND_COINS);
const words = purse.coinWords(coins);

test('purse: coins are worth what dnd5e says', () => {
    assert.deepEqual(coins, { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 });
    assert.deepEqual(purse.coinValues({ a: { conversion: 1 }, b: { conversion: 0 }, c: {} }), { a: 1 });
});

test('purse: amounts are read the way people type them', () => {
    const read = text => purse.parseCoins(text, words);
    assert.deepEqual(read('7 sp'), { sp: 7 });
    assert.deepEqual(read('1gp5sp'), { gp: 1, sp: 5 });
    assert.deepEqual(read('1 GP, 5 SP'), { gp: 1, sp: 5 });
    assert.deepEqual(read('1 gp + 1 gp'), { gp: 2 });
    assert.deepEqual(read('12'), { gp: 12 });
    assert.deepEqual(read('2,5 GM'), { gp: 2.5 });
    assert.deepEqual(read('2.5 gold'), { gp: 2.5 });
    assert.deepEqual(read('.5gp'), { gp: 0.5 });
    assert.deepEqual(read('3 Kupfer'), { cp: 3 });
    assert.deepEqual(read('1,000 gp'), { gp: 1000 });
    assert.deepEqual(read('1.000 gp'), { gp: 1000 });
    assert.deepEqual(read('1.234,50 gp'), { gp: 1234.5 });
    for (const junk of ['', 'gold', '-5 gp', '5 apples', '1 gp 5', '1/2 gp', '1.2.3 gp', '5 gp please']) {
        assert.equal(read(junk), null, `"${junk}" should not be read`);
    }
    // Words from the sheet's translation win over ours.
    assert.deepEqual(purse.parseCoins('4 dukaten', purse.coinWords(coins, { gp: ['Dukaten'] })), { gp: 4 });
});

test('purse: paying uses the named coins, then exact ones, then breaks the smallest that covers it', () => {
    assert.deepEqual(purse.pay({ gp: 1 }, { sp: 7 }, coins), { after: { gp: 0, sp: 3 }, out: { gp: 1 }, back: { sp: 3 } });
    assert.deepEqual(purse.pay({ pp: 1, gp: 20 }, { gp: 15 }, coins).after, { gp: 5 });
    assert.deepEqual(purse.pay({ gp: 1, sp: 40 }, { gp: 3 }, coins).after, { gp: 0, sp: 20 });
    assert.deepEqual(purse.pay({ pp: 1, gp: 1 }, { sp: 7 }, coins).after, { gp: 0, sp: 3 });
    assert.deepEqual(purse.pay({ gp: 5 }, { gp: 2.5 }, coins).after, { gp: 2, sp: 5 });
});

test('purse: it never overdraws and says what is missing', () => {
    assert.deepEqual(purse.pay({ gp: 1, sp: 2 }, { gp: 2 }, coins), { short: 80 });
    assert.deepEqual(purse.pay({}, { cp: 1 }, coins), { short: 1 });
    assert.equal(purse.pay({ gp: 1 }, { gp: 0 }, coins), null);
    assert.equal(purse.pay({ gp: 1 }, { cp: 0.5 }, coins), null);
});

test('purse: whatever is paid, the purse loses exactly that and nothing goes below zero', () => {
    let seed = 7;
    const random = n => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20000; i++) {
        const before = { pp: random(3), gp: random(6), ep: random(3), sp: random(15), cp: random(30) };
        const ask = { gp: random(8), sp: random(12), cp: random(12) };
        const price = purse.worth(ask, coins);
        const result = purse.pay(before, ask, coins);
        const had = purse.worth(before, coins);
        if (!price) { assert.equal(result, null); continue; }
        if (price > had) { assert.deepEqual(result, { short: price - had }); continue; }
        const after = { ...before, ...result.after };
        assert.equal(purse.worth(after, coins), had - price);
        for (const n of Object.values(after)) assert.ok(Number.isInteger(n) && n >= 0, JSON.stringify({ before, ask, after }));
        assert.ok(!result.back.ep, 'no electrum as change');
    }
});

test('purse: receiving keeps the coins as named and splits fractions', () => {
    assert.deepEqual(purse.receive({ sp: 5 }, { sp: 12 }, coins), { after: { sp: 17 }, out: {}, back: { sp: 12 } });
    assert.deepEqual(purse.receive({}, { gp: 2.55 }, coins).back, { gp: 2, sp: 5, cp: 5 });
});

// ── From the simulated playtest of 2026-12-22 ───────────────────────────────────────────────────

test('dice-ledger: a giant die is neither recorded nor drawn', () => {
    assert.deepEqual(ledger.diceOf([{ dice: [d(1000000000, 5), d(1000, 7)] }]).map(x => x.faces), [1000]);
    const old = { u1: { 200000: { rolled: { 5: 1 }, dropped: {} }, 20: { rolled: { 5: 1 }, dropped: {} } } };
    assert.deepEqual(ledger.dieSizes(old), [20], 'one recorded before the limit no longer breaks the window');
});

test('dice-ledger: the running session comes from its own setting, however often it is put in', () => {
    const stored = () => ledger.normalizeLedger({ active: 'b', names: { u1: 'Old' }, sessions: [
        { id: 'a', public: { u1: { 20: { rolled: { 1: 1 }, dropped: {} } } } }, { id: 'b' }] });
    const live = { id: 'b', public: { u1: { 20: { rolled: { 20: 3 }, dropped: {} } } }, private: {}, blind: {}, names: { u1: 'New' } };
    const once = ledger.withLive(stored(), live);
    assert.equal(once.sessions[1].public.u1[20].rolled[20], 3);
    assert.equal(once.sessions[0].public.u1[20].rolled[1], 1, 'other sessions stay as they are');
    assert.equal(once.names.u1, 'New');
    assert.deepEqual(ledger.withLive(structuredClone(once), live), once);
    assert.deepEqual(ledger.withLive(stored(), {}), stored(), 'a world from before the split');
    assert.deepEqual(ledger.withLive(stored(), { ...live, id: 'deleted' }), stored());
    once.sessions[1].public.u1[20].rolled[20] = 99;
    assert.equal(live.public.u1[20].rolled[20], 3, 'editing the ledger leaves the setting alone');
});

test('dice-ledger: kept dice are not held against a fair die', () => {
    const entry = { rolled: { 3: 1, 15: 1 }, dropped: { 3: 1 } };
    assert.equal(ledger.summarize(20, [entry]).fair, true);
    assert.equal(ledger.summarize(20, [entry], { includeDropped: false }).fair, false);
    assert.equal(ledger.summarize(20, [{ rolled: { 3: 1 }, dropped: {} }], { includeDropped: false }).fair, true);
});

test('dice-ledger: a session left running is noticed the next day', () => {
    const now = Date.parse('2026-12-22T19:00:00Z');
    assert.equal(ledger.isStale({ started: '2026-12-22T14:00:00Z' }, now), false);
    assert.equal(ledger.isStale({ started: '2026-12-08T19:00:00Z' }, now), true);
    assert.equal(ledger.isStale({}, now), false);
});

test('conditions-at-a-glance: what another entry says already is marked, not called unknown', () => {
    const [down, prone] = glance.summarize([{ id: 'u', statuses: ['unconscious'] }, { id: 'p', statuses: ['prone'] }]);
    assert.equal(down.covered, false);
    assert.equal(prone.covered, true);
    const [, twice] = glance.summarize([{ id: 1, statuses: ['restrained'] }, { id: 2, statuses: ['restrained'] }]);
    assert.equal(twice.covered, true);
    assert.equal(glance.summarize([{ id: 'b', statuses: ['burning'] }])[0].covered, false);
});

test('conditions-at-a-glance: dnd5e\'s Cursed status is not Bestow Curse', () => {
    const [cursed] = glance.summarize([{ id: 'c', name: 'Cursed', statuses: ['cursed'] }]);
    assert.deepEqual(cursed.lines, []);
});

test('conditions-at-a-glance: dnd5e 6 names its roll bonuses differently', () => {
    const pairs = [['system.rolls.attack.mwak.bonus', 'system.bonuses.mwak.attack'], ['system.rolls.damage.rsak.bonus', 'system.bonuses.rsak.damage'],
        ['system.rolls.ability.save.bonus', 'system.bonuses.abilities.save'], ['system.abilities.wis.save.roll.bonus', 'system.abilities.wis.bonuses.save'],
        ['system.skills.ste.roll.bonus', 'system.skills.ste.bonuses.check'], ['system.attributes.init.roll.bonus', 'system.attributes.init.bonus']];
    for (const [now, before] of pairs) {
        assert.equal(glance.classicKey(now), before);
        const line = key => glance.describeChanges([{ key, value: '1', type: 'add' }]);
        assert.equal(line(now).length, 1, now);
        assert.deepEqual(line(now), line(before));
    }
});

test('conditions-at-a-glance: 2024 exhaustion counts speed in metres too, and level 6 is death', () => {
    assert.equal(glance.conditionLine('exhaustion', { exhaustion: 5 }).data.speed, 25);
    assert.equal(glance.conditionLine('exhaustion', { exhaustion: 5 }).data.meters.number, 7.5);
    assert.deepEqual(glance.conditionLine('exhaustion', { exhaustion: 6 }), { i18n: 'CAG.Rule.exhaustionDead' });
    assert.equal(glance.diceText('+1d4', 'W'), '+1W4');
    assert.equal(glance.diceText('−2', 'W'), '−2');
});

test('conditions-at-a-glance: turn order survives creatures leaving the fight', () => {
    const at = (round, turn, combatantId) => ({ round, turn, combatantId });
    assert.equal(glance.movedForward(at(1, 2, 'goblin'), at(1, 2, 'wizard')), true, 'the one whose turn it was is gone');
    assert.equal(glance.movedForward(at(1, 2, 'wizard'), at(1, 2, 'wizard')), false);
    const keys = [glance.cardKey(1, 'a', 'end'), glance.cardKey(2, 'a', 'start'), glance.cardKey(3, 'b', 'start')];
    assert.deepEqual(glance.recentCards(keys, 3), ['2.a.start', '3.b.start']);
});

test('purse: half a coin is not five hundred, and odd words are not coins', () => {
    assert.equal(purse.parseNumber('0.500'), 0.5);
    assert.equal(purse.parseNumber('0,250'), 0.25);
    assert.equal(purse.parseNumber('1.500'), 1500);
    assert.equal(purse.parseCoins('1 gp 5 constructor', words), null);
    assert.equal(purse.parseCoins('5 tostring', words), null);
});

// ── Damage by Type ──────────────────────────────────────────────────────────────────────────────

const damageTypes = { slashing: {}, fire: {}, cold: {} };

test('damage-by-type: damage is added up per type, the most first', () => {
    const parts = byType.splitDamage([{ type: 'fire', value: 3 }, { type: 'slashing', value: 7 }, { type: 'fire', value: 1 }, { type: 'cold', value: 0 }], damageTypes);
    assert.deepEqual(parts, [{ type: 'slashing', value: 7 }, { type: 'fire', value: 4 }]);
});

test('damage-by-type: with an untyped or healing part it leaves the number to dnd5e', () => {
    assert.deepEqual(byType.splitDamage([{ value: 8 }], damageTypes), []);
    assert.deepEqual(byType.splitDamage([{ type: 'fire', value: 3 }, { value: 8 }], damageTypes), []);
    assert.deepEqual(byType.splitDamage([{ type: 'healing', value: -8 }], damageTypes), []);
    assert.deepEqual(byType.splitDamage([{ type: 'constructor', value: 8 }], damageTypes), []);
    assert.deepEqual(byType.splitDamage(undefined, damageTypes), []);
});

test('damage-by-type: rounded parts add up to the total dnd5e takes off', () => {
    const p = (type, value) => ({ type, value });
    // Half of 7 and half of 5 are 3.5 + 2.5 = 6, not 3 + 2.
    assert.deepEqual(byType.roundParts([p('slashing', 3.5), p('fire', 2.5)]), [p('slashing', 4), p('fire', 2)]);
    assert.deepEqual(byType.roundParts([p('fire', 3.5)]), [p('fire', 3)]);
    assert.deepEqual(byType.roundParts([p('fire', 3), p('cold', 0.5)]), [p('fire', 3)]);
    for (const values of [[1.5, 1.5, 1.5], [0.25, 0.25, 0.5], [9, 4.5, 0.5]]) {
        const sum = byType.roundParts(values.map(v => p('fire', v))).reduce((n, x) => n + x.value, 0);
        assert.equal(sum, Math.trunc(values.reduce((n, v) => n + v, 0)));
    }
});

test('damage-by-type: dark colours are lifted until they read, bright ones stay', () => {
    assert.equal(byType.readable(0xFFD700), 0xFFD700);
    for (const dark of [0x0000A0, 0x8B0000, 0x006400, 0x800080, 0x000000]) {
        assert.ok(byType.luminance(byType.readable(dark)) >= 0.2, dark.toString(16));
    }
    const blue = byType.readable(0x0000A0);
    assert.ok((blue & 255) > (blue >> 16), 'still blue');
});

test('damage-by-type: heavier blows are bigger, and a creature without hit points does not break it', () => {
    assert.ok(byType.fontSize(20, 40) > byType.fontSize(5, 40));
    assert.equal(byType.fontSize(400, 40), byType.fontSize(40, 40));
    assert.equal(byType.fontSize(5, 0), 20);
    assert.equal(byType.fontSize(5, 0, 200), 40);
});

test('damage-by-type: a hit is matched to its own numbers, and old ones are dropped', () => {
    const list = [{ total: -9, time: 0 }, { total: -5, time: 9000 }, { total: -7, time: 9000 }, { total: -5, time: 9500 }];
    assert.equal(byType.takeMatching(list, e => e.total === -7, 10000).total, -7);
    assert.deepEqual(list, [{ total: -5, time: 9500 }]);
    assert.equal(byType.takeMatching(list, e => e.total === -1, 10000), null);
    assert.equal(list.length, 1);
    assert.equal(byType.takeMatching(list, () => true, 99999), null);
});

// ── See as Player ───────────────────────────────────────────────────────────────────────────────

test('see-as-player: GMs are left out, and whoever is online comes first', () => {
    const users = [{ id: 'gm', name: 'GM', isGM: true, active: true }, { id: 'c', name: 'Cleo', active: false },
        { id: 'b', name: 'Ben', active: true }, { id: 'a', name: 'Ada', active: false }];
    assert.deepEqual(seeAs.viewableUsers(users).map(u => u.id), ['b', 'a', 'c']);
    assert.equal(seeAs.firstUser(users, 'c').id, 'c', 'the one looked at last');
    assert.equal(seeAs.firstUser(users, 'gone').id, 'b');
    assert.equal(seeAs.firstUser(users, 'gm').id, 'b', 'never a GM');
    assert.equal(seeAs.firstUser([users[0]], null), null);
});

test('see-as-player: a token lends its eyes only if the player may look through it', () => {
    const token = { hasSight: true, hidden: false, onLevel: true, observed: true, controlled: false };
    assert.equal(seeAs.lendsSight(token, false), true);
    assert.equal(seeAs.lendsSight({ ...token, hidden: true }, false), false);
    assert.equal(seeAs.lendsSight({ ...token, observed: false, controlled: true }, false), false, 'a GM selecting a monster does not lend its eyes');
    assert.equal(seeAs.lendsSight({ ...token, onLevel: false }, false), false);
    assert.equal(seeAs.lendsSight(token, true), false, 'another of their tokens is selected');
    assert.equal(seeAs.lendsSight({ ...token, controlled: true }, true), true);
});

test('see-as-player: without fog modes, as on Foundry 13, no map counts as shared', () => {
    assert.equal(seeAs.isSharedFog(undefined, undefined), false);
    assert.equal(seeAs.isSharedFog(2, { SHARED: 2 }), true);
    assert.equal(seeAs.isSharedFog(1, { SHARED: 2 }), false);
});

// ── Macro Folder Wheel ──────────────────────────────────────────────────────────────────────────

const wheelFolders = [
    { id: 'fight', name: 'Fight', folder: null, sorting: 'm', sort: 1 },
    { id: 'bosses', name: 'Bosses', folder: 'fight', sorting: 'a', sort: 5 },
    { id: 'empty', name: 'Empty', folder: null, sorting: 'a', sort: 2 },
    { id: 'nested', name: 'Only empty ones', folder: 'empty', sorting: 'a', sort: 3 }
];
const wheelMacros = [
    { id: 'z', name: 'Zap', folder: 'fight', sort: 1 }, { id: 'a', name: 'Axe', folder: 'fight', sort: 2 },
    { id: 'd', name: 'Dragon', folder: 'bosses', sort: 1 }, { id: 'loose', name: 'Loose', folder: null, sort: 1 },
    { id: 'lost', name: 'Lost', folder: 'a folder this user cannot see', sort: 1 }
];
const wheelIds = (id, folders = wheelFolders) => wheel.entriesOf(id, folders, wheelMacros).map(e => e.id);

test('macro-folder-wheel: a wheel is its folder, folders first, without empty ones', () => {
    assert.deepEqual(wheelIds(null), ['fight', 'loose', 'lost']);
    assert.deepEqual(wheelIds('fight'), ['bosses', 'z', 'a'], 'sorted by hand');
    assert.deepEqual(wheelIds('fight', wheelFolders.map(f => ({ ...f, sorting: 'a' }))), ['bosses', 'a', 'z'], 'sorted by name');
    assert.deepEqual(wheelIds('empty'), []);
});

test('macro-folder-wheel: folders that contain each other do not hang it', () => {
    const loop = [{ id: 'x', name: 'X', folder: 'y' }, { id: 'y', name: 'Y', folder: 'x' }];
    assert.deepEqual(wheel.entriesOf(null, loop, []), []);
});

test('macro-folder-wheel: every macro is on exactly one page', () => {
    const list = Array.from({ length: 30 }, (_, i) => ({ type: 'macro', id: i }));
    assert.equal(wheel.page(list.slice(0, 12), 0).length, 12);
    assert.ok(wheel.page(list.slice(0, 12), 0).every(e => e.type === 'macro'));
    const seen = [];
    let at = 0;
    for (let i = 0; i < 3; i++) {
        const shown = wheel.page(list, at);
        assert.ok(shown.length <= wheel.MOST);
        seen.push(...shown.filter(e => e.type === 'macro').map(e => e.id));
        at = shown.at(-1).page;
    }
    assert.equal(at, 0, 'round to the first again');
    assert.deepEqual(seen, list.map(e => e.id));
});

test('macro-folder-wheel: the mouse points at the slot it is over', () => {
    for (const count of [1, 2, 5, 12]) {
        const r = wheel.radius(count);
        for (let i = 0; i < count; i++) {
            const { x, y } = wheel.slotPosition(i, count, r);
            assert.equal(wheel.slotAt(x, y, count, r), i, `slot ${i} of ${count}`);
        }
    }
    assert.equal(wheel.slotAt(3, 3, 5, 92), -1, 'the middle');
    assert.equal(wheel.slotAt(400, 0, 5, 92), -1, 'far outside');
    assert.equal(wheel.slotAt(0, -90, 0, 92), -1);
});

test('macro-folder-wheel: slots never overlap, and the wheel stays in the window', () => {
    const r = wheel.radius(12);
    const [a, b] = [wheel.slotPosition(0, 12, r), wheel.slotPosition(1, 12, r)];
    // Square slots: apart sideways or up and down, whichever is more.
    assert.ok(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= 56);
    assert.deepEqual(wheel.fitCenter(0, 5000, 92, 1280, 800), { x: 136, y: 664 });
    assert.deepEqual(wheel.fitCenter(500, 400, 92, 1280, 800), { x: 500, y: 400 });
    assert.deepEqual(wheel.fitCenter(10, 10, 92, 200, 800), { x: 100, y: 136 }, 'a window too narrow');
});

// ── Situational Buttons ─────────────────────────────────────────────────────────────────────────

test('situational-buttons: the kind of roll comes from dnd5e\'s hook names', () => {
    assert.equal(situational.kindOf(['attack', 'd20Test']), 'attack');
    assert.equal(situational.kindOf(['damage']), 'damage');
    assert.equal(situational.kindOf(['skill', 'abilityCheck', 'd20Test']), 'check');
    assert.equal(situational.kindOf(['initiativeDialog', 'abilityCheck', 'd20Test']), 'check');
    assert.equal(situational.kindOf(['SavingThrow', 'd20Test', '']), 'save');
    assert.equal(situational.kindOf(['deathSave']), 'save');
    assert.equal(situational.kindOf(['hitDie']), null);
    assert.equal(situational.kindOf(undefined), null);
});

test('situational-buttons: a bonus is read term by term', () => {
    assert.deepEqual(situational.termsOf('1d4 - 2 + (3 - 1)[fire - cold]'), ['+1d4', '-2', '+(3 - 1)[fire - cold]']);
    assert.deepEqual(situational.termsOf('−1d4'), ['-1d4'], 'a real minus sign');
    assert.deepEqual(situational.termsOf('5 + -1d4 - -2'), ['+5', '-1d4', '+2']);
    assert.deepEqual(situational.termsOf('2 * -1'), ['+2 * -1']);
    assert.deepEqual(situational.termsOf('  '), []);
});

test('situational-buttons: pressing adds, pressing again takes it out and leaves the rest', () => {
    assert.equal(situational.toggle('', '+1d4'), '1d4');
    assert.equal(situational.toggle('', '-1d4'), '-1d4');
    assert.equal(situational.toggle('3', '-1d4'), '3 - 1d4');
    assert.equal(situational.toggle('3 - 1d4', '-1d4'), '3');
    assert.equal(situational.toggle('1d4 + 3', '+1D4'), '3');
    assert.equal(situational.toggle(situational.toggle('', '1d4+2'), '1d4+2'), '');
    assert.equal(situational.toggle('1d4', ''), '1d4');
    assert.equal(situational.toggle('1d4', '+1d4', false), '1d4 + 1d4', 'another button with the same bonus');
    assert.equal(situational.isOn('1d4', '-1d4'), false);
});

test('situational-buttons: one d4 lights one button, the one that was pressed', () => {
    const formulas = ['+1d4', '-1d4', '+1d4'];
    assert.deepEqual(situational.litButtons('1d4', formulas), [true, false, false]);
    assert.deepEqual(situational.litButtons('1d4', formulas, [2]), [false, false, true]);
    assert.deepEqual(situational.litButtons('1d4 + 1d4', formulas), [true, false, true]);
    assert.deepEqual(situational.litButtons('', formulas, [2, 9]), [false, false, false], 'cleared by hand');
});

test('situational-buttons: a button is counted when the effect adds the same bonus to this roll', () => {
    const bless = { name: 'Bless', formula: '+1d4' };
    const blessed = { name: 'Blessed', changes: [{ key: 'system.bonuses.abilities.save', value: '1d4' }, { key: 'system.bonuses.mwak.attack', value: '1d4' }] };
    assert.equal(situational.isCounted(bless, [blessed], 'attack'), true);
    assert.equal(situational.isCounted(bless, [blessed], 'check'), false);
    assert.equal(situational.isCounted({ name: 'Bane', formula: '-1d4' }, [blessed], 'attack'), false);
    assert.equal(situational.isCounted({ name: 'Bless', formula: '+1d6' }, [blessed], 'attack'), false, 'another bonus');
    assert.equal(situational.isCounted({ name: '', formula: '+1d4' }, [blessed], 'attack'), false);
    assert.equal(situational.isCounted({ name: 'Segnen', formula: '+1d4' }, [blessed], 'attack'), true, 'dnd5e names it in English');
    assert.equal(situational.isCounted({ name: 'Verderben', formula: '-1d4' }, [blessed], 'attack'), false);
    const guided = [{ name: 'Stealth Guidance', changes: [{ key: 'system.skills.ste.bonuses.check', value: '1d4' }] }];
    assert.equal(situational.isCounted({ name: 'Guidance', formula: '1d4' }, guided, 'check', 'ste'), true);
    assert.equal(situational.isCounted({ name: 'Guidance', formula: '1d4' }, guided, 'check', 'prc'), false);
});

test('situational-buttons: the default buttons are recognised in both languages', () => {
    for (const lang of ['en', 'de']) {
        const texts = JSON.parse(fs.readFileSync(path.join(moduleDir('situational-buttons'), 'lang', `${lang}.json`), 'utf8'));
        for (const [key, english] of Object.entries({ Bless: 'Bless', Bane: 'Bane', Guidance: 'Guidance', Bardic: 'Bardic Inspiration' })) {
            const effect = { name: english, changes: [{ key: 'attack', value: '1d4' }] };
            assert.equal(situational.isCounted({ name: texts[`SITB.${key}`], formula: '+1d4' }, [effect], 'attack'), true, `${key} in ${lang}`);
        }
    }
});

test('purse: words around the coins are fine, other words are not', () => {
    const words = purse.coinWords({ gp: { label: 'Gold', abbreviation: 'gp' }, sp: { label: 'Silver', abbreviation: 'sp' } }, {});
    assert.deepEqual(purse.parseCoins('1 gold and 5 silver', words), { gp: 1, sp: 5 });
    assert.deepEqual(purse.parseCoins('1 gold und 5 silver', words), { gp: 1, sp: 5 });
    assert.deepEqual(purse.parseCoins('3 gold pieces', words), { gp: 3 });
    assert.equal(purse.parseCoins('3 gold andy', words), null);
    assert.equal(purse.parseCoins('1 gold or 5 silver', words), null);
});

test('target-picker: the same spell twice is noticed, two spells are not', () => {
    const bless = { name: 'Bless', changes: [{ key: 'a', value: '1d4' }, { key: 'b', value: '1d4' }] };
    assert.equal(picker.isTwin(bless, { name: 'bless ', changes: [...bless.changes].reverse() }), true);
    assert.equal(picker.isTwin(bless, { ...bless, name: 'Bane' }), false);
    assert.equal(picker.isTwin(bless, { ...bless, changes: [{ key: 'a', value: '1d6' }] }), false);
    assert.equal(picker.isTwin({ name: 'Mark', changes: [] }, { name: 'Mark', changes: [] }), false, 'two rangers, two marks');
    // Both modules put effects on people, and neither needs the other, so both have this.
    for (const name of ['isTwin', 'spellKey']) assert.equal(String(hits[name]), String(picker[name]), name);
    assert.equal(picker.spellKey('shield-of-faith'), 'shieldOfFaith');
    for (const key of ['bless', 'hunters-mark', 'faerie-fire', 'bestow-curse']) assert.ok(picker.spellKey(key) in glance.SPELLS, key);
});

test('situational-buttons: stored rows without a bonus or a kind of roll are left out', () => {
    assert.deepEqual(situational.cleanPresets([{ name: ' Bless ', formula: ' +1d4 ', on: ['save', 'nonsense'] }, { name: 'x', formula: '', on: ['save'] }, { name: 'y', formula: '2', on: [] }, null]),
        [{ name: 'Bless', formula: '+1d4', on: ['save'] }]);
    assert.deepEqual(situational.cleanPresets(null), []);
});

// ── Hover Notes ─────────────────────────────────────────────────────────────────────────────────

test('hover-notes: a note goes onto a span and comes off without a trace', () => {
    const attrs = hover.withNote(undefined, 'Old king');
    assert.equal(hover.noteOf(attrs), 'Old king');
    assert.equal(attrs._preserve['data-tooltip-text'], 'Old king', 'the attribute Foundry shows by itself');
    assert.equal(hover.withoutNote(attrs), null);
    assert.equal(hover.noteOf(undefined), null);
    assert.equal(hover.noteOf({ _preserve: { 'data-tooltip-text': 'not ours' } }), null);
});

test('hover-notes: the style and class of a span survive a note', () => {
    const styled = { classes: 'fancy', _preserve: { style: 'letter-spacing: 2px' } };
    const noted = hover.withNote(styled, 'x');
    assert.equal(noted._preserve.style, 'letter-spacing: 2px');
    assert.deepEqual(hover.withoutNote(noted), styled);
    assert.deepEqual(hover.withoutNote(hover.withNote({ classes: 'fancy', _preserve: {} }, 'x')), { classes: 'fancy', _preserve: {} });
});

test('hover-notes: the word at the cursor', () => {
    const at = (text, offset) => { const w = hover.wordAt(text, offset); return w && text.slice(w.from, w.to); };
    assert.equal(at('Der König schläft.', 6), 'König');
    assert.equal(at('Der König schläft.', 4), 'König', 'right before it');
    assert.equal(at('Der König schläft.', 9), 'König', 'right after it');
    assert.equal(at("Vael'Dorn-Ruh lies", 3), "Vael'Dorn-Ruh");
    assert.equal(at('a  b', 2), null);
    assert.equal(at('a - b', 2), null, 'a dash is no word');
    assert.equal(at('', 0), null);
});

test('hover-notes: spaces around a selection are left out', () => {
    assert.deepEqual(hover.trimmed(10, 16, 'King  '), { from: 10, to: 14 });
    assert.deepEqual(hover.trimmed(10, 19, ' old King'), { from: 11, to: 19 });
    assert.equal(hover.trimmed(10, 12, '  '), null);
});

test('hover-notes: a note with bold text in it is one note', () => {
    const pieces = [{ from: 1, to: 5, note: null }, { from: 5, to: 8, note: 'A' }, { from: 8, to: 12, note: 'A' }, { from: 12, to: 15, note: 'B' }];
    assert.deepEqual(hover.noteAround(pieces, 9), { from: 5, to: 12, note: 'A' });
    assert.deepEqual(hover.noteAround(pieces, 5), { from: 5, to: 12, note: 'A' });
    assert.deepEqual(hover.noteAround(pieces, 12), { from: 12, to: 15, note: 'B' });
    assert.deepEqual(hover.noteAround(pieces, 15), { from: 12, to: 15, note: 'B' }, 'at the very end');
    assert.equal(hover.noteAround(pieces, 3), null);
});

test('the bundle lists every module except the ones left out on purpose', () => {
    const listed = readManifest(BUNDLE_ID).relationships.requires.map(({ id }) => id);
    const known = listModuleIds({ includeBundle: false });
    assert.deepEqual(NOT_IN_BUNDLE.filter(id => !known.includes(id)), []);
    assert.deepEqual([...listed, ...NOT_IN_BUNDLE].sort(), known);
});


// ── Target Picker ────────────────────────────────────────────────────────────────────────────────

test('target-picker: sides follow the dispositions, and only friend and foe have one', () => {
    assert.equal(picker.sideOf(1, -1), 'enemy');
    assert.equal(picker.sideOf(-1, -1), 'ally');
    assert.equal(picker.sideOf(1, 0), 'neutral');
    assert.equal(picker.sideOf(1, -2), 'neutral', 'a secret disposition stays secret');
});

test('target-picker: only what is aimed at someone asks for a target', () => {
    const aimed = options => picker.isAimed({ type: 'save', affects: 'creature', template: '', units: 'ft', ...options });
    assert.equal(aimed(), true);
    assert.equal(aimed({ template: 'sphere' }), false, 'areas are placed');
    assert.equal(aimed({ units: 'self' }), false);
    assert.equal(aimed({ affects: 'self' }), false);
    assert.equal(aimed({ type: 'attack' }), false, 'asks in its roll dialog');
    assert.equal(aimed({ type: 'heal', affects: '' }), true);
    assert.equal(aimed({ type: 'utility', affects: '' }), false);
    assert.equal(aimed({ type: 'summon' }), false);
});

test('target-picker: clicking replaces a single target and fills up several', () => {
    assert.deepEqual(picker.pick([], 'a', 1), ['a']);
    assert.deepEqual(picker.pick(['a'], 'b', 1), ['b']);
    assert.deepEqual(picker.pick(['a'], 'a', 1), []);
    assert.deepEqual(picker.pick(['a', 'b'], 'a', 1), ['a'], 'one of two set before');
    assert.deepEqual(picker.pick(['a'], 'b', 3), ['a', 'b']);
    assert.equal(picker.pick(['a', 'b', 'c'], 'd', 3), null);
    assert.deepEqual(picker.pick(['a', 'b', 'c'], 'b', 3), ['a', 'c']);
    assert.deepEqual(picker.pick(['a', 'b'], 'c', null), ['a', 'b', 'c']);
});

test('target-picker: old targets stay only where they make sense', () => {
    const list = [{ id: 'foe', side: 'enemy', state: 'in' }, { id: 'far', side: 'enemy', state: 'out' }, { id: 'friend', side: 'ally', state: 'in' }];
    assert.deepEqual(picker.stillFit(list, { type: 'attack', limit: 1 }), ['foe']);
    assert.deepEqual(picker.stillFit(list, { type: 'heal', limit: 1 }), ['friend']);
    assert.deepEqual(picker.stillFit(list, { type: 'utility', limit: 1 }), [], 'too many to guess');
    assert.deepEqual(picker.stillFit(list, { type: 'save', limit: null }), ['foe']);
    assert.deepEqual(picker.stillFit([{ id: 'x', side: 'enemy', state: 'in', dead: true }], { type: 'attack', limit: 1 }), []);
});

test('target-picker: in range, at long range and out of it', () => {
    const bow = { value: 150, long: 600 };
    assert.equal(picker.rangeState(150, bow), 'in');
    assert.equal(picker.rangeState(155, bow), 'long');
    assert.equal(picker.rangeState(605, bow), 'out');
    assert.equal(picker.rangeState(10, { value: 5 }), 'out');
    assert.equal(picker.rangeState(1000, null), 'in');
    assert.equal(picker.rangeState(null, bow), 'in', 'no token of the caster on the map');
});

test('target-picker: distance runs between the nearest squares', () => {
    const at = (x, y, n = 1) => ({ x: x * 100, y: y * 100, w: n * 100, h: n * 100 });
    assert.deepEqual(picker.nearestPoints(at(0, 0), at(3, 0), 100), [{ x: 50, y: 50 }, { x: 350, y: 50 }]);
    assert.deepEqual(picker.nearestPoints(at(0, 1), at(1, 0, 3), 100), [{ x: 50, y: 150 }, { x: 150, y: 150 }], 'next to a huge one');
    assert.deepEqual(picker.nearestPoints(at(5, 5), at(0, 0, 2), 100), [{ x: 550, y: 550 }, { x: 150, y: 150 }]);
});

test('target-picker: who can be hit comes first, then the likely side, then the nearest', () => {
    const list = [
        { name: 'friend', side: 'ally', state: 'in', distance: 5 }, { name: 'far foe', side: 'enemy', state: 'out', distance: 90 },
        { name: 'foe', side: 'enemy', state: 'in', distance: 30 }, { name: 'near foe', side: 'enemy', state: 'in', distance: 10 },
        { name: 'corpse', side: 'enemy', state: 'in', distance: 5, dead: true }
    ];
    assert.deepEqual(picker.sortTargets(list, true).map(t => t.name), ['near foe', 'foe', 'friend', 'far foe', 'corpse']);
    assert.equal(picker.sortTargets(list, false)[0].name, 'friend');
});

test('target-picker: beams by level, rays by slot', () => {
    assert.deepEqual([1, 5, 11, 17, 20].map(level => picker.attacksOf('eldritch-blast', { level })), [1, 2, 3, 4, 4]);
    assert.equal(picker.attacksOf('scorching-ray'), 3);
    assert.equal(picker.attacksOf('scorching-ray', { scaling: 2 }), 5);
    assert.equal(picker.attacksOf('fire-bolt', { level: 20 }), 1);
});

test('target-picker: Sculpt Spells for evocations, Careful Spell for saves', () => {
    const fireball = { features: ['sculpt-spells', 'careful-spell'], spell: true, school: 'evo', save: true, level: 3, charisma: 4 };
    assert.equal(picker.shelterOf(fireball).id, 'sculpt');
    assert.equal(picker.shelterOf(fireball).count, 4);
    assert.equal(picker.shelterOf({ ...fireball, school: 'con' }).id, 'careful');
    assert.equal(picker.shelterOf({ ...fireball, features: ['careful-spell'], charisma: -1 }).count, 1);
    assert.equal(picker.shelterOf({ ...fireball, features: [] }), null);
    assert.equal(picker.shelterOf({ ...fireball, spell: false }), null, 'a dragon breathes on everyone');
});

test('target-picker: the nearest allies start out safe, the caster only where the rules allow', () => {
    const list = [{ id: 'far', side: 'ally', distance: 30 }, { id: 'me', side: 'ally', self: true, distance: 0 }, { id: 'near', side: 'ally', distance: 5 }, { id: 'foe', side: 'enemy', distance: 5 }];
    assert.deepEqual(picker.safeAtFirst(list, { count: 1, self: false }), ['near']);
    assert.deepEqual(picker.safeAtFirst(list, { count: null, self: true }), ['me', 'near', 'far']);
});

test('target-picker: damage goes to the next attack without any, natural 1s last', () => {
    assert.equal(picker.nextShot([{ done: true }, { fumble: true }, {}]), 2);
    assert.equal(picker.nextShot([{ done: true }, { fumble: true }]), 1);
    assert.equal(picker.nextShot([{ done: true }]), -1);
});

test('hit-buttons: who an attack hit, and when damage is offered', () => {
    const [low, high, covered] = [{ ac: 12 }, { ac: 18 }, { ac: null }];
    assert.deepEqual(hits.whoIsHit([low, high, covered], { total: 16 }), [low]);
    assert.deepEqual(hits.whoIsHit([high], { total: 18 }), [high], 'meeting it is enough');
    assert.deepEqual(hits.whoIsHit([high, covered], { total: 11, critical: true }), [high]);
    assert.deepEqual(hits.whoIsHit([low], { total: 14, fumble: true }), []);
    assert.equal(hits.offersDamage([low], { total: 16 }), true);
    assert.equal(hits.offersDamage([high], { total: 16 }), false);
    assert.equal(hits.offersDamage([high], { total: 16 }, false), true, 'no button would tell the player it missed');
    assert.equal(hits.offersDamage([high], { total: 9, fumble: true }, false), false, 'everyone sees a natural 1');
    assert.equal(hits.offersDamage([], { total: 5 }), true);
});

test('hit-buttons: conditions without levels and without what is none by the rules', () => {
    assert.deepEqual(hits.plainConditions({ prone: {}, burning: { pseudo: true }, exhaustion: { levels: 6 }, stunned: {} }), ['prone', 'stunned']);
});

test('hit-buttons: a save set by hand goes before the rolled one, and taken back it no longer counts', () => {
    const rolled = new Map([['a', 'failure'], ['b', 'success']]);
    const all = hits.mergeOutcomes(rolled, { x: { token: 'a', outcome: 'success' }, y: { token: 'c', outcome: 'failure' }, z: { token: 'b', outcome: null } });
    assert.deepEqual([...all], [['a', 'success'], ['b', 'success'], ['c', 'failure']]);
    assert.equal(rolled.get('a'), 'failure', 'dnd5e keeps its own list');
    assert.equal(hits.mergeOutcomes(rolled).size, 2);
});

test('hit-buttons: effects go to who failed, or to all who saved if the spell says so', () => {
    const targets = [{ token: 'a' }, { token: 'b' }, { token: 'c' }];
    const outcomes = new Map([['a', 'failure'], ['b', 'success']]);
    assert.deepEqual(hits.whoIsAffected(targets, outcomes).map(x => x.token), ['a']);
    assert.deepEqual(hits.whoIsAffected(targets, outcomes, true).map(x => x.token), ['a', 'b']);
});

test('conditions-at-a-glance: leftovers are picked up, not part of the creature', () => {
    const actorUuid = 'Actor.a';
    assert.equal(glance.isLeftover({ statuses: ['poisoned'], actorUuid }), true);
    assert.equal(glance.isLeftover({ temporary: true, actorUuid }), true);
    assert.equal(glance.isLeftover({ ours: true, actorUuid }), true);
    assert.equal(glance.isLeftover({ origin: 'Actor.b.Item.bless', actorUuid }), true);
    assert.equal(glance.isLeftover({ origin: 'Actor.a.Item.armour', actorUuid }), false);
    assert.equal(glance.isLeftover({ origin: 'Actor.ab.Item.x', actorUuid }), true, 'another actor whose id starts the same');
    assert.equal(glance.isLeftover({ actorUuid }), false);
    const entries = [{ party: true, here: false }, { party: false, here: true, fought: true }];
    assert.equal(glance.inScope(entries, 'party').length, 1);
    assert.equal(glance.inScope(entries, 'fight')[0], entries[1]);
    assert.equal(glance.inScope(entries, 'world').length, 2);
});

test('evening-log: repeated entries and fights are one line', () => {
    const entries = [];
    evening.addEntry(entries, { at: 1, type: 'journal', uuid: 'J', to: ['Ana'], everyone: false });
    evening.addEntry(entries, { at: 2, type: 'journal', uuid: 'J', to: ['Kai'], everyone: false });
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].to, ['Ana', 'Kai']);
    evening.addEntry(entries, { at: 3, type: 'fight', id: 'f', foes: [['Goblin', 3]], over: false });
    evening.addEntry(entries, { at: 4, type: 'scene', uuid: 'S' });
    evening.addEntry(entries, { at: 5, type: 'fight', id: 'f', foes: [['Goblin', 1], ['Ogre', 1]], over: true });
    assert.equal(entries.length, 3);
    assert.deepEqual(entries[1], { at: 3, type: 'fight', id: 'f', foes: [['Goblin', 3], ['Ogre', 1]], over: true });
    evening.addEntry(entries, { at: 6, type: 'paid', text: '5 gp' });
    evening.addEntry(entries, { at: 7, type: 'paid', text: '5 gp' });
    assert.equal(entries.length, 5, 'paying the same twice is two payments');
    evening.addEntry(entries, { at: 8, type: 'paid', id: 'm', text: '1 gp' });
    evening.addEntry(entries, { at: 8, type: 'paid', id: 'm', text: '1 gp' });
    assert.equal(entries.length, 6, 'seen by two windows of one GM');
    assert.deepEqual(evening.countNames(['Goblin', 'Ogre', 'Goblin']), [['Goblin', 2], ['Ogre', 1]]);
});

test('evening-log: a letter for one player stays off the page for everyone', () => {
    const [secret, open, scene] = [{ type: 'journal', everyone: false }, { type: 'picture', everyone: true }, { type: 'scene' }];
    assert.deepEqual(evening.forEveryone([secret, open, scene]), [open, scene]);
});

test('evening-log: an evening counts as forgotten from its last entry on', () => {
    const hour = 3600000;
    assert.equal(evening.isForgotten({}, 100 * hour), false);
    assert.equal(evening.isForgotten({ started: hour, entries: [{ at: 7 * hour }] }, 14 * hour), false);
    assert.equal(evening.isForgotten({ started: hour, entries: [] }, 14 * hour), true);
});

test('friend-or-foe: three shapes, and a secret only for who may know', () => {
    assert.equal(sides.sideOf(-1), 'foe');
    assert.equal(sides.sideOf(0), 'neutral');
    assert.equal(sides.sideOf(1), 'friend');
    assert.equal(sides.sideOf(-2), null);
    assert.equal(sides.sideOf(-2, { mayKnow: true }), 'secret');
    assert.equal(sides.corners('foe', 10).length, 8);
    assert.equal(sides.corners('neutral', 10).length, 4);
    assert.deepEqual(sides.corners('foe', 10)[0], [0, -12], 'the star points up');
    assert.equal(sides.badgeRadius(100, 100), 12);
    assert.ok(sides.badgeRadius(100, 30) < 8, 'smaller on something tiny');
});

test('dice-ledger: a ledger goes into another world once, with its players', () => {
    const tally = n => ({ 20: { rolled: { 1: n }, dropped: {} } });
    const from = { names: { old: 'Ana', older: 'Ana too' }, sessions: [
        { id: 's1', name: 'One', started: '2026-01-01', ended: '2026-01-02', public: { old: tally(2), older: tally(3) }, private: {}, blind: {} },
        { id: 's2', name: 'Two', started: '2026-02-01', ended: null, public: { old: tally(1) }, private: {}, blind: {} }
    ] };
    const file = ledger.readLedgerFile(JSON.stringify(ledger.exportLedger(from, '2026-02-02')));
    const to = { names: {}, sessions: [] };
    assert.equal(ledger.importLedger(to, file, { old: 'new', older: 'new' }), 2);
    assert.equal(to.sessions[0].public.new[20].rolled[1], 5, 'two old users are one player now');
    assert.equal(ledger.importLedger(to, file, { old: 'new' }), 0, 'the same file twice adds nothing');
    from.sessions[1].ended = '2026-02-03';
    from.sessions[1].public.old[20].rolled[1] = 9;
    assert.equal(ledger.importLedger(to, ledger.exportLedger(from), { old: 'new' }), 1, 'the session that was still running');
    assert.equal(to.sessions[1].public.new[20].rolled[1], 9);
    assert.equal(ledger.readLedgerFile('{"type":"else"}'), null);
    assert.equal(ledger.readLedgerFile('no json'), null);
});

test('dice-ledger: broken counts in a file are left out, and names are no formulas in a spreadsheet', () => {
    const to = { names: {}, sessions: [] };
    ledger.importLedger(to, { sessions: [{ id: 'x', public: { u: { 6: { rolled: { 1: 2, 9: 4, 2: 'many' } }, 999999: { rolled: { 1: 1 } } } } }] });
    assert.deepEqual(to.sessions[0].public.u, { 6: { rolled: { 1: 2 }, dropped: {} } });
    const table = ledger.ledgerTable({ names: { u: '=HYPERLINK("x")' }, sessions: [{ name: 'A;B', started: '2026-01-01T00:30', public: { u: { 6: { rolled: { 1: 2 }, dropped: { 1: 1 } } } }, private: {}, blind: {} }] }, ['a'], ';');
    assert.equal(table.split('\r\n')[1], `"A;B";2026-01-01;"'=HYPERLINK(""x"")";public;6;1;2;1`);
});
