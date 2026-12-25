# Hover Notes

Puts a note behind a word. Hover over the word, or reach it with Tab, and the note appears. For names your players keep
forgetting, foreign words, or a reminder in your own prep.

Requires Foundry VTT v13 or newer. Works with any game system.

## How to use it

1. Open any text in the editor: a journal page, an item description, a character's biography.
2. Put the cursor in a word, or select a few words.
3. Click the **speech bubble** next to the link button, type the note, and save. Ctrl+Enter works too.

The text gets a dotted underline. Click the button again with the cursor in it to change or remove the
note.

## Good to know

- Everyone who can read the text can read its notes. For notes only you should see, put the text in a
  *secret* block, just like any other secret.
- Notes are plain text. Links and dice rolls don't work in them.
- The notes are saved in the text itself. If you switch the module off, they still appear when you
  hover over them, just without the underline.
- In the HTML source, a note is `<span data-hover-note data-tooltip-text="The note">word</span>`.
