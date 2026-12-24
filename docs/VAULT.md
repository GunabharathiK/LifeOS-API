# Password & Secrets Vault

Website passwords, bank details with ATM PINs, private notes, Wi-Fi passwords and other secrets, behind a master
password of their own. Everything is encrypted in the browser. The server and MongoDB only ever hold encrypted blobs.

## Keys

```
master password ─Argon2id─> base key ─HKDF─> proof ──────────> server (keeps only its SHA-256 hash)
                                     └HKDF─> wrapping keys ─> open the two vault keys below
recovery key (160 random bits) ─HKDF─> its own proof and wrapping keys for the same two keys
fingerprint ─passkey PRF─> 256-bit secret ─HKDF─> its own proof and a wrapping key for the vault key only

vault key (random 256 bits) ─HKDF + new salt─> AES-256-GCM key for one version of one record
PIN key   (random 256 bits) ─HKDF + new salt─> AES-256-GCM key for one ATM PIN
```

| Question | Answer |
|---|---|
| Libraries | Argon2id from `@noble/hashes`; AES-GCM, HKDF and randomness from the browser's Web Crypto. No home-made cryptography |
| Argon2id settings | 64 MiB, 1 lane, 3 to 10 passes (about a second on the device that sets the password), 32-byte salt. Anything weaker is refused by the browser and the server, so a tampered server can't ask for a weak key |
| Per record | A new 32-byte salt and 12-byte nonce on every save. Record type and id are authenticated, so a blob moved to another record doesn't open. Contents are padded to hide their exact length |
| What the server learns | Kind of record, favourite, dates, size in 256-byte steps. Titles, usernames and category names are encrypted too |
| ATM PINs | Encrypted with the PIN key, which an unlocked vault doesn't hold. Typing the master password again fetches it for one operation. A PIN hides after 20 seconds and can't be copied |
| Fingerprint unlock | Off until turned on with the master password. After a fingerprint or face check, the device's passkey gives the browser a secret (WebAuthn PRF). It is never sent or stored; the server keeps a hash of its proof and the wrapped vault key |
| Changing the master password | Wraps the same vault keys again, so records stay as they are. Every other session is locked, and fingerprint unlock must be turned on again |
| Forgotten master password | The recovery key, if you made one. Otherwise only *Erase vault*, which needs the LifeOS password and deletes everything. There is no other way in |

## Locking

An unlocked vault is a key and decrypted records in the memory of one tab. They are dropped when you press **Lock vault**
(all tabs), after 1 to 60 minutes without activity (5 by default), on leaving the vault, on reload and on closing the tab.
The server ends the session too, or after 12 hours. LifeOS sign-in alone never opens the vault,
even when it was done with a fingerprint.

After five wrong attempts the vault refuses to answer for 30 seconds, doubling up to 15 minutes. The count is in the
database, so a restart doesn't reset it.

## Filling a login from a screenshot

*Add password* can read the username, email and password from a picture that you choose, drop or paste. The reading (Tesseract)
happens in the browser: the picture and its text are never uploaded, cached or logged. The reader's program and language file
come from LifeOS, not from another site. Only the reader's own worker file may run WebAssembly, and it can connect only to
the LifeOS server; the policy of the page itself is unchanged (`src/app/app.js`).

Reading is not perfect, above all with small text and look-alike characters, so the form asks for a comparison and saves nothing by itself.
**From Smart Upload.** Smart Upload stores files on the server, readable, so it looks at each picture in the browser first
(`isLoginPicture`). One that shows a username and password is not uploaded: it is kept in memory for up to 10 minutes
(`handoff.js`), the vault asks for the master password, and the form opens filled in. "Read it with Smart Upload" sends it back if
the guess was wrong. If the check fails or misses a login, the picture is uploaded as before; the review page then offers
*Move to the vault*, which deletes the uploaded copy after the login is saved (a copy kept in My Files stays). PDFs, uploads
in My Files, and uploads opened for one category (`/upload?as=…`) are not checked first.

## Files

```
src/modules/vault/        module, routes, schemas (encrypted blobs only), service, model
LifeOS-UI/src/modules/vault/
  vault-context.jsx              the unlocked session: unlock, lock, save, back up, restore
  types.js                       fields, details and search text of each kind of record
  lib/crypto.js, kdf.js          keys and encryption; kdf-worker.js keeps the page responsive
  index.js, handoff.js           what Smart Upload uses: is this a login, and pass it on
  lib/read-login.js              reads a login screenshot: login-text.js finds the fields, one-or-l.js tells 1 from l
  lib/backup.js, generator.js, strength.js, clipboard.js
  components/, pages/
```

