/**
 * Markup helpers for `transformer-hover` and `transformer-attributify`.
 *
 * Both transformers read tags with the same scanner.
 * The scanner is not a full parser. Keep the helpers here so both transformers
 * read markup in the same way.
 */

/** Splits a class value into tokens. */
export const splitterRE = /[\s'"`;]+/g

/**
 * Matches one attribute: name plus optional value.
 *
 * An unquoted value stops at the first space. JSX `{...}` values can be cut
 * here. The callers use `scanBracedExpression` to read the full container.
 */
// eslint-disable-next-line regexp/no-super-linear-backtracking
export const attributeRE = /([[?\w\u00A0-\uFFFF-:()#%.\]]+)(?:\s*=\s*('[^']*'|"[^"]*"|\S+))?/g

/** One tag found in the source. */
export interface ElementMatch {
  /** Offset of the opening `<`. */
  index: number
  /** The whole tag, from `<` to `>`. */
  text: string
  /** Attribute segment: first attribute to the last one before `/>`. */
  attrSeg: string
  /** Offset of `attrSeg` inside `text`. */
  attrOffset: number
}

const TAG_NAME_CHAR = /[\w:.$-]/
const WORD_CHAR = /\w/
const SPACE_CHAR = /\s/

/**
 * Finds tags with at least one attribute.
 *
 * This replaces the old element regex. The regex backtracked on every tag and
 * ran in quadratic time on large files. The scan is linear.
 *
 * The rules match the old regex:
 * - A tag starts with `<` plus a word character.
 * - The tag name ends at the first whitespace.
 * - The attribute segment ends at the first `>` outside double quotes.
 * - A tag without an attribute is not a match.
 * - `ignoreTagPrefixes` skips tags like `UniIcon` and `uni-icon`.
 */
export function matchElements(code: string, ignoreTagPrefixes: string[] = []): ElementMatch[] {
  const matches: ElementMatch[] = []
  const ignored: string[] = []
  for (const prefix of ignoreTagPrefixes) {
    const base = prefix.toLowerCase()
    ignored.push(base.charAt(0).toUpperCase() + base.slice(1), `${base}-`)
  }

  let pos = 0
  while (pos < code.length) {
    pos = code.indexOf('<', pos)
    if (pos === -1)
      break
    let i = pos + 1
    if (!WORD_CHAR.test(code[i] ?? '')) {
      pos++
      continue
    }
    if (ignored.some(prefix => code.startsWith(prefix, i))) {
      pos++
      continue
    }
    i++
    while (i < code.length && TAG_NAME_CHAR.test(code[i]!))
      i++
    if (!SPACE_CHAR.test(code[i] ?? '')) {
      pos++
      continue
    }
    const attrOffset = i + 1 - pos
    i = pos + attrOffset
    let inQuote = false
    while (i < code.length) {
      const ch = code[i]
      if (ch === '"')
        inQuote = !inQuote
      else if (ch === '>' && !inQuote)
        break
      i++
    }
    if (i >= code.length)
      break
    const selfClosing = code[i - 1] === '/'
    matches.push({
      index: pos,
      text: code.slice(pos, i + 1),
      attrSeg: code.slice(pos + attrOffset, selfClosing
        ? i - 1
        : i),
      attrOffset,
    })
    pos = i + 1
  }
  return matches
}

/**
 * Skips one quoted value: `'...'`, `"..."` or `` `...` ``.
 * @returns the index after the closing quote, or `null` when the quote does
 * not close before `end`
 */
function skipQuoted(seg: string, quoteStart: number, end: number): number | null {
  const quote = seg[quoteStart]
  for (let i = quoteStart + 1; i < end; i++) {
    if (seg[i] === '\\') {
      i++
      continue
    }
    if (seg[i] === quote)
      return i + 1
  }
  return null
}

/**
 * Reads one balanced `{...}` expression.
 *
 * The scan skips quoted text, so braces inside a string do not change the
 * depth. A template literal counts as one quoted value. An interpolation
 * inside it is not parsed.
 *
 * @returns the expression with braces, or `null` when the braces do not
 * balance before `end`
 */
export function scanBracedExpression(seg: string, braceStart: number, end: number): string | null {
  if (seg[braceStart] !== '{')
    return null
  let depth = 0
  for (let i = braceStart; i < end; i++) {
    const ch = seg[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      const after = skipQuoted(seg, i, end)
      if (after === null)
        return null
      i = after - 1
      continue
    }
    if (ch === '{') {
      depth++
    }
    else if (ch === '}') {
      depth--
      if (depth === 0)
        return seg.slice(braceStart, i + 1)
    }
  }
  return null
}

/** One pending edit to a tag match: replace `[start, end)` with `replacement`. */
export interface AttrEdit { start: number, end: number, replacement: string }

/**
 * Folds repeated whitespace between attributes into one space.
 *
 * Quoted values and balanced `{...}` expressions keep their bytes. The
 * trailing run is dropped, so a removed attribute leaves no orphan space
 * before `>` or `/>`.
 */
export function collapseTagSpacing(tag: string): string {
  let collapsed = ''
  let runStart = -1
  const flushRun = (): void => {
    if (runStart !== -1) {
      collapsed += ' '
      runStart = -1
    }
  }
  for (let i = 0; i < tag.length; i++) {
    const ch = tag[i]!
    if (ch === '\'' || ch === '"') {
      flushRun()
      const close = tag.indexOf(ch, i + 1)
      collapsed += tag.slice(i, close === -1
        ? tag.length
        : close + 1)
      i = close === -1
        ? tag.length - 1
        : close
      continue
    }
    if (ch === '{') {
      flushRun()
      const close = scanBracedExpression(tag, i, tag.length)
      if (close) {
        collapsed += close
        i += close.length - 1
        continue
      }
    }
    if (/\s/.test(ch)) {
      if (runStart === -1)
        runStart = i
    }
    else {
      flushRun()
      collapsed += ch
    }
  }
  return collapsed.replace(/(["'}])\s+(>)$/, '$1$2')
}
