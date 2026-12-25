# Evening Log

What was the innkeeper called? Which letter did we see first? This module notes down what the players were
shown, and at the end of the evening it's a journal page to turn into a diary.

Requires Foundry VTT v13 or newer. Works with any system; hit points and spell slots need D&D 5e. Tested on
Foundry 14 with D&D 5e 6.1.

## During the evening

It starts by itself once the GM and a player are here, or with **Start evening** in the journal sidebar. From then on it notes, with the time:

- scenes the GM activates
- pictures and journals shown to the players
- fights with the enemies the players could see, and how many rounds they took
- payments made with [Purse](../purse), if everyone could read them

## At the end

**End evening** asks one question, *What happens next?*, and writes two pages into the journal *Evening Log*:

- **For everyone:** the list in order, with the pictures and links. Players can edit the page: delete what doesn't
  matter and write the story in between. Hidden enemies and untitled pictures stay nameless. What only some players
  were shown isn't on it.
- **For the GM only:** your answer, the scene, a fight still running, the party's hit points, spell slots and
  conditions, and who saw which picture or journal.

When you join the next time, your answer is there with **Go to scene** and **Open notes**. If you forgot to end an evening, it asks you.

## Good to know

- Pictures and journals count when a GM shows them with Foundry's own *Show Players*, and only for players who are online.
- The GM has to be online, which is the case when anything gets shown.
- Both settings are under *Configure Settings → Evening Log*. If you switch the module off, the pages stay.
- Like all world data in Foundry, what is noted during the evening could be read by a player who knows their way around the
  browser's console. Nobody else sees it.

## For macros

```js
game.modules.get('evening-log').api.start();
game.modules.get('evening-log').api.end();
```
