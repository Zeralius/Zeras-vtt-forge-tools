# Zera's VTT Forge Tools

A small collection of modules for **Foundry Virtual Tabletop**, built for my D&D 5e campaign.

Everything here needs **Foundry v13 or newer** and is verified on v14. Modules that only work
with a specific system say so.

---

## Modules

| Module | Id | System | Version |
| --- | --- | --- | --- |
| [HP & AC in Bar](modules/hp-in-bar) | `hp-in-bar` | D&D 5e | 1.3.3 |
| [Flipside](modules/flipside) | `flipside` | Any | 0.2.0 |
| [Meows Kit](modules/meows-kit) | `meows-kit` | Any | 0.4.0 |
| [Dice Ledger](modules/dice-ledger) | `dice-ledger` | Any | 0.2.0 |
| [Conditions at a Glance](modules/conditions-at-a-glance) | `conditions-at-a-glance` | D&D 5e | 0.2.0 |
| [Purse](modules/purse) | `purse` | D&D 5e | 0.1.0 |
| [Damage by Type](modules/damage-by-type) | `damage-by-type` | D&D 5e | 0.1.0 |
| [See as Player](modules/see-as-player) | `see-as-player` | Any | 0.1.0 |
| [Macro Folder Wheel](modules/macro-folder-wheel) | `macro-folder-wheel` | Any | 0.1.0 |
| [Situational Buttons](modules/situational-buttons) | `situational-buttons` | D&D 5e | 0.1.0 |
| [Hover Notes](modules/hover-notes) | `hover-notes` | Any | 0.1.0 |
| [Target Picker](modules/target-picker) | `target-picker` | D&D 5e | 0.1.0 |
| [Hit Buttons](modules/hit-buttons) | `hit-buttons` | D&D 5e | 0.1.0 |
| [Evening Log](modules/evening-log) | `evening-log` | Any | 0.1.0 |
| [Friend or Foe](modules/friend-or-foe) | `friend-or-foe` | Any | 0.1.0 |

**HP & AC in Bar** puts the actual numbers inside the token's health bar, so you can read `45 / 50`
straight off the canvas instead of opening a sheet or hovering. The AC sits on the bar as a small
shield, and `+2`, `-2` or a new number in the token HUD changes it without touching the armour
calculation. Font size, colour and outline are per-player settings.

**Flipside** gives a token a list of images and flips between them with a keypress, squashing
edge-on like a coin and swapping at the halfway point. Built for wildshape, useful for anything
that changes its look. Purely cosmetic — it never touches stats.

