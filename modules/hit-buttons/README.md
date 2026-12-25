# Hit Buttons

Roll the damage right below each hit in the chat. No more scrolling up to the spell's card after four
beams of Eldritch Blast.

Requires Foundry VTT v13 or newer and the D&D 5e system. Tested on Foundry 14 with D&D 5e 6.1.

## Below each hit

An attack that hits gets its own buttons in the chat, so nobody has to scroll up to the spell:

- **Damage** rolls for this attack and this target, as critical damage after a critical hit. A tick
  shows that it's done.
- **The spell's effects**, like the slowing one of Ray of Frost, go onto the target with a click.
- **Status** opens the conditions, from Blinded to Unconscious. Click one to give it to the target,
  click again to take it off. What the target already had from elsewhere stays.

This works for players too, as long as a GM is online. The GM can turn that off with *Players may give
statuses*. Exhaustion isn't in the list, because it counts in levels.

With this module on, players see hits, misses and the target's armour class on attack cards by default. D&D 5e
hides them otherwise. *Players see hits and misses* turns this off. For more choices, open the system's visibility settings and pick another *Attack Result
Visibility*: *Show only results* keeps the armour class secret. With *Hide all*, players get the buttons below
misses as well, because the buttons would give the result away.

## Below a spell with a saving throw

Fireball, Bane and the like list their targets, each with **Passed** and **Failed**:

- A save rolled in Foundry fills itself in. For real dice, click what the player calls out. Click again to
  take it back. The die in the row rolls that creature's save.
- **Roll the rest** rolls for every creature of the GM's that hasn't saved yet.
- D&D 5e halves the damage for everyone who passed, whichever way it was entered (D&D 5e 6 and newer).
- The spell's **effects** and **Status** go to exactly those who failed. If somebody fails later, click again.

Players get only the rows of their own creatures. Everyone else's results follow D&D 5e's setting for who sees
difficulty classes. The list needs targets: pick them before casting, or use [Target Picker](../target-picker).

## Remove area

The card of a spell with an area, and its damage, get a button that takes the marking off the map again.

## Good to know

- Attacks need a target for the effects and conditions. [Target Picker](../target-picker) lets you pick it
  right in the roll dialog. Neither module needs the other.
- Everything can be turned off under *Configure Settings → Hit Buttons*. If you switch the module off, the
  buttons go, and effects and conditions already given stay.
