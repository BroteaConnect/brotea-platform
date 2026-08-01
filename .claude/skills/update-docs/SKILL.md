---
name: update-docs
description: Updates a project's documentation after a feature is merged — repo /docs, the documents table, and a notice to the topic. Use right after a feature PR is merged or a deploy completes.
---

# Update docs after merge

## Precondition
The feature's PR is merged (verify with gh; never assume). If not merged,
report and stop.

## Steps
1. Launch the `documenter` subagent with: the merged diff, the feature's
   analysis package, and the repo's /docs directory.
2. It updates /docs (feature description, changed endpoints/models,
   usage) in English, editing existing pages before adding new ones.
3. Commit on a worktree branch `docs/<feature>` and open a PR
   (`gh pr create --fill --base main`) — docs follow the same
   no-direct-main rule as code.
4. Upsert the affected rows in the documents table (path, title,
   summary, feature_id).

## Output
- Update features: status='deployed' only if the deploy skill already
  reported success; otherwise leave status untouched.
- Insert event docs.updated with the list of changed pages in payload.
- Notify the project's topic (telegram skill), in Spanish: what was
  documented and where to read it.

## Never
- Never document unmerged or speculative behavior.
- Never edit README/docs of other projects in the same run.
