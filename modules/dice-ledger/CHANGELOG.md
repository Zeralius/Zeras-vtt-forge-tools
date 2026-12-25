# Changelog

Whatever sits under a version heading here gets pulled into that version's GitHub release notes.

## Unreleased

- **Export and import**, for the GM: keep the whole ledger as a file, or take it into another world. Importing asks once
  who is who, and the same file twice adds nothing. There is also a table for a spreadsheet.

## 0.2.0

- **A giant die can't break the ledger.** A roll like `1d200000` stopped the window from ever
  opening again. Dice above d1000 are ignored now, also ones already recorded.
- **Far less to send.** Only the running session's counts are saved while people roll, instead of the
  whole campaign's, which every player received each time.
- **Asks about a forgotten session.** If one is still running from another day, the GM chooses between
  a new one and going on. **New Session** is also in the window while one runs, and a double click
  no longer leaves an empty session behind.
- Without dropped dice, the average isn't compared with a fair die any more: the higher d20 of
  advantage is meant to be high.
- Orange for the 1 and blue for the highest face instead of red and green. The window says that only
  dice rolled in Foundry count, keeps its place when it updates, and can get a key of its own.
- German texts corrected.

## 0.1.0

- First version. Counts every die rolled in chat while the GM has a session running, per
  player, per die size and per face, for each session and the whole campaign.
- A window with nat 1s and nat 20s per player and a chart per die size, opened from the token
  tools or the module settings.
- Whispered and self rolls show for the GM and the player who rolled them; blind rolls for the
  GM only. Dropped dice (the lower d20 of advantage) can be left out with one checkbox.
