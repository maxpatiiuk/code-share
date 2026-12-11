# GitHub Activity

Report your GitHub contributions and activity since the last the the report was
generated.

Supports combining activity from both github.com and enterprise:

Before running, create and update your repositories ignore list:

```sh
cp ignoredRepos.ts.sample ignoredRepos.ts
```

Running:

```sh
node javascript/projects/github-activity/index.ts github-enterprise.com github.com | pbcopy
```
