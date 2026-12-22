# Changelog

Whatever sits under a version heading here gets pulled into that version's GitHub release notes.

## Unreleased

- **Update a kit you already imported.** Change it in Meows, import the folder again and choose
  *Update*: new maps, notes, monsters and fights come in, changed ones are changed in place, and walls,
  moved tokens, character sheets and pages you edited stay. Nothing is deleted. Works for kits imported
  with older versions too, and gives scenes that 0.2.0 left empty on Foundry 14 their maps.
- From a macro: `importKit(folder, { ifExists: 'update' })`.

## 0.3.0

**Before you update:** kits imported with 0.1.0 or 0.2.0 may be in `modules/meows-kit/kits/`, and
Foundry deletes that folder during the update. Copy them out first, or check that Meows still has them
under its exports.

- **Maps show on Foundry 14.** Every imported scene came out empty there: Foundry 14 keeps the picture
  on a scene level and ignored where the module put it.
- **Import straight from your computer.** *Import a kit* uploads the folder Meows wrote, in one step.
- **A progress bar** for uploads and imports. An upload tries again when the connection drops, a second
  click doesn't start a second import, and an import cut off halfway can be deleted and started over.
- **Players see the map.** Imported scenes have global light on. Kits have no walls or lights, so players
  without darkvision saw black.
- **Tokens that appear more than once on a scene are numbered**, so the combat tracker tells them apart.
- **The grid sits on the map's lines.** Maps whose grid doesn't start at the edge, framed ones
  included, were moved the wrong way, and maps fitted by Meows drifted by up to half a pixel per
  square.
- **Kits live in the world now**, in `worlds/<world>/meows-kits/`, where no module update touches them.
  A world whose pictures were in the module folder is offered a repair on the next start.
- **Pictures with `#` or `%` in their name** no longer stay blank.
- Scenes and journal entries keep the kit's order instead of sorting by name.
- Pictures missing from the kit folder, and anything that could not be made, are listed after the import, and a damaged `kit.json` says so
  instead of claiming there is none.
- **Notes and run sheets render.** Text pages were given markdown where Foundry wants HTML, so
  they showed as raw markdown. They now carry both, and stay editable in the markdown editor.
- **Placed tokens stay on the map.** A row per fight, wrapping before the scene's right edge, and
  big tokens take the squares they need.
- **Importing a kit twice asks first.** `importKit(folder, { ifExists })` takes `'ask'`, `'skip'`
  or `'again'` from a macro.
- Grids smaller than 50 px, or not a whole number of pixels, scale the scene up until they are,
  so the grid stays on the map's lines instead of being bumped to 50 on its own.
- A note that cannot be read now says so instead of going missing.
- The messages after an import read right for a single scene or actor too, and the German texts were
  corrected.
- The settings button uses ApplicationV2, so v13 no longer logs a deprecation warning for it.

## 0.2.0

- **The run sheet.** A kit's fights (`encounters` in `kit.json`, written by Meows 2.20.0 or
  newer) become one journal entry per scene, a page per fight with who is in it and the GM's
  notes, linked from the scene so its notes button opens it; fights on no map go in an entry
  named after the kit.
- **Tokens placed.** Each fight's tokens are put on its scene hidden, in a row at the top-left,
  as the kit's actors where those were made and as plain tokens otherwise. Off by a setting.
- Older kits without a run sheet import as before.

## 0.1.0

First release.

- **Import a kit** at the top of the Scenes sidebar and in the module's settings: pick the folder
  Meows wrote (a `kit.json` and the pictures beside it), and a Folder named after the kit holds
  one Scene per map, gridded or gridless as the kit says, with the background offset so the
  grid meets the map's own lines.
- Handouts become journal entries with an image page and a caption; markdown notes become text
  pages.
- Tokens become actors of the system's monster type, or its first type, with the token as the
  picture and the kit's *side* as the disposition. Off by a setting.
- `game.modules.get('meows-kit').api.importKit(folder)` for macros.
- Any system, Foundry v13 or newer.
