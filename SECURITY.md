# Security policy

## Supported versions

Security fixes go into the latest release of `@neditor/core` on npm, the version `npm view @neditor/core version` answers. Earlier versions get no fixes of their own: the fix is to upgrade.

## Reporting a vulnerability

Report it privately. On the repository's **Security** tab, choose **Report a vulnerability**.

If that button is not shown, open an issue that says only that you have a security report to make, with no detail of it, and a maintainer will open a private channel with you.

Do not put the vulnerability itself in a public issue or a pull request. Both can be read by anyone before a fix is released.

Include:

- the input that shows it, as small as you can make it: the pasted or dropped HTML, the Markdown, or the stored document;
- the browser and its version;
- how the editor is mounted (in the page, in a shadow root or in an iframe), and whether it is read-only;
- the version of `@neditor/core`, what happened, and what you expected.

## Scope

- **Untrusted:** pasted and dropped content, and a stored document handed to `createEditor`, `setDocument`, `blocksFromHtml` or `blocksFromMarkdown`, with everything inside it (text, link and image URLs, TeX).
- **In scope:** such content running script in the host page, loading or opening something the reader did not ask for, leaving foreign markup in the page, coming out of `blocksToHtml`, `richTextToHtml`, `toMarkdown` or a copy as live markup, or freezing the tab.
- **Trusted:** the host page's own code and the options it passes. That includes its `renderMath` function, whose returned string is inserted as HTML: a renderer that returns unsafe markup is the host's to fix.
