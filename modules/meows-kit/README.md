# Meows Kit

Imports a one-shot kit written by [Meows](https://github.com/Zeralius/Meows): one scene per map,
gridded or gridless, handouts and notes as journal entries, tokens as actors, the run sheet as a
journal entry per scene with its tokens placed, all in folders named after the kit. Five maps in
the kit, five scenes in the folder, in order.

Not part of the Zera's VTT Forge Tools bundle; install it with its own manifest URL.

Requires Foundry VTT v13 or newer. Any system: an actor is only made when the system has an actor
type to make.

## How it works

Meows' Familiar tab (Kit until Meows 2.22.0) does the part that needs a desktop: maps fitted and framed, tokens cut round with
a ring, the grid measured against the map's own lines or deliberately switched off. *Write for
Foundry* leaves a folder with the pictures and a `kit.json` holding the numbers. This module does
the part that needs Foundry.

1. Press **Import a kit** at the top of the Scenes sidebar, or in the module's settings.
2. Choose **On this computer** and pick the folder Meows wrote. It is uploaded to
   `worlds/<your world>/meows-kits/`, which travels with the world. If the folder is on the
   server already, choose **Already on the server** instead. Don't keep kits inside `modules/`:
   Foundry deletes a module's folder when it updates it.
3. A Folder named after the kit appears in Scenes, one Scene per map with the background, the
   size and the grid the kit says (or no grid, when the kit says so, which is a choice and not a
   missing number), a Folder in Journal with one entry per handout and per note, and, unless
   turned off, a Folder in Actors with one actor per token carrying its picture and disposition.
4. The kit's run sheet, when it has one: one journal entry per scene with a page per fight (who
   is in it, the GM's notes), linked from the scene so its notes button opens it, and each
   fight's tokens placed on the scene hidden, a row per fight along the top (wrapping at the
   scene's edge), ready to be dragged where they go and revealed when the fight starts. Fights
   on no map go in an entry named after the kit. Placing can be turned off in the settings.

There is no way to write into a running Foundry from outside, and writing its database while it
runs corrupts the world. That is why the interface is a folder: it can be uploaded from the import
window, dropped on the server by hand, or written there by Meows once it can reach the server.

## Changing a kit you already imported

Change it in Meows, *Write for Foundry* again, import the same folder again and choose **Update**:

- New maps, handouts, notes, tokens and fights are added, and a new fight's tokens are placed hidden.
  Two more goblins in an old fight are two more tokens on the map.
- A map that got a new picture, size or grid is changed in place. Walls, lights and tokens move along
  with it. Check them when the picture was cropped or got a frame.
- What you changed in Foundry stays: names, scene settings, character sheets, pages you edited. When a
  page changed on both sides, yours stays and a message names it.
- Nothing is deleted. A message lists what is no longer in the kit.

**Import a second set** makes everything once more, next to the first.

## Kits from 0.1.0 and 0.2.0

Those versions kept kits in `modules/meows-kit/kits/`, and Foundry deletes that folder when it
updates the module. If you still have the old version, copy the kits out of there before you update,
or make sure Meows still has them under its exports.

If the pictures are gone after the update, the GM is asked on start whether to repair the world. Say
yes, then import the same kit folder again from your computer and choose **Update**. The scenes, tokens, actors and handouts find their pictures again.

If the old folder is still there, the pictures are copied to `worlds/<your world>/meows-kits/`
instead and everything is pointed at the copies.

## Also from a macro

```js
await game.modules.get('meows-kit').api.importKit('worlds/my-world/meows-kits/cellar-of-woe');
```

A second argument says what to do when the kit is already imported: `{ ifExists: 'ask' }`
(the default), `'update'`, `'skip'`, or `'again'`.
