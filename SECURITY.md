# Security policy

## Supported versions

Security fixes go into the latest release. Older releases are not patched: upgrade to the latest one.

## Reporting a vulnerability

Do not open a public issue for a security problem.

Report it privately through GitHub: on the repository page, open **Security**, then **Report a vulnerability**
(https://github.com/LEO-Branding/marryfolio/security/advisories/new). Include the version, what an attacker can do, and the steps
or a proof of concept.

Reports are answered on a best-effort basis. If the report is confirmed, a fix is prepared in private, released, and
the advisory is published with credit to you unless you ask otherwise. Please give the fix a reasonable time before you
publish details yourself.

## Scope

In scope: this repository's code, its Docker image and the install guide's reference setup. Out of scope: findings
that need a server operator's own credentials or shell access, missing rate limits on a deployment whose reverse
proxy does not set the client address the install guide describes, and reports from automated scanners without a
working attack.
