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
4. Use the web-app deployment ID recorded in `CLAUDE.md`, and check that `clasp deployments` lists it.
   There are older deployments too, so don't pick one by "not `@HEAD`". If the ID is not listed,
   ask Marco which to use and update `CLAUDE.md` once confirmed.
5. `clasp deploy -i <deploymentId> -d "<one-line summary of the change>"`. This makes a new version
   on the same deployment, so the web-app URL (and `?view=arrivi`) does not change.
6. Tag the deployed commit so there is a known-good point to roll back to:
   - Only if step 2 showed a clean tree and the current commit is already on `origin` (`git status -sb` shows no `ahead`). Otherwise skip the tag and say why: it would not match what was deployed.
   - `git tag deploy-$(date +%Y%m%d-%H%M)` then `git push origin <that tag>`.
   - Never move or overwrite an existing tag. If the name already exists, wait a minute and use a new one.
7. Report the new version number, the commit it came from (`git rev-parse --short HEAD`) and the tag name.

To roll back: `git checkout <tag>`, then run this skill again from that commit.

Never use `clasp deploy` without `-i`: that creates a second deployment with a new URL.
