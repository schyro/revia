# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub instead: on this repository's **Security** tab, choose **Report a vulnerability** ([direct link](https://github.com/schyro/revia/security/advisories/new)). Only the maintainers can see the report.

A useful report says:

- which part is affected (desktop app, relay, or the relay's `/setup` page),
- the Revia version (**Settings → About**) or the relay commit you deployed,
- how to reproduce it, and what an attacker could gain.

Revia is maintained by a small team in its spare time. Reports are answered on a best-effort basis; you will hear back once the report has been looked at, and again when a fix is released. Please give us a reasonable time to fix the problem before you disclose it.

## Supported versions

| Part | Supported |
| --- | --- |
| Desktop app | The latest release. Installed apps update themselves. |
| Relay | The latest commit on `main`. |

Fixes to the relay do not reach existing deployments on their own. A relay created with the Deploy to Cloudflare button lives in its own repository: pull the change from this repository and deploy again. The security advisory for a relay fix says when that is needed.

## Scope

In scope:

- The desktop app, including how it stores and sends the GitHub token.
- The relay: sign-in tickets, access checks for teamspace documents, the `/setup` page, and the hourly GitHub backup.

Out of scope:

- Weak or leaked secrets in your own deployment (`SETUP_PASSWORD`, the GitHub App private key, `TICKET_SECRET`).
- Problems in Cloudflare, GitHub or other third-party services themselves; please report those to the vendor.
- Anyone with write access to a teamspace's repository changing that teamspace's data. Repository access is Revia's access model.
