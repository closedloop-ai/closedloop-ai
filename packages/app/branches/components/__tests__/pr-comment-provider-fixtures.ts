export const CODEX_REVIEW_SUMMARY_BODY = `<!-- codex-pull-request-review-summary -->
<!-- codex-review-state:v1 {"code_review":{"commit_sha":"c67123ebe0b9543684dc7ffe2ea0b1e6fca11b09","has_any_findings":true,"has_unresolved_findings":true,"status":"failed"},"security_review":{"commit_sha":null,"has_any_findings":null,"has_unresolved_findings":null,"status":null}} -->

## Codex Review Summary

This comment shows the latest Codex review activity on this pull request.

| Review | Status | Commit | Review trigger |
| --- | --- | --- | --- |
| 📝 **Code Review** | ⚠️ **Failed** <relative-time datetime="2026-10-16T19:01:51.032680Z">2026-10-16T19:01:51.032680Z</relative-time> | \`c67123e\` | PR opened |



<details> <summary>ℹ️ About Codex in GitHub</summary>
<br/>

[Your team has set up Codex to review pull requests in this repo](https://chatgpt.com/codex/cloud/settings/general). Reviews are triggered when you
- Open a pull request for review
- Mark a draft as ready
- Comment "@codex review" or "@codex security review".

Codex reacts with 👀 while any review is running, comments if it has suggestions, and reacts with 👍 once all reviews finish with no findings.

</details>
`;

export const VERCEL_DEPLOYMENTS_BODY = `[vc]: #qB9J3w/fH/NsOzLliqOtLCB9cRTvG3Lnj0gID7NtYjo=:eyJpc01vbm9yZXBvIjp0cnVlfQ==
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated (UTC) |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/closed-loop/api-stage"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_au8&teamId=team_GJL&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [api-stage](https://vercel.com/closed-loop/api-stage) | ![Ready](https://vercel.com/static/status/ready.svg) [Ready](https://vercel.com/closed-loop/api-stage/AEoceG1) |  | Aug 13, 2026 8:38pm |

<details><summary>3 Skipped Deployments</summary>

| Project | Deployment | Actions | Updated (UTC) |
| :--- | :----- | :------ | :------ |
| <a href="https://vercel.com/closed-loop/web-stage"><sup><img src="https://vercel.com/api/www/avatar?projectId=prj_oSl&teamId=team_GJL&s=32" width="16" height="16" align="middle" alt="" /></sup></a> [web-stage](https://vercel.com/closed-loop/web-stage) | ![Skipped](https://vercel.com/static/status/canceled.svg) [Skipped](https://vercel.com/closed-loop/web-stage/7CYcaCm) |  | Aug 13, 2026 8:38pm |
</details>

<a href="https://vercel.com/vercel-agent/request-review?owner=closedloop-ai&repo=closedloop-ai&pr=4972" rel="noreferrer"><picture><source media="(prefers-color-scheme: dark)" srcset="https://agents-vade-review.vercel.sh/request-review-dark.svg"><source media="(prefers-color-scheme: light)" srcset="https://agents-vade-review.vercel.sh/request-review-light.svg"><img src="https://agents-vade-review.vercel.sh/request-review-light.svg" alt="Request Review"></picture></a>
`;
