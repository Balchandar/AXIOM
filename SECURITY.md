# Security policy

Thank you for helping to keep AXIOM and its users safe.

## Supported versions

AXIOM has no releases yet. Fixes are made on the `main` branch only. The project has had no external security review and is not ready for production.

## Report a vulnerability

**Please do not describe a vulnerability in a public issue or pull request.**

Report it privately: open the repository's [Security tab](https://github.com/Balchandar/AXIOM/security) and choose **Report a vulnerability**. If that button is not available, open an issue that says only that you would like to report a security problem privately, and we will arrange a way to talk.

Please include, where you can:

- what an attacker could do
- a small `.axm` file or steps that show it
- the commit you tested, and the browser or Node version

This project has one maintainer, so we cannot promise a response time. We will keep you informed, agree with you when to publish details, and credit you if you wish.

## What counts

Examples of problems we would like to hear about:

- a compiled application running script or markup that came from data
- a compiled application contacting an origin it did not declare
- a way to weaken the generated Content Security Policy from `.axm` source
- the compiler, or a structured edit, reading or writing files it should not
- the development server being reachable from another machine

These are usually not vulnerabilities in AXIOM:

- a problem in the server that an application talks to
- hosting settings outside the compiled files
- an `.axm` program that does something unwanted using only what it openly declares

If you are not sure, please report it privately anyway.
