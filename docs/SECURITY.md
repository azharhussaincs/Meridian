# Security

This describes controls that exist and are tested. It is not a compliance statement. HIPAA, GDPR, MDR and similar regimes
need organisational controls and independent assessment that have not been done.

## In place

| Area | Control |
|---|---|
| Passwords | Argon2id. Unknown accounts and wrong passwords get the same answer |
| Demonstration administrator | `admin` / `admin` exists for the isolated class demonstration only and **must be changed before any other use**. New accounts need 12 characters. System Settings warns while the published password is in use, and the production configuration rejects `DEMO_ADMIN_PASSWORD` |
| Changing a password | Needs the current password and signs out every other session |
| Sessions | 15-minute access token, kept in memory. Refresh token in an httpOnly, SameSite=Strict cookie and replaced on each use. Reuse of an old one ends the session, except within 20 seconds, which allows for an interrupted page reload. Without "Remember me" the cookie ends with the browser and the session after 12 hours |
| Access | Role permissions on every route. Clinicians and nurses reach only their own patients; anyone else's returns "not found" |
| Rate limits | Per account and per address in Redis. Sign-in is refused if Redis is down |
| Uploads | 10 MB, four types checked by content, random stored names, always downloaded rather than displayed |
| Prompt injection | Instruction-like text removed from passages; passages marked as data; output restricted to a schema; statements checked against sources. The model has no tools and no access to other patients |
| External AI | Patient text goes to a hosted provider only when `ALLOW_EXTERNAL_LLM=true` |
| Audit | Sign-ins and failed sign-ins, opening a patient, document or assessment, downloads, changes, AI use and administration, with a request number. Searches, lists and attempts to open records outside a user's access are in the request log only |
| Logs | No patient data or tokens. The error webhook gets the error type and request number only |
| Model files | SHA-256 checked before loading |
| Browser | Content Security Policy, no framing, no referrer |
| Containers | Unprivileged users, all capabilities dropped, only the web port published, on this computer only |

## Not in place

Needed before any real data could be considered:

- TLS. Put a TLS proxy in front, and set `COOKIE_SECURE=true` and `ENVIRONMENT=production`.
- Multi-factor or single sign-on.
- Encryption at rest for the database and uploads.
- Malware scanning of uploads.
- Tamper-proof audit storage, and retention and deletion rules.
- Backups with tested restores.
- An independent penetration test.

Injection filtering reduces risk but cannot catch every attack. The limits on what the model can see and output are the
main protection.
