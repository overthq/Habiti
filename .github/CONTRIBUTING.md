# Contribution Guidelines

`develop` is the default branch. `main` is production, and every push to it deploys.

## Features

Branch from `develop`, open a PR into `develop`, and squash merge it. The PR title and body become the commit message.

## Releases

Open a PR from `develop` into `main` and merge it with a merge commit:

```bash
gh pr create --base main --head develop
```

Mobile apps ship over the air unless native code or the app version changed. To force a new native build, bump `version` in that app's `package.json`. Updates only reach installs whose native fingerprint matches.

## Deploys

`.github/workflows/deploy.yml` deploys each target whose files changed since its last successful deploy, which the target's GitHub environment records (`production-api`, `production-web`, `production-admin`). The API deploys first, and the web apps wait for it. A failed deploy is retried by the next push to `main`. To redeploy everything, run the workflow by hand with "force":

```bash
gh workflow run deploy.yml --ref main -f force=true
```

PRs that touch the web app get a preview URL in a comment.

## Hotfixes

Send fixes through `develop` when it can be released. Otherwise:

1. Branch `hotfix/<name>` from `main`, open a PR into `main`, and merge it with a merge commit.
2. Branch from `develop`, cherry-pick the fix, and squash merge it into `develop`, so the next release keeps it.

## Stacked PRs

Use [`gh stack`](https://github.github.com/gh-stack/) (`gh extension install github/gh-stack`), which needs a recent `gh`.

```bash
gh stack init first-branch     # Bottom of the stack, based on develop
gh stack add second-branch     # Commit on the branch below first
gh stack submit                # Push and open the PRs
gh stack merge 123 --squash    # Merge up to and including #123
gh stack sync                  # Rebase and push whatever is left
```

Keep stacks linear: update them with `gh stack sync`, because merging `develop` into a stacked branch blocks the stack from merging. On a conflict, run `gh stack rebase` and then `gh stack push`.
