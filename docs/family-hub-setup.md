# Family hub app: setup

The family hub is a home-screen web app at `/family/` on this same Vercel site.
It reads and writes the Family Hub Google Sheet, shows the Family calendar, and
shows each child's newest photo from the "Family photos" Drive folder.

It has its own password (`FAMILY_PASSWORD`). That password opens only the family
hub, never the to-do list. If you are already signed in to the to-do list in
the same browser, the hub opens without asking.

## 1. The bridge (once, about 5 minutes)

1. Open the **Family Hub** sheet (not the to-do sheet) and choose
   **Extensions > Apps Script**.
2. Delete what is in the editor, paste all of `apps-script/family/Code.gs`, and
   press **Save**.
3. In the toolbar's function menu choose **setup**, press **Run**, and allow
   access (Google asks for the sheet, Calendar and Drive).
4. Open **Execution log** and copy the secret it shows.
5. **Deploy > New deployment > Web app**. Execute as: **Me**. Who has access:
   **Anyone**. Press **Deploy** and copy the web app URL.

## 2. Vercel settings

In the Vercel project, **Settings > Environment Variables**, add:

| Name | Value |
|---|---|
| `FAMILY_SCRIPT_URL` | the web app URL from step 1.5 |
| `FAMILY_SCRIPT_SECRET` | the secret from step 1.4 |
| `FAMILY_PASSWORD` | a password for the family |
| `ANTHROPIC_API_KEY` | optional: turns on receipt scanning (each scan is billed to that API account) |

Then redeploy so the new settings take effect.

## 3. Phones

- **iPhone:** open `https://<your site>/family/` in Safari, sign in, tap
  **Share**, then **Add to Home Screen**.
- **Android:** open the same address in Chrome, sign in, and tap **Add to home
  screen** in the hub (or Chrome's menu > **Add to Home screen** /
  **Install app**).

## Updates

The app has no offline cache, so every change merged to `main` and deployed
shows up the next time the app is opened. Nothing to update on the phones.

## What the bridge allows

- Read the tabs Supplies, Purchases, Kids, Highlights, Trips, Family To-dos and
  Receipts, the Family calendar for the next 14 days, and the newest photo in
  each child's folder.
- Add rows to Purchases, Highlights, Trips, Receipts and Kids.
- Change typed cells in Supplies (columns C to H, J, L to R) and Kids (A, B, D,
  E). It never overwrites a cell that holds a formula, and text that starts
  like a formula is stored as plain text.
- Add a supply row (formula columns are copied from row 2).
- Mark a Family To-dos row done or not done (it also sets Synced to FALSE so the
  to-do sync picks the change up).
- Save a photo into a child's subfolder of "Family photos".

Anything else is refused. After pasting a newer `Code.gs`, use
**Deploy > Manage deployments > edit > Version: New version > Deploy**; the URL
stays the same.
