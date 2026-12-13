# Message capture extension

This folder holds only the files that changed for the Google Sheets move:
`manifest.json`, `background.js`, `options.html` and `options.js`.

The two content scripts, `content_whatsapp.js` and `content_gmessages.js`,
were never added to this repository. They live only in the extension folder
on Elazar's computer. So this folder can't be loaded in Chrome on its own.

To update the extension:

1. Find the folder Chrome loaded before (search the Mac for `content_whatsapp.js`).
2. Copy the four files from this folder into it, replacing the old ones.
3. In Chrome, open chrome://extensions, turn on Developer mode, choose
   **Load unpacked** and pick that folder.
4. Open the extension's options and paste the capture key.

If the two content scripts are ever added here, this folder can be loaded
directly and step 1 isn't needed.
