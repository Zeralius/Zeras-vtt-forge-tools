# Conditions at a Glance

Puts conditions and spells like Bane, Bless, Poisoned or Exhaustion on a creature in one click,
and says in plain words what they do to its rolls: "−1d4 on attack rolls and saving throws",
"Level 2: −4 on every d20 test". It's made for tables that roll physical dice, where Foundry's
automation never sees the roll and someone has to remember the penalty.

Requires Foundry VTT v13 or newer and the D&D 5e system. Follows dnd5e's rules setting, so the
2014 and 2024 rules each get their own wording where they differ (exhaustion, grappled,
invisible and a few more).

## The window

Select a token and click the **list button** on its token HUD. The window shows:

- **On this creature:** every condition and temporary effect, with what it does to rolls, the
  time left and any repeat save. The pencil puts your own words on an effect, the cross removes
  it, and exhaustion has − and + buttons.
- **Add:** one click puts a condition or spell on the creature. Clicking a condition it already
  has takes it off again, like the token HUD. Spells work the same, so Bless never counts twice.
  - **Rounds:** how long it lasts. Left empty, a spell lasts its own duration and a condition
    until removed.
  - **Repeat save:** an ability, a DC and whether it's at the start or the end of the
    creature's turns. Pick these before clicking the condition or spell; they go onto that one
    only. On something the creature already has, they change it. Slow needs only the
    DC: its Wisdom save at the end of each turn is filled in.
  - **Your own…:** any effect with your own name and words, e.g. "Web: Restrained until it
    breaks free (Str check DC 12)".

Players can open it for creatures they own. It works with the keyboard alone, and you can give it a
key under *Configure Controls*.

**From** says who causes it, like whom a creature is frightened of. Effects of a spell or an attack know that
themselves. Hover a condition's name for one plain sentence on what it means.

## Still on

For the GM: a button in the actor sidebar lists every condition and effect that is still on anyone, with the
time left. Switch between the *Party*, *This scene* and *Everywhere*, tick what should go, and remove it. Nothing is
ticked beforehand and nothing is removed by itself. What belongs to a creature's own traits and items isn't
listed, and neither are the dead.

After a fight the list opens if anyone still standing has something left. *Tidy up after a fight* turns that off.

## In combat

- **Turn cards.** At the start of each creature's turn a chat card lists what its conditions
  do to its rolls, so whoever rolls the real dice knows the modifier.
- **Repeat saves.** When one is due, a card asks for it with three buttons: **Roll** rolls it
  in Foundry and decides, **Passed** ends the effect, **Failed** keeps it. Passed and Failed
  are for saves rolled with real dice. The GM and the creature's owners get the buttons, and
  the first answer counts: the card then shows the result for everyone. A player's answer is
  written onto the card by the GM's client, so a GM has to be online. **Undo** lets the GM take
  an answer back: an effect that had ended returns.
- **Combat tracker.** A small list icon next to each creature with conditions; hover it to read
  them, click it to open the window.
- **AC adjustments** made with HP & AC in Bar are listed as well, since they have no end of their own.

Spells also carry their dnd5e bonuses (Bless adds 1d4 to attacks and saves, Shield of Faith +2
AC), so rolls made in Foundry get them too. The 2024 Guidance doesn't: it helps one skill only you
know. Effects that come from elsewhere (a spell item's own
effect, another module) are described as well: by name when it's one of the spells below,
otherwise from the bonuses it changes.

**Conditions:** Blinded, Charmed, Deafened, Frightened, Grappled, Incapacitated, Invisible,
Paralyzed, Petrified, Poisoned, Prone, Restrained, Stunned, Unconscious, Exhaustion, Surprised,
Dodging, and Concentrating (shown, not offered).

**Spells:** Bless, Bane, Guidance, Resistance, Shield of Faith, Haste, Slow, Faerie Fire, Hex,
Hunter's Mark, Bestow Curse, Heroism.

The rule texts are short summaries in our own words, about rolls only. The full rules stay in
dnd5e's own condition pages.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Who sees the reminders | The GM and the creature's owners | Who gets the turn cards and the tracker hints: only the GM, the GM and the owners, or everyone. Hidden creatures go to the GM only. |
| Turn cards | on | The card at the start of each turn. Repeat saves are asked for even when it's off. |
| Hints in the combat tracker | on | The icon with the conditions on hover. |
| Tidy up after a fight | on | When a fight ends, *Still on* opens for the GM if anyone has something left. |

## API

```js
const glance = game.modules.get('conditions-at-a-glance').api;
glance.open(actor);          // the window; without an actor, for the selected token
glance.openStillOn();        // the list of what is still on anyone (GM)
glance.describe(actor);      // [{ name, text, save }] for each effect
```

Tested on Foundry 14.370 with dnd5e 6.1.1 as GM: adding conditions, spells, exhaustion and
your own effects, editing and removing them, turn cards, repeat saves with Roll and Passed,
and hidden creatures.