The vault has no `search` or `dashboard` hook, so nothing from it appears elsewhere in LifeOS. It doesn't use React Query,
whose caches would keep decrypted values after a lock. Never pass decrypted values to `useAction` or `useGet`.

## Database

A **blob** is `{ v, salt, iv, ct }` in base64. Every document also has `userId`, `createdAt` and `updatedAt`.

| Collection | Fields |
|---|---|
| `vault_settings` (one per user) | `master: { kdf, proofHash, keys: { vault, pin } }`, `recovery: { proofHash, keys } \| null`, `devices: [{ credentialId, name, salt, proofHash, key }]`, `autoLockMinutes`, `failedAttempts`, `blockedUntil`, `sessions: [{ tokenHash, expiresAt }]` |
| `vault_records` | `type`, `payload` (blob), `favorite`, `revision`, `lastAccessedAt` |
| `vault_categories` | `payload` (blob) |
| `vault_audit_logs` | `event`, `recordType`, `recordId`, `reason`, `count` |

## API

Under `/api/vault`. All need a LifeOS sign-in. Those marked **V** also need the `X-Vault-Token` of an unlocked vault, and
answer 423 without it. `proof` is the derived value above, never the password.

| Request | Purpose |
|---|---|
| `GET /` | Whether a vault exists, key settings, auto-lock |
| `POST /setup` | Create the vault |
| `POST /unlock` | `{ proof, credentialId? }`; returns a token and the wrapped vault key |
| `POST /verify` | `{ method: master\|recovery, proof }`; returns both wrapped keys |
| `PUT /master` | `{ method, proof, master }`; new master password |
| `POST /erase` | `{ password }`, the LifeOS password |
| `POST /lock` **V** | `{ reason }` |
| `PATCH /settings` **V**, `PUT /recovery` **V** | Auto-lock; new or removed recovery key |
| `GET`, `POST /records` **V** | All encrypted records and categories; add one |
| `PUT`, `DELETE /records/:id` **V** | Replace the blob (`revision` must match, else 409); delete |
| `PUT /records/:id/favorite` **V**, `POST /records/:id/access` **V** | Metadata |
| `POST /categories`, `PUT`, `DELETE /categories/:id` **V** | Custom categories |
| `POST /backup` **V**, `POST /restore` **V** | Encrypted backup; add re-encrypted records |
| `PUT /devices` **V**, `DELETE /devices` **V** | Turn fingerprint unlock on (`{ proof, device }`) or off (`{ credentialId }`) for one device |
| `GET /audit` **V** | Activity |

## Backups

*Security & backup → Download backup* saves one encrypted file. It opens with the master password you had when you made it.
To restore on a new installation, set up a vault, then choose *Restore backup*. Each record is checked, decrypted and
encrypted again in the browser. The recovery key doesn't open a backup. `mongodump` and Atlas backups also contain the vault, encrypted.

## Limits to know about

- **The server delivers the code.** Someone who controls the LifeOS server or its deployment could send a changed page that
  steals the master password when you type it. The same goes for harmful browser extensions and malware on the device.
- **Fingerprint unlock is as strong as the phone's screen lock.** Phones accept their PIN or pattern in place of a fingerprint, so
  someone who knows it can open the vault on that phone. A passkey that the phone syncs is also as safe as that account.
- **Memory can't be wiped for certain.** Keys are held as non-extractable and references are dropped on lock, but JavaScript
  strings stay in memory until the browser reuses it.
- **The clipboard** is emptied after 30 seconds, or when the page next has focus. Clipboard history (Windows key + V) and
  synced clipboards keep their own copy. Turn those off if you copy passwords.
- **The browser may offer to save the master password.** Decline.
- **An old backup still opens with its old master password.** Delete old backups after changing a password you think was seen.
- **A database thief can guess offline** without the attempt limit. Argon2id makes each guess slow; a strong master password does the rest.
- **Someone who can change the database** can delete records or put back an older version of one. They can't read or forge contents.
- **ATM PINs** are safest not stored at all. UPI PINs have no field, on purpose.
- The code has automated tests but has not had an outside security audit.
