# Target Picker

Pick who you attack right in the D&D 5e roll dialog. No targeting tool, no *T* key: a list shows
everyone you can see, how far away they are and whether they are in range.

Requires Foundry VTT v13 or newer and the D&D 5e system. Tested on Foundry 14 with D&D 5e 6.1.

## Attacks and spells

Attack or cast as always. The dialog has a list of targets, likely ones first. Click one, roll. The
one under your mouse lights up on the map, so you know which of the three bandits it is.

- **Range**: taken from the weapon or spell. *Long range* is marked, and you choose disadvantage
  yourself. Out of range is dimmed but can still be picked, unless the GM turns on *Only targets in range*.
- **Several targets**: Magic Missile or Bless let you pick as many as the spell and slot allow.
- **Spells without a window** get one, so you can pick there too.

Your pick is a normal Foundry target, so chat cards and animation modules work with it.

## Several beams

Eldritch Blast and Scorching Ray ask *Attack 1 of 4*, *Attack 2 of 4* and so on, each with its own
target. Close the dialog to stop; the *Attack* button on the card goes on from there, also after a reload. The
damage window then asks which attack it is for.

## Areas

Place a Fireball and everyone you can see in it is targeted. If the caster has **Sculpt Spells** (for
evocations) or **Careful Spell** (for saves), a window shows who is in the area. Your allies start out
safe, as many as the feature covers, and you can change it. Someone kept safe isn't targeted at all, so
they neither save nor take damage. Without such a feature your friends are hit, and you get a warning.

Healing areas like Mass Cure Wounds, and spells that let you choose, open the window too. Enemies start
out left out of a healing.

## Buffs

Bless, Haste, Mage Armor and others that need no save go onto the chosen targets when you cast them.
D&D 5e then adds the d4 to their attacks and saves by itself, and takes it away when your concentration
ends. This works for other players' characters too, as long as a GM is online. What a player casts goes onto
their own side only; for anyone else the effect stays on the card, for the GM.

Bless never counts twice: one given in *Conditions at a Glance* makes way for the real one, and a second
one from another caster isn't added.

Spells with a save, like Bane, stay on the chat card, because they only count once the save fails. So do
spells with several effects to choose from, like Guidance with one for each skill.

## Good to know

- [Hit Buttons](../hit-buttons) goes with this: damage, effects and conditions right below each hit in the chat.
- Players only see tokens they can see on the map, and names they could read there. The list
  never shows armour class. An area doesn't tell players about hidden creatures in it either, so the GM checks those.
- Walls don't protect anyone from an area here. Check that yourself.
- Magic Missile: pick each creature once. Several darts at one target count as one on the card.
- Careful Spell doesn't take the sorcery point off, and under the 2014 rules the ones kept safe still take half damage.
- Rolls that skip the dialog keep the targets you have set.
- Everything can be turned off under *Configure Settings → Target Picker*.
