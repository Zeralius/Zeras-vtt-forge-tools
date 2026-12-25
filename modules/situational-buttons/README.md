# Situational Buttons

Buttons under the *Situational Bonus* field of the D&D 5e roll dialog. Click **Bless +1d4** instead
of typing it.

Requires Foundry VTT v13 or newer and the D&D 5e system 4.3 or newer.

## How to use it

Roll an attack, damage, a check, a save or initiative as always. The buttons that fit the roll are in
the dialog:

| Button | Bonus | Shows up on |
| --- | --- | --- |
| Bless | +1d4 | attacks, saves |
| Bane | −1d4 | attacks, saves |
| Guidance | +1d4 | checks, initiative |
| Bardic Inspiration | +1d6 | attacks, checks, saves |

Click one to add it, click it again to take it out. You can press several and still type your own
bonus next to them. The dialog's formula shows what will be rolled.

## Your own buttons

Under *Configure Settings → Situational Buttons*:

- **Buttons for everyone** (GM): the ones every player sees. Change them, delete them, add more.
- **My own buttons**: more buttons that only you see, such as *Hex* on your damage.

A bonus can be anything the field takes: `+1d4`, `-2`, `2d6`. For damage you can name a type, as in
`1d6[necrotic]`.

## Good to know

- There are no buttons for cover, because the system already does it: mark the token with *Half Cover*
  or *Three-Quarters Cover* and Dexterity saves get the bonus.
- Same with Bless and others: if the spell's effect is already active on the character, the system
  adds the die by itself. The button then has a tick and can't be pressed, so nothing counts twice.
- Rolls that skip the dialog have no buttons.
- When damage has several types, the bonus goes with the first one, unless it names its own type.
