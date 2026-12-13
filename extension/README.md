# Message capture extension

This folder holds only the files that changed for the Google Sheets move:
`manifest.json`, `background.js`, `options.html` and `options.js`.

`content_whatsapp.js` is here too. `content_gmessages.js` is not in this
repository yet; it lives only in the extension folder on Elazar's computer,
so this folder can't be loaded in Chrome on its own until it's added.

To update the extension:

1. Find the folder Chrome loaded before (search the Mac for `content_whatsapp.js`).
2. Copy the four files from this folder into it, replacing the old ones.
3. In Chrome, open chrome://extensions, turn on Developer mode, choose
   **Load unpacked** and pick that folder.
4. Open the extension's options and paste the capture key.

Once `content_gmessages.js` is added here, this folder can be loaded
directly and step 1 isn't needed.

## What never gets saved

The capture address (`api/capture`) drops one-time sign-in and verification
codes and Elazar's own outgoing messages ("You: ...") before anything is
written to the sheet. The WhatsApp script marks a chat whose last message has
delivery ticks as "You: ..." so it's dropped the same way.
