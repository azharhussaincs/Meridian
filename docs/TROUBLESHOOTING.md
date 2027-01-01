# Troubleshooting

| Problem | Cause and fix |
|---|---|
| Startup error naming `JWT_SECRET` | It must have at least 32 characters. `.env.example` shows how to generate one |
| "Port is already allocated" | Change `POSTGRES_PORT`, `REDIS_PORT` or `FRONTEND_PORT`. For the first two also change `DATABASE_URL` or `REDIS_URL`; for the last, `CORS_ORIGINS` |
| Signing in works but reloading signs you out | The address in the browser is not in `CORS_ORIGINS` (`localhost` and `127.0.0.1` differ), or `COOKIE_SECURE=true` without HTTPS |
| "Too many requests" | Wait a minute. Sign-in allows 10 tries a minute per account |
| Sign-in fails although the password is right | Redis may be down; sign-in is refused without it. Check `/health/ready` |
| Password authentication failed for PostgreSQL | The password was changed after the volume was created. Change it in the database too |
| Documents stay at "Extracting text", written answers never arrive | The worker is not running. Run `./start.sh` again (or `./start.sh --docker`) |
| Answers are only excerpts | No language model was reachable. The notice under the answer gives the reason |
| Written answers take minutes | Normal for a local model without a GPU. Use a smaller `OLLAMA_MODEL` or a hosted provider |
| "The active model's file failed its integrity check" | A model file changed after training. Train again, or activate another version |
| First backend start tries to download a model | The embedding model (about 90 MB). Offline, set `EMBEDDING_PROVIDER=hashing`; search quality is lower |
| An assessment is refused | The patient has no recent vital signs. No score is invented; record vital signs first |
| No password reset email | Without `SMTP_HOST`, development mode writes the link to the backend log |
| Browser tests cannot find Chrome | Run `npx playwright install chromium`, then set `PLAYWRIGHT_CHANNEL=chromium` |

Each error message includes a request number. Search the backend log for it, in `logs/backend.log` in local mode, or in Docker mode:

```bash
docker compose --profile app logs backend | grep REQUEST_NUMBER
```
