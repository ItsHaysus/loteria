# Repository workflow

- Before starting any new repository work, switch to `master`, fetch `origin`, and fast-forward local `master` to the latest `origin/master`. Do not overwrite or discard a dirty working tree to do this.
- Create a focused work branch only after local `master` is current.
- After implementation, run the relevant checks, stage only the changes within scope, and wait for the user to review and approve the staged diff before committing.
- After the user approves the staged changes, create a scoped commit. Ask for separate confirmation before opening a new pull request against `master`.
- If the branch already has an open pull request, push the commit to that branch after the user approves the staged changes. That approval also authorizes the push.
- After successfully creating or updating a requested pull request, switch the local checkout back to `master` and fast-forward it from `origin/master` when possible.
- Do not push directly to `master` or merge a pull request unless the user explicitly requests it.
- For an explicitly requested PR completion, use the `Complete pull request` GitHub Actions workflow. It validates the open, mergeable PR and passing checks, approves it, merges it with squash, and deletes the head branch.

## Asset generation with a local LLM

Whenever Lotería needs new assets generated with a local LLM, SSH into the CachyOS PC at `192.168.1.123`. Use Ollama on that machine to download the model appropriate for the asset and run generation there. Save the generated assets in the Lotería repository on the CachyOS PC.
