import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadModule } from './foundry-stub.mjs';
import { listModuleIds, moduleDir, readManifest } from '../scripts/lib/modules.mjs';

const meows = await loadModule('meows-kit');
const flipside = await loadModule('flipside');
const hp = await loadModule('hp-in-bar');
const ledger = await loadModule('dice-ledger');
const glance = await loadModule('conditions-at-a-glance');

test('meows-kit: a whole grid of 50 or more keeps the scene as it is', () => {
    const fit = meows.fitGrid({ width: 2000, height: 1500, gridSize: 100, gridOffsetX: 7, gridOffsetY: 3 });
    assert.deepEqual(fit, { gridless: false, gridSize: 100, width: 2000, height: 1500, offsetX: -7, offsetY: -3, scale: 1 });
});

test('meows-kit: a small grid scales the scene up instead of only bumping the grid', () => {
    const fit = meows.fitGrid({ width: 1000, height: 800, gridSize: 25, gridOffsetX: 4, gridOffsetY: 2 });
    assert.equal(fit.gridSize, 50);
    assert.equal(fit.width, 2000);
    assert.equal(fit.height, 1600);
    assert.equal(fit.offsetX, -8);
    assert.equal(fit.offsetY, -4);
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
            for (const [, key] of source.matchAll(/['"`]([A-Z][A-Z0-9]+\.[A-Za-z0-9]+)['"`]/g)) used.add(key);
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
    assert.deepEqual(out[1].lines, [{ i18n: 'CAG.Rule.exhaustion', data: { level: 2, penalty: 4, speed: 10 } }]);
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
