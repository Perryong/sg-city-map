# Small SG

## Git workflow: auto-ship

When a change is finished and `npm test` passes, ship it without asking:

1. Commit on a feature branch (branch off `main` first if on `main`).
2. Push the branch and open a PR against `main`.
3. Merge the PR (merge commit), then switch back to `main` and pull.

Stop and ask instead if tests fail, the work is half-done, or a commit would include a secret (`.env`, the LTA key).
Deploying to Vercel (`vercel deploy --prod`) still needs an explicit ask.
