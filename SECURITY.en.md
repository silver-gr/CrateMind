[Ελληνικά](SECURITY.md) · **English**

# Security

*Please report a security issue privately through GitHub (Security tab › «Report a vulnerability»), not in a public issue.*

## How to report a security issue

Do not open a public issue. Use GitHub's private reporting: the «Security» tab › «Report a vulnerability» (<https://github.com/silver-gr/CrateMind/security/advisories/new>). Include:

- the version (in «Σχετικά με το CrateMind» (About CrateMind)) and the system (macOS or Windows, and which version),
- the steps that show the problem,
- what someone who exploits it can do.

CrateMind is made by one person. You will get an answer as quickly as possible, with no guaranteed response time. A fix ships as a new release, and the report is made public after that release is out.

## Which versions get fixes

Only the latest release (the one marked «Latest» on the releases page). On Windows the new release arrives by itself; on the Mac you download the new DMG.

## What counts as a security issue

- A web page or another application on your computer that can read or change your collection through CrateMind.
- Anything that makes CrateMind delete an audio file, or move it or write to it without you asking.
- A leak of the AI provider's API key.
- An update or install package that did not come from this repository.

What the app sends off your computer, and when: [docs/PRIVACY.en.md](docs/PRIVACY.en.md).
