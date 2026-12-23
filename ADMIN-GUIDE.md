# PBFA Admin Panel – Guide

The admin panel lets approved people update **Seminars & Events**, **News** and the **Gallery**
from any phone or computer, without touching code.

* Address: **`https://<your-site>/admin`**
* Content is stored in **Supabase** (free plan). The public website reads it automatically.
* If Supabase is ever unreachable, the website shows the built-in content instead, so it never looks empty.

---

## Part A – One-time setup (do this once, about 20–30 minutes)

You need: the PBFA e-mail inbox, a phone with an authenticator app (Google Authenticator or
Microsoft Authenticator), and access to the GitHub repository.

### A1. Create the Supabase project
1. Go to **https://supabase.com** → **Start your project** → sign up (use the PBFA e-mail).
2. **New project**:
   * Name: `pbfa-website`
   * Database password: click **Generate**, then save it in a password manager. *Never share it, and never put it in the website.*
   * Region: **South Asia (Mumbai)**
   * Plan: **Free**
3. Wait about 2 minutes until the project is ready.

### A2. Create the database tables and security rules
1. In Supabase, open **SQL Editor** → **New query**.
2. Open the file **`supabase/schema.sql`** from this repository, copy **all** of it, paste it in and click **Run**.
3. You should see "Success. No rows returned". This creates the tables, the security rules, the photo storage
   and the starting content (the current news and gallery posters).

### A3. Lock down sign-ups and turn on 2-step verification
In Supabase → **Authentication**:
1. **Sign In / Providers** → **Email**: turn **OFF** "Allow new users to sign up". *(Only invited people can get an account.)*
   While you're there, set **Minimum password length** to **10**.
2. **Multi-Factor** (or "MFA"): make sure **TOTP (App Authenticator)** is **enabled**.
3. **URL Configuration**:
   * Site URL: `https://<your-site>` (your Netlify address, see A6)
   * Redirect URLs: add `https://<your-site>/admin/`
4. **Rate Limits**: keep the defaults (they block repeated wrong passwords).
5. Optional, recommended: **Attack Protection → CAPTCHA**, if you later want a CAPTCHA on login.

### A4. Install the "admin-users" function (lets the owner invite and remove admins)
1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Name it exactly **`admin-users`**.
3. Replace the example code with all of **`supabase/functions/admin-users/index.ts`** → **Deploy**.
4. **Edge Functions → Secrets** → **Add new secret**: Name `SITE_URL`, Value `https://<your-site>` (no slash at the end).

### A5. Connect the website to Supabase
1. Supabase → **Project Settings → API** (or "API Keys") and copy:
   * **Project URL** (looks like `https://abcd1234.supabase.co`)
   * the **anon public** key (or **Publishable** key)
2. Put them in **`assets/js/config.js`**:
   ```js
   export const SUPABASE_URL = "https://abcd1234.supabase.co";
   export const SUPABASE_ANON_KEY = "eyJ...";
   ```
   These two values are meant to be public. They can only read published content.
   ⚠️ **Never** put the `service_role` / `secret` key or the database password in any file.
3. Commit and push to GitHub.

### A6. Host the site on Netlify (needed for the security headers)
GitHub Pages can't send security headers, so the live site should be on Netlify:
1. **https://app.netlify.com** → sign up with GitHub → **Add new site → Import an existing project → GitHub**.
2. Pick `rushigursal23/pbfa-site`. Leave the build command empty and set the publish directory to `.`. Click **Deploy**.
3. **Site configuration → Change site name** → e.g. `pbfa-maharashtra` → your address becomes
   `https://pbfa-maharashtra.netlify.app`. Use this as `<your-site>` in A3 and A4.
4. Every push to GitHub now updates the site automatically.
5. Optional: turn off GitHub Pages (repo → Settings → Pages → Source: None) so there's only one live copy.

### A7. Create the first admin (the owner)
1. Supabase → **Authentication → Users → Add user → Create new user**.
   Enter the owner's e-mail and a strong password (at least 10 characters) and tick **Auto Confirm User**.
2. Supabase → **SQL Editor → New query**, paste this (change the e-mail) and **Run**:
   ```sql
   insert into public.admins (user_id, email, role)
   select id, email, 'owner' from auth.users where email = 'owner@example.com';
   ```
3. Open `https://<your-site>/admin` and sign in.
4. The first time, it asks you to **set up 2-step verification**: scan the QR code with your authenticator app
   and type the 6-digit code. From then on, every sign-in asks for a code.

