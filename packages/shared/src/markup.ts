/**
 * Markup helpers for `transformer-hover` and `transformer-attributify`.
 *
 * Both transformers use a regular expression to find tags. The expression is
 * not a full parser. Keep the helpers in one place so both transformers read
 * markup in the same way.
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

/**
 * Builds the element pattern.
 *
 * Capture group 1 must be the attribute segment: from the first attribute
 * after the tag name to the last attribute before the closing `/?>`. The
 * callers use this contract to map attribute offsets back to the full match.
 */
export function createElementRE(ignoreTagPrefixes: string[] = []): RegExp {
  if (!ignoreTagPrefixes.length)
    // eslint-disable-next-line regexp/no-super-linear-backtracking, regexp/no-dupe-disjunctions
    return /<\w(?=.*>)[\w:.$-]*\s(((".*?>?.*?")|.*?)*?)\/?>/gs

  const patterns = ignoreTagPrefixes.flatMap((prefix) => {
    const baseLower = prefix.toLowerCase()
    const capitalized = baseLower.charAt(0).toUpperCase() + baseLower.slice(1)
    const hyphenated = `${baseLower}-`
    return [capitalized, hyphenated]
  })
  const ignorePattern = `(?!${patterns.join('|')})`
  return new RegExp(`<${ignorePattern}\\w(?=.*>)[\\w:.$-]*\\s(((".*?>?.*?")|.*?)*?)\\/?>`, 'gs')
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
      collapsed += tag.slice(i, close === -1 ? tag.length : close + 1)
      i = close === -1 ? tag.length - 1 : close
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
