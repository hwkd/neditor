/** Schemes that are safe to put in an `href` we render into the document. */
const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/**
 * `local@domain.tld`, then nothing, or a query or fragment -- `?subject=hi` is
 * how a `mailto:` carries one -- whatever is in it. No path, port or bracket
 * in the address: `user@host/path` and `user@host:8080` are URLs.
 */
const SCHEMELESS_EMAIL =
  /^[^\s@/\\:?#<>]+@[^\s@/\\:?#<>.]+(?:\.[^\s@/\\:?#<>.]+)+(?:[?#][\s\S]*)?$/;

/** Schemes whose URLs can carry a user name and password before the host. */
const AUTHORITY_SCHEMES = new Set(['http:', 'https:']);

/**
 * Normalizes a user-supplied link, or returns null when it is not safe.
 *
 * A link travels with the document, so it can arrive from a paste, an import,
 * or another user. `javascript:` and `data:` hrefs execute when clicked, so
 * anything outside `http:`, `https:`, `mailto:` and `tel:` is rejected
 * rather than escaped.
 */
export function sanitizeUrl(input: string): string | null {
  return sanitize(input, true);
}

/**
 * {@link sanitizeUrl} for a destination read out of content -- a Markdown
 * destination, an HTML `href` -- rather than typed: one with no scheme is a
 * relative reference there, never a host. `[Contributing](CONTRIBUTING.md)`
 * linked to `https://contributing.md/`, a stranger's domain, because a file
 * name passes for a host (`.md`, `.py`, `.zip` are all registrable). It is
 * kept as it was written, a path the page that shows the document resolves:
 * refused, every link between a site's own posts and every picture beside
 * one came in as its Markdown source, and went out escaped. `#…`, `/…`,
 * `//host` and a bare email address are read as {@link sanitizeUrl} reads them.
 */
export function sanitizeReadUrl(input: string): string | null {
  return sanitize(input, false);
}

/** C0 controls and DEL: a browser strips some of them before it looks for a scheme. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/;

/**
 * A relative path (`./a.md`, `../img/b.png`, `docs/c.md`, `?page=2`), or null
 * for what may not be one.
 *
 * It cannot execute as long as no browser finds a scheme in it, so a `:`
 * before the first `/`, `?` or `#` is refused, whatever stands in front of it,
 * and so is a control character: a browser drops a leading one, and
 * `\u0001javascript:…` is a script to it. White space and angle brackets are
 * percent-encoded, as the Markdown writer spells them, so a path reads back as
 * it was written.
 */
function relativePath(path: string): string | null {
  if (CONTROL.test(path) || path.split(/[/?#]/, 1)[0]!.includes(':')) {
    return null;
  }

  const encoded = path.replace(/[<>\s]/g, (char) => encodeURIComponent(char));

  // An address is asked again wherever it is written, and the encoding can make
  // one that reads as an email (`<u@x.test`): a second answer, so no path at all.
  return SCHEMELESS_EMAIL.test(encoded) ? null : encoded;
}

function sanitize(input: string, bareHost: boolean): string | null {
  // TAB, LF and CR are stripped from anywhere in a URL before it is parsed, so
  // a test made on the raw string is a test on something no browser ever sees:
  // `/<TAB>/host` reads as a local path here and opens an authority there.
  const trimmed = input.trim().replaceAll(/[\t\n\r]/g, '');

  if (trimmed.length === 0) {
    return null;
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed);

  // `me@example.com` is an address, not a host: resolved like `example.com`
  // below it became `https://me@example.com/`, a page on example.com with
  // `me` as its user name. Only a token whose address part is nothing but an
  // address -- no `/`, `:`, `<` or backslash before its `?` or `#` -- so
  // `user@host/path` is still a URL and a `<` left over from an unclosed
  // angled destination never reads as one. Whatever follows the `?` or `#`
  // is the mailto's own and is percent-encoded by the URL parser: a query
  // with a space in it, or a fragment, used to fall through to the host test
  // below, which then dropped `me@` as a user name and linked the website.
  if (!hasScheme && SCHEMELESS_EMAIL.test(trimmed)) {
    try {
      return new URL(`mailto:${trimmed}`).href;
    } catch {
      return null;
    }
  }

  // With no scheme this resolves against the page, which is http or https --
  // "special" schemes, where the URL parser folds a backslash into a slash.
  // `/\host` therefore opens an authority exactly the way `//host` does, so the
  // site-relative test has to be made on the folded form or it waves through
  // the very disguise it exists to catch. A scheme is left alone: `new URL`
  // below already applies the right rule for whichever scheme it turns out to
  // be, and mailto: and tel: do not fold at all.
  const relative = hasScheme ? trimmed : trimmed.replaceAll('\\', '/');

  // In-page and site-relative links carry no scheme and cannot execute.
  //
  // `//host/path` is *not* one of them. It carries no scheme either, but the
  // leading `//` opens an authority: it leaves the site while reading as a
  // local path, so it falls through to be resolved and checked like any other
  // absolute destination.
  if (relative.startsWith('#') || (relative.startsWith('/') && !relative.startsWith('//'))) {
    return relative;
  }

  // `./` and `../` begin a path whoever wrote them: no host is a dot.
  if (/^\.{1,2}\//.test(relative)) {
    return relativePath(relative);
  }

  // `example.com` is what people actually type; assume https rather than
  // letting it resolve as a relative path. A protocol-relative `//example.com`
  // is resolved the same way — https is the scheme a browser on an https page
  // would have supplied, and pinning it means the href stored in the document
  // names the site it actually reaches.
  //
  // Only where the token can actually be a host, though. Assuming it always is
  // turned every bare word into a site: `bar` became `https://bar/`, so a typed
  // one resolved to somewhere that does not exist.
  // Any run of two or more leading slashes starts the authority, not just two:
  // a browser reads `///host/x` as `host` too. Folding a backslash can produce
  // exactly that, so the run is collapsed rather than a fixed two dropped.
  const authority = relative.startsWith('//') ? relative.replace(/^\/+/, '') : relative;
  const host = authority.split(/[/?#]/, 1)[0] ?? '';

  // Only typed input gets that assumption (see `sanitizeReadUrl`): read out of
  // content, a scheme-less `name.ext` is a relative path, and `/^…$/` cannot
  // tell `README.md` from `example.md`.
  if (!hasScheme && !bareHost && !relative.startsWith('//')) {
    return relativePath(relative);
  }

  if (!hasScheme && !/^[^.\s]+(\.[^.\s]+)+$/.test(host)) {
    return null;
  }

  const candidate = hasScheme ? trimmed : `https://${authority}`;

  let parsed: URL;

  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (!SAFE_SCHEMES.has(parsed.protocol)) {
    return null;
  }

  // A user name and password are dropped, never kept: no browser sends them
  // from a click any more, and what they still do is disguise the host --
  // `https://google.com@evil.test` reads as Google and opens evil.test. The
  // href names the host the link actually reaches.
  if (AUTHORITY_SCHEMES.has(parsed.protocol) && (parsed.username || parsed.password)) {
    parsed.username = '';
    parsed.password = '';
  }

  return parsed.href;
}

/**
 * The rule for an address given where one, `held`, already stands: typed
 * ({@link sanitizeUrl}), unless it is the path held, whatever its query and
 * fragment. `post.md` handed back, or made `post.md#intro`, is still a path;
 * typed from nothing it is a host.
 */
export function sanitizeRetyped(input: string, held: string | null | undefined): string | null {
  return samePath(input, held) ? sanitizeReadUrl(input) : sanitizeUrl(input);
}

/** {@link sanitizeRetyped} for an image's source. */
export function sanitizeRetypedImage(
  input: string,
  held: string | null | undefined,
): string | null {
  return samePath(input, held) ? sanitizeReadImageUrl(input) : sanitizeImageUrl(input);
}

function samePath(input: string, held: string | null | undefined): boolean {
  const path = (url: string): string => url.trim().split(/[?#]/, 1)[0]!;

  return typeof held === 'string' && path(input) === path(held);
}

/** Image sources may also be inline data, which cannot execute in an `<img>`. */
const SAFE_IMAGE_DATA =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);base64,[a-z0-9+/=\s]+$/i;

/**
 * Normalizes an image source, or returns null when it is not safe.
 *
 * `data:image/svg+xml` is deliberately excluded: an SVG can carry script, and
 * while it stays inert inside an `<img>`, the same string reaching an `<object>`
 * or a new tab would not.
 */
export function sanitizeImageUrl(input: string): string | null {
  return sanitizeImage(input, sanitizeUrl);
}

/**
 * {@link sanitizeImageUrl} for a source read out of content: a scheme-less
 * `logo.png` is a relative path there, as {@link sanitizeReadUrl} reads it,
 * not the host `https://logo.png/`.
 */
export function sanitizeReadImageUrl(input: string): string | null {
  return sanitizeImage(input, sanitizeReadUrl);
}

function sanitizeImage(input: string, link: (input: string) => string | null): string | null {
  const trimmed = input.trim();

  // Line-wrapped base64 is accepted, and unwrapped: the breaks mean nothing to
  // an `<img>`, and a source with whitespace in it has no Markdown spelling.
  if (SAFE_IMAGE_DATA.test(trimmed)) {
    return trimmed.replace(/\s+/g, '');
  }

  const url = link(trimmed);

  if (url === null) {
    return null;
  }

  // mailto: and tel: are valid links but never images.
  return /^(?:mailto|tel):/i.test(url) ? null : url;
}
