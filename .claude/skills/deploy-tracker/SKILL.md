---
name: deploy-tracker
description: Push the Ultrasuoni tracker Apps Script with clasp and redeploy the existing web-app deployment so the URL stays the same.
disable-model-invocation: true
---

# Deploy the Ultrasuoni tracker

Run from the repo root. Stop at the first failure and show it.

1. `node --test` must pass.
2. `git status --short`: if there are uncommitted changes, list them and ask whether to deploy anyway.
3. `clasp push`. The trigger runs the latest *pushed* code from this moment.
4. Find the web-app deployment: `clasp deployments`. Use the one that is not `@HEAD`.
   If there is more than one, ask which. Remember the ID in `CLAUDE.md` once Marco confirms it.
5. `clasp deploy -i <deploymentId> -d "<one-line summary of the change>"`. This makes a new version
   on the same deployment, so the web-app URL (and `?view=arrivi`) does not change.
6. Report the new version number and the commit it came from (`git rev-parse --short HEAD`).

Never use `clasp deploy` without `-i`: that creates a second deployment with a new URL.
