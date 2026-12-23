# Macro Folder Wheel

Your macro folders as a wheel around the mouse. Press **G**, pick a macro, and it runs. No flipping
through hotbar pages, no limit of fifty macros.

Requires Foundry VTT v13 or newer. Works with any game system.

## How to use it

1. In the **Macros** tab of the sidebar, sort your macros into folders. That is the whole setup: a
   folder's wheel shows what is in it, in the same order.
2. Press **G** over the map. The wheel opens where the mouse is, folders first.
3. Click a macro to run it, or a folder to open its wheel.

Faster: keep **G** pressed, move the mouse onto a macro and let go.

- You don't have to hit the icon, pointing in its direction is enough. Its name is in the middle.
- **1** to **9** pick a slot. The arrow keys and Enter work too.
- Click the middle, right-click or press Backspace to go back. Escape closes the wheel.
- A folder with more than twelve entries gets a **…** slot that leads to the rest.

Change the key under *Configure Controls*.

## One folder at a time

Right-click a folder in the Macros tab:

- **Open as a wheel** shows just that one.
- **Put wheel on the hotbar** makes a macro that opens it. You need permission to write script
  macros for this one.

From your own macros: `game.modules.get('macro-folder-wheel').api.open('Fight')`, with the name or
id of the folder.

## Good to know

- Everyone sees only the macros they are allowed to run, and empty folders are left out.
- Macros run just like from the hotbar, for the tokens you have selected.