**Meows Kit** imports a one-shot kit written by [Meows](https://github.com/Zeralius/Meows): a
folder with a `kit.json` and the pictures, uploaded through Foundry's file picker, becomes a
Folder of Scenes (one per map, gridded or gridless as the kit says), a Folder of journal entries
for the handouts and notes, and a Folder of actors for the tokens. Five maps in, five scenes out,
in order.

**Dice Ledger** counts every die your players roll, face by face, for the whole campaign: how
many d20s each player rolled and how many came up 1 or 20, with a chart per die. Only rolls made
while the GM has a session running count, so someone joining and testing their dice doesn't
skew it.

**Conditions at a Glance** puts conditions and spells like Bane, Bless, Poisoned or Exhaustion on a
creature from its token HUD and says in plain words what they do to its rolls, for tables rolling
physical dice. In combat it lists them at the start of each creature's turn and asks for repeat
saves ("Wis DC 15 at the end of its turns") with Passed and Failed buttons.

**Purse** pays and receives coins the way you say them: type "7 sp" and a purse with one gold piece
hands it over and gets 3 sp back. It never spends more than there is.

**Damage by Type** splits the number that floats up from a token by damage type: a flaming sword shows 7 slashing and
4 fire, each in its own colour, where D&D 5e shows a red 11. Needs no other module.

**See as Player** shows the GM the map as one player sees it: their vision, their explored map, no hidden tokens and
no secret doors. The player doesn't have to be online.

**Macro Folder Wheel** opens your macro folders as a wheel around the mouse: press G, pick a macro. No hotbar pages, and
folders inside folders work too.

**Situational Buttons** adds buttons like *Bless +1d4* or *Bane −1d4* under the Situational Bonus field of the D&D 5e
roll dialog. The GM sets up buttons for everyone, and each player can add their own.

**Hover Notes** puts a note behind a word in any text: hover over it and the note appears. For names, foreign words and
reminders in journals, items and character sheets.

**Target Picker** lets you pick who you attack or cast at right in the D&D 5e roll dialog, with distance and range. Each
beam of Eldritch Blast gets its own target, Fireball targets everyone in its area but the friends you keep safe, and Bless
goes straight onto whoever you pick.

**Hit Buttons** puts the damage button right below each hit in the chat, next to the spell's effects and conditions for
the target. A second button takes a spell's area off the map again.

**Evening Log** notes down the scenes, pictures, handouts and fights of an evening by itself. At the end they are a
journal page for everyone to turn into a diary, plus a page for the GM with where things stand and what comes next.

**Friend or Foe** puts a star, circle or square on each token, so nobody has to tell red from green to know whose side it's on.

---

## Installing

### Everything at once

Paste this into Foundry's *Install Module* dialog:

```
https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/zeras-forge-tools/module.json
```

That's a bundle module. It contains no code, it just lists the other modules as dependencies,
and Foundry asks whether you want to install those too. Say yes and you get the lot, except Meows
Kit: that one only makes sense together with Meows, so install it on its own from the table below.

Worth knowing: Foundry installs a *manifest*, never a repository, so there's no way to point it
at this repo and have it figure the rest out. The bundle is the closest thing, and it's how most
module collections do it. Two caveats:

- Foundry has to fetch each dependency's manifest during install, so this needs a working
  internet connection at install time (it always does, but here it's several requests, not one).
- Updates still happen per module. Foundry checks each one separately, which is what you want,
  since a fix to one module shouldn't force a reinstall of the others. The bundle only handles
  the initial install, and you can disable it afterwards without breaking anything.

### One module on its own

Each module has its own manifest URL:

| Module | Manifest URL |
| --- | --- |
| HP & AC in Bar | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/hp-in-bar/module.json` |
| Flipside | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/flipside/module.json` |
| Meows Kit | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/meows-kit/module.json` |
| Dice Ledger | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/dice-ledger/module.json` |
| Conditions at a Glance | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/conditions-at-a-glance/module.json` |
| Purse | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/purse/module.json` |
| Damage by Type | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/damage-by-type/module.json` |
| See as Player | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/see-as-player/module.json` |
| Macro Folder Wheel | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/macro-folder-wheel/module.json` |
| Situational Buttons | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/situational-buttons/module.json` |
| Hover Notes | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/hover-notes/module.json` |
| Target Picker | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/target-picker/module.json` |
| Hit Buttons | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/hit-buttons/module.json` |
| Evening Log | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/evening-log/module.json` |
| Friend or Foe | `https://raw.githubusercontent.com/Zeralius/Zeras-vtt-forge-tools/main/modules/friend-or-foe/module.json` |

Or grab a zip from the [releases page](https://github.com/Zeralius/Zeras-vtt-forge-tools/releases)
and drop the extracted folder into `Data/modules/`.

---

## Working on this

You need Node 20+. Nothing to install, the scripts only use what ships with Node.

```bash
npm run validate     # check every module.json: ids, versions, URLs, files it references
npm test             # test the modules' own logic and the release scripts
npm run bundle       # rebuild the bundle module after adding or removing a module
npm run pack         # build dist/<id>.zip for every module
```

`npm run pack -- hp-in-bar` builds just the one.

The tests in `tests/` load each module's script in Node with a thin stand-in for Foundry's
globals and check the functions it exports: layouts, grid fitting, which face comes next, who
sees which numbers. They also check that every translation key a script uses is in every
language file. They can't see the canvas, so anything drawn still needs a look in Foundry.

Write what changed under `## Unreleased` in the module's `CHANGELOG.md`. The release script
renames that heading to the version it releases, and the release notes are taken from it.

### Adding a module

```bash
npm run new-module -- concentration-halo "Concentration Halo" "Marks concentrating tokens."
```

You get `modules/<id>/` with a manifest, a stub script and a README, URLs already filled in, and
the bundle updated to include it (unless its id is in `NOT_IN_BUNDLE` in `scripts/lib/modules.mjs`).
Write the thing, add a row to the tables above, commit.

### Releasing

One tag per module, shaped `<module-id>-v<version>`:

```bash
npm run release -- hp-in-bar patch      # 1.0.6 -> 1.0.7
npm run release -- hp-in-bar minor
npm run release -- hp-in-bar 2.0.0      # or just say the version
```

Add `--dry-run` to see what it would do without touching anything.

The script bumps the version, rewrites the manifest's URLs, refreshes the bundle, commits, tags
and pushes. Pushing the tag is what kicks off
[the release workflow](.github/workflows/release.yml), which re-checks everything, builds the zip
and publishes a GitHub release with `<id>.zip` and `<id>.module.json` attached. The loose
manifest is just a convenience for reading the version without downloading the zip; nothing
points at it.

If you'd rather not do it locally: **Actions → Release module → Run workflow**, pick the module
and the bump, and it does the whole thing on GitHub.

Every push and PR also runs [the validation workflow](.github/workflows/validate.yml), so a
broken manifest turns up long before release day rather than after someone's already installed it.

### Why the URLs look the way they do

`manifest` points at `module.json` **on the main branch**. It's stable, and it's per module, which
`releases/latest/...` isn't. A repo-wide "latest" release would break the moment a second module
exists, because there's only one latest release per repo and both modules would fight over it.

`download` points at the zip attached to that module's **exact version tag**, so old releases keep
serving the files they actually shipped with.

Both get generated in [`scripts/lib/modules.mjs`](scripts/lib/modules.mjs). Don't write them by
hand anywhere else, and `npm run validate` will complain if a manifest disagrees.
