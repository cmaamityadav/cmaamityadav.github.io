# AP Collect – offline app for salesmen

An app for the salesman's phone. It opens and works **without internet**. Collections are saved on the phone and
sent to the portal automatically when the connection returns. The portal still checks every collection, and the
accountant approves it as usual.

## A. One-time setup (office, about 15 minutes)

### 1. Update the portal
1. In Apps Script, replace **Code.gs** with the new `Code.gs.txt` and click Save.
2. Click **Deploy → Manage deployments → ✏️ (edit) → Version: New version → Deploy**.
   Edit the existing deployment, so the portal link stays the same.
3. Copy the **Web app URL**. It ends in `/exec`. This is the "portal link".
   *Who has access* must stay **Anyone** (it already is).

### 2. Put the portal link into the app
Open `config.js` in this folder with Notepad and paste the link between the quotes:
```js
self.AP_API_URL = 'https://script.google.com/macros/s/AKfy…/exec';
```
(If you skip this step, the app asks for the link the first time it opens on each phone.)

### 3. Publish the app free on GitHub Pages
1. Create a free account at **github.com** (or sign in).
2. Click **+ → New repository**. Name: `ap-collect`. Choose **Public**, then **Create repository**.
3. On the next page click **uploading an existing file**. Drag in **all files of this folder**, including the
   `icons` folder (index.html, app.js, sync.js, sw.js, config.js, style.css, manifest.webmanifest, icons/…).
   Then click **Commit changes**.
4. Open **Settings → Pages**. Under *Build and deployment* set **Source: Deploy from a branch**,
   **Branch: main / (root)**, and click **Save**.
5. After 1–2 minutes, the page shows the app address: **https://YOUR-NAME.github.io/ap-collect/**.

The code holds no passwords. The portal link only opens the login page, so a public repository is fine.

## B. On each salesman's phone (2 minutes, needs internet once)
1. Open the app address in **Chrome**.
2. Log in with the salesman's portal username and password.
3. Tap **Install** on the blue note, or Chrome menu **⋮ → Install app / Add to Home screen**.
   The **AP Collect** icon appears on the home screen.

## Daily use
* **Today's beat / All customers:** the salesman's customers and their open bills, kept on the phone.
  The list updates by itself whenever there is internet (or tap **Update**).
* **Tap a customer** and enter the amount, mode, and receipt no. or UTR. Take a photo for UPI, NEFT or cheque.
  The amount is put against the oldest bills; it can be changed. Then tap **Save**.
* **Without internet:** the collection is saved on the phone ("Waiting for internet") and sent automatically
  when the signal returns. This works even if the app was closed, on Chrome for Android.
* **Saved tab:** shows each collection as *Waiting* → *Sent ✓ COL-…*. If the portal does not accept one
  (for example a duplicate receipt, or a bill already paid), it shows the reason with **Correct** and **Delete**.
* In the portal, collections from the app show **SOURCE = OFFLINE** and the remark
  *"[saved offline 11-12-2026 6:40 PM]"*. They keep the date they were collected on.

## Rules and limits
* **Log in** needs internet. A login lasts 12 hours (setting SESSION_HOURS).
  If it runs out while offline, the salesman can still save collections; they are sent after he logs in again.
* **Saved more than 2 days earlier:** the portal refuses the collection, and the accountant enters it.
  Change this with the setting **OFFLINE_MAX_DAYS** if needed.
* **Do not clear Chrome's data** or uninstall the app while collections are waiting. They live only on the phone
  until sent. Logging out keeps them.
* Approvals, bank reconciliation and reports stay in the portal; they need live data.

## Updating the app later
Upload the changed files to the same GitHub repository, and change `VERSION` in `sw.js`
(e.g. `ap-offline-v2`). Phones pick up the new version the next time the app opens with internet.
