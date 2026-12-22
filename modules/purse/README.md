# Purse

Pay and receive coins by typing them the way you say them. "7 sp" from a purse with a single gold
piece hands over the gold and puts 3 sp back, with no arithmetic at the table.

Requires Foundry VTT v13 or newer and the D&D 5e system.

## How to use it

Click the **hand with a coin** next to the coins on a character, NPC, party or container sheet. It
is also in the menu at the top of the window, and you can give it a key under *Configure Controls*. Type an amount and click **Pay** or **Receive**.

- `7 sp`, `1 gp 5 sp`, `1gp5sp`, `2.5 gp` and `1,000 gp` all work. A number on its own is gold.
- German works too: `7 SM`, `2,5 GM`, `3 Kupfer`.
- The lines above the buttons show which coins leave the purse, which come back, and what Receive
  would add.
- **What for** is optional and ends up in the chat message.

## How it pays

1. The coins you named go first.
2. If they don't reach, other coins that fit exactly fill in.
3. Only then one bigger coin is broken, the smallest that covers the rest.

Change is never given in electrum. If the purse is worth less than the amount, Pay stays off and it
says how much is missing. Received coins stay as you named them and aren't converted.

## Setting

**Chat message** (GM, whole world): the GM and whoever did it (default), everyone, or no message.

## Good to know

- Coins inside a backpack or pouch belong to that container. Open the container to spend them.
- If two people pay from the same purse at the very same moment, only one payment sticks.
- To give coins to another character or the party, use dnd5e's own coin button next to this one.
