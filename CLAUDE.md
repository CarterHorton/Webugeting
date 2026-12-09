# Project notes for Claude

- Product questions and the defaults chosen are tracked in `QUESTIONS.md`. Check it before changing product behavior, and add new open questions there.
- Business rules belong in `shared/` (pure, used by browser and Worker) or `worker/src/services/` (Durable Object logic over `EncryptedStore`). Keep `worker/src/durable.ts` a thin adapter. DO methods return `RpcResult` via `capture()`; the Worker calls `unwrap()`.
- Offload work to the browser when the data is already visible to the user (`web/src/lib/stats.ts`), but the Worker re-validates everything.
- Never write plaintext to Durable Object storage. Always go through `EncryptedStore`. Storage key names must not contain sensitive data.
- **Bug fixes: write a failing test first, confirm it fails, then fix the root cause.** Never leave "this was already here" comments.
- **Commits are atomic and in order:** one logical change per commit, named for what it does (e.g. "Add Google sign-in with Arctic"), committed in the order it was built. The first commit bundles everything built before git history began, so it can't be split.
- Before finishing: `npm run lint`, `npm run typecheck`, `npm test`, `npx vite build`. For Worker or route changes, also run the e2e smoke test (`docs/CI.md`).
- On Windows, stopping `wrangler dev` from a background task can leave `workerd.exe` holding port 8787. Check `netstat -ano | findstr :8787` if requests behave strangely.
