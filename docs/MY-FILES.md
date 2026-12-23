# My Files: setup and how it works

My Files shows two places together: files stored in LifeOS, and your Google Drive. Each file has a badge that
says where it is. Drive files stay in Drive unless you choose "Copy into LifeOS".

LifeOS storage works without any setup. Google Drive, a storage bucket and virus scanning are optional.
All settings below go in `.env`, which must never be committed or shared. Restart the server after a change.

## 1. Google Drive

You need a free Google Cloud project of your own. LifeOS never asks for your Google password; you sign in on Google's page.

1. Create the encryption key. In the project folder run `npm run setup`. If `.env` exists, this adds
   `TOKEN_ENCRYPTION_KEY` when it is missing and changes nothing else.
2. Open <https://console.cloud.google.com/>, sign in with the Google account whose Drive you want to use, and create a project.
3. Under **APIs & Services > Library**, find **Google Drive API** and choose **Enable**.
4. Open **Google Auth Platform** and fill in the app name and your contact email. For the audience (user type), see the table below.
5. Under **Data Access**, add these two scopes:
   - `https://www.googleapis.com/auth/drive.readonly` (view and download)
   - `https://www.googleapis.com/auth/drive` (used only if you later choose "Allow changes")
6. Under **Clients**, create an OAuth client of type **Web application**. Add the **Authorized redirect URIs** you use. They must match exactly:
   - Development: `http://localhost:5173/files/drive/connect`
   - Production: `https://<your address>/files/drive/connect`
7. Put the client's values in `.env`:

   ```
   GOOGLE_CLIENT_ID=<client ID>
   GOOGLE_CLIENT_SECRET=<client secret>
   ```

   `GOOGLE_REDIRECT_URI` can stay empty. It is then the first address in `CLIENT_ORIGINS` followed by `/files/drive/connect`.
8. Restart the server, open **My Files > Settings** and choose **Connect Google Drive**.

| User type | What it means here |
|---|---|
| **Personal** (recommended if offered) | Only the account that made the project can connect. No verification, warning screen or weekly expiry. The choice can't be changed later |
| External, "Testing" | Works for the test users you list, but Google ends the connection every 7 days |
| External, "In production" | No weekly expiry. Google shows an "unverified app" warning that you have to pass |
| Internal | Google Workspace accounts of one organisation only. An administrator may have to allow the app |

Google changes these screens now and then, so names may differ slightly.

**Permissions.** LifeOS first asks to view and download only. Renaming, moving, starring, copying and deleting in Drive need
**Allow changes** in My Files settings, which asks Google again.

**If something goes wrong**

| Message | Cause |
|---|---|
| `redirect_uri_mismatch` at Google | The redirect URI in step 6 differs from the one LifeOS uses, even by `http`/`https` or a slash |
| `org_internal` or `client_user_mismatch` at Google | You signed in with an account the user type doesn't allow |
| "Needs reconnecting" in LifeOS | Access was removed at Google, or 7 days passed in "Testing". Choose Reconnect |
| "The Google Drive API is not turned on" | Enable it (step 3), then wait a few minutes |

**Disconnecting** deletes the saved access from LifeOS and asks Google to end it. Files are not touched. You can also remove
LifeOS at <https://myaccount.google.com/permissions>.

## 2. Where LifeOS files are kept

File contents are never put in MongoDB; it holds only names, sizes, folders, tags and similar details.

**Local disk (default).** `FILES_STORAGE=local` keeps contents in `STORAGE_DIR`. Nothing to pay for or set up.

**A private bucket.** Cloudflare R2, Amazon S3, Backblaze B2 and MinIO speak the same protocol. For R2:

1. In the Cloudflare dashboard open **R2**, create a bucket, and leave public access **off**.
2. Create an R2 API token with **Object Read & Write**, limited to that bucket.
3. Set in `.env`:

   ```
   FILES_STORAGE=s3
   S3_ENDPOINT=https://<account ID>.r2.cloudflarestorage.com
   S3_REGION=auto
   S3_BUCKET=<bucket name>
   S3_ACCESS_KEY_ID=<access key ID>
   S3_SECRET_ACCESS_KEY=<secret access key>
   ```

MinIO usually also needs `S3_FORCE_PATH_STYLE=true`. After switching, new files go to the bucket and earlier files stay
readable from where they were saved, so keep both `STORAGE_DIR` and the bucket settings.

**Limits.** `FILES_MAX_MB` is the largest single file (50, at most 200). `FILES_QUOTA_MB` limits the total (0 is no limit).
`MAX_UPLOAD_MB` still applies to Smart Upload and to files attached directly in forms.
A reverse proxy must allow bodies slightly above `FILES_MAX_MB`; Nginx: `client_max_body_size 60m;`.

**Virus scanning.** Set `CLAMAV_HOST` (and `CLAMAV_PORT`, normally 3310) to a ClamAV daemon. Once set, a file that can't be
scanned is refused. Without it files are still checked by content, but not scanned for viruses.

## 3. Safety

- Every file is sent through the signed-in API, after checking its owner. There are no public or signed links.
- The type is checked from the content, not only the name. Downloads can't run scripts in LifeOS.
- Google's refresh token is encrypted (AES-256-GCM) with `TOKEN_ENCRYPTION_KEY`, and never sent to the browser.
- **LifeOS does not encrypt file contents itself.** R2 and S3 encrypt what they store. With local storage, turn on disk encryption
  (BitLocker on Windows, LUKS on Linux) on the server.
- Backups need the database **and** the files: `STORAGE_DIR`, the bucket, or both. Keep a copy of `.env` somewhere safe.
  Losing `TOKEN_ENCRYPTION_KEY` only means connecting Google Drive again.

## 4. How it behaves

- **Folders, categories, tags and descriptions** belong to LifeOS files. Google Drive keeps its own folders.
- **Trash.** LifeOS files stay in the trash, and use space, until you restore or permanently delete them. A file still attached
  to a record can't be permanently deleted. Google Drive has a separate trash, which Google empties after 30 days.
- **Attachments.** "From My Files" in any form links to the stored file; no copy is made. A linked Drive file
  can't be opened from LifeOS while Drive is disconnected.
- **Previews.** Pictures and PDFs are shown as they are. Word, Excel and PowerPoint (`docx`, `xlsx`, `pptx`) show their text only.
  Old formats (`doc`, `xls`, `ppt`) and ZIP can be downloaded.
- **Google Docs, Sheets and Slides** are downloaded as Office files or PDF. Google limits this to 10 MB.
- **Drive search** matches the beginning of words in a name. That is how Google's search works.
- **Smart Upload** reads a stored PDF or picture only when you ask, and saves nothing until you have reviewed it.