---

## Part B – Everyday use

### Post a seminar or event
1. Go to `/admin` → sign in → enter the 6-digit code.
2. **Seminars & Events** tab → **+ Add event**.
3. Fill in the title (English is required; Marathi is optional but recommended), date, time, venue and description.
4. **Poster image**: tap *Choose file* and pick a photo. It's resized automatically.
5. **Registration link** (optional): must start with `https://` (e.g. a Google Form).
6. Leave **Published** off to save as a **draft**. Click **Save**.
7. Click **Preview with drafts** to see it on the real page (only you can see drafts).
8. When it looks right, click **Publish**. It's live straight away.

Events whose date has passed move to **Previous seminars** automatically.

### Post news
**News** tab → **+ Add announcement** → headline, short text, label, date, and choose what opens when
someone taps it (an Events page, Membership page, another website, or nothing) → **Save** → **Publish**.
The newest 4 published items appear on the home page.

### Upload gallery photos
1. **Gallery** tab → **Choose photos**. You can pick several at once, straight from your phone's camera roll.
2. Choose a **Category**, optionally type a caption in English and Marathi (it's applied to all photos in this upload).
3. Tick **Publish immediately**, or leave it off to review first → **Upload**.
4. Use **↑ / ↓** to change the order, **Edit** to change a caption, and **Delete** to remove a photo.

Photos are resized to at most 1600 pixels and compressed (WebP) on your device before upload, so the site stays fast.
Only JPG, PNG and WebP are accepted, and the server rejects anything over 5 MB.

### Add another admin (owner only)
1. **Admins** tab → enter their e-mail → choose a role:
   * **Editor**: can manage events, news and the gallery
   * **Owner**: can also add and remove admins
2. **Send invitation**. They get an e-mail, choose a password, then set up 2-step verification.

### Remove an admin (owner only)
**Admins** tab → **Remove** next to their name → confirm. Their login is deleted immediately.
(You can't remove yourself, and the last owner can never be removed.)

### Forgot password
On the sign-in page tap **Forgot password?** and enter your e-mail. A reset link arrives by e-mail.

### Lost phone / new phone (2-step verification)
Ask the owner (or whoever has the Supabase login) to open Supabase → **Authentication → Users** →
find your user → delete the MFA factor. Next time you sign in, you'll set up 2-step verification again.

---

## Part C – Backups

**Monthly (2 minutes):** `/admin` → **Backup** tab → **Download backup**. Save the `.json` file in Google Drive.
It contains all events, news and gallery entries (including drafts) and the list of admins.

Also good to know:
* All photos stay in Supabase → **Storage → media**. To keep copies of new photos, download them from there occasionally.
* The free Supabase plan does **not** include automatic daily backups. The Pro plan (about US$25/month) adds them.
* **Free-plan pause:** Supabase pauses free projects after 7 days with no activity. Normal visitor traffic keeps it
  awake. If it ever pauses, the website automatically shows the built-in content. Click **Restore** in the Supabase
  dashboard to wake it.

---

## Part D – How it's protected (for reference)

| Protection | How |
|---|---|
| Real logins | Supabase Auth: passwords stored as bcrypt hashes, reset by e-mail, public sign-up disabled |
| 2-step verification | Required. The **database** refuses any change unless the session passed 2-step verification (`aal2`) |
| Permissions on the server | Postgres Row Level Security: the public can only *read published* rows. Admins can write. Only owners manage admins |
| Uploads | Storage bucket accepts only JPG/PNG/WebP up to 5 MB. Files get random names. Only admins can upload or delete |
| XSS | Admin text is stored as plain text and escaped everywhere it's shown. Links must be `https://` or a page on this site |
| Brute force | Supabase's server-side rate limits on sign-in and code checks, plus a short lockout in the panel |
| Headers | `netlify.toml`: strict Content-Security-Policy (only our own scripts), HSTS, X-Frame-Options DENY, no caching of `/admin` |
| Secrets | Only the public anon key is in the site. The service-role key exists only inside the Supabase function. `.gitignore` blocks `.env` files |
| Idle sessions | The admin panel signs out after 30 minutes without activity |

---

## Part E – Online membership payment (Razorpay)

**Set up once:** run `supabase/payments.sql` in the SQL Editor. Deploy `supabase/functions/membership-payment/index.ts`
as an Edge Function named `membership-payment`, with **Verify JWT turned off** (visitors and Razorpay are not logged in; the
function checks signatures instead). Secrets needed: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SITE_URL`.

**Test:** open `/membership?paytest=1`. Ordinary visitors keep seeing the request form.

**Go live:** put the Live keys and a Live webhook secret in Supabase, then set `onlinePayment: true` in
`assets/js/data/organization.js`. The site refuses test keys for real visitors, and live keys on the test page.

**Extra secret:** `WHATSAPP_GROUP_LINK` = the group's invite link (`https://chat.whatsapp.com/...`). It is shown only after
a confirmed payment. In WhatsApp, turn on **Group info → Group permissions → Approve new members**, so the link only sends
a join request. Before approving, check the number in Admin → **Members**. If the link leaks, reset the link in WhatsApp and save the new one here.

**Everyday use (owners only):** membership needs no approval; only the WhatsApp join request does. A confirmed payment makes the person a member, gives a member number and
shows them the group button. Admin → **Members** lists everyone; **Send group link** is for anyone who missed the button.
Refunds are made in the Razorpay dashboard and show here as "Cancelled".

## Part F – Expo gate scanner and contact messages

**One-time setup:** in Supabase, open SQL Editor → New query, paste all of `supabase/gate-and-contact.sql`, and click Run. Then redeploy the `membership-payment` Edge Function with the new `index.ts` (Edge Functions → membership-payment → Code → paste → Deploy).

**Gate scan (any admin):** open the admin panel on a phone, sign in, tap **Gate scan**, then **Start camera**, and point it at the QR code on the visitor's pass (on their phone or a printout).
- Green **VALID** means let them in. The entry is recorded.
- Orange **ALREADY ENTERED** means this pass was already used. Each pass can enter only once in the whole Expo. Scanned by mistake? An owner can tap **Undo entry** in **Expo passes**.
- Scans before 25 December are tests: they do not use up the visitor's entry.
- Red **NOT VALID / NOT FOUND** means don't let them in, or send them to the help desk.
- No QR code? Type the pass number (for example EXPO26-0001) and tap Check.
Gate staff only see the name, pass number and address, never mobile numbers or payment details. Give each gate volunteer their own **editor** account (Admins tab), with 2-step verification.

**Messages (owner only):** everything sent through the Contact page appears under **Messages**. You can WhatsApp the sender, mark a message read, or delete it.

## Part G – Someone paid but did not get their pass

1. Admin → **Expo passes** → **Check payments**. The server asks Razorpay about every "Not paid" registration and corrects the ones that were paid.
2. The list **Just found** opens. Tap **Send pass** for each person: WhatsApp opens with their own private pass link. Press send.
3. Still "Not paid" after this means Razorpay has no payment for that registration. Don't delete rows before checking.

Members work the same way: **Members → Check payments**, then **Send group link**.

This should rarely be needed. If "Check payments" often finds missed payments, the Razorpay webhook is not working: Razorpay Dashboard (Live mode) →
**Webhooks** must point to `https://<project>.supabase.co/functions/v1/membership-payment`, be enabled, have the same secret as `RAZORPAY_WEBHOOK_SECRET`,
and send `payment.captured`, `payment.authorized` and `payment.failed`.

## Part H – Gate staff without an admin login

One-time setup: run `supabase/gate-links.sql` in Supabase (SQL Editor → New query → Run).

1. Admin → **Gate scan** → **Gate staff links**. Type a name ("Gate 1 – Suresh") → **Make link** → **Send on WhatsApp**. Make one link per person.
2. The person opens the link, taps **Start camera**, allows the camera and scans. The page remembers the link on that phone.
3. Phone lost or person left? **Turn off** or **Delete** that link; it stops at once. All links stop by themselves after 28 December 2026.

Staff can only check passes and mark entries. They see the visitor's name and pass number, never mobile numbers, addresses, payments or lists.
If a QR code cannot be read, staff type the pass number and the last 4 digits of the visitor's mobile number.
Scanning needs internet at the gate.

## Part I – Free Expo pass for paid members

One-time setup: run `supabase/member-pass.sql`, then redeploy the `membership-payment` function.

- After paying ₹1,100, a new member sees **Get your free Expo 2026 pass** on the welcome screen.
- For members who joined earlier: Admin → **Members** → **Send free pass** (WhatsApp).
- The pass is the member's own record: it never appears in **Expo passes** or its total. Entries show in **Members**.
- One member, one entry for the whole Expo. **Undo entry** is in **Members**.
