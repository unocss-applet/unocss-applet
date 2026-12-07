// 名称固定，便于检查构建产物。
// 不同符号不能共用别名，例如 `/` 和 `.`。
const appletCharNames: Record<string, string> = {
  '.': 'dot',
  ':': 'colon',
  '%': 'percent',
  '!': 'exclamation',
  '#': 'hash',
  '(': 'lparen',
  ')': 'rparen',
  '[': 'lbracket',
  ']': 'rbracket',
  '/': 'slash',
  ',': 'comma',
  '$': 'dollar',
  '{': 'lbrace',
  '}': 'rbrace',
  '@': 'at',
  '+': 'plus',
  '^': 'caret',
  '&': 'ampersand',
  '<': 'lt',
  '>': 'gt',
  '\'': 'apostrophe',
  '\\': 'backslash',
  '"': 'quote',
  '?': 'question',
  '*': 'asterisk',
  '=': 'equals',
  '~': 'tilde',
  '`': 'backtick',
  '|': 'pipe',
  ';': 'semicolon',
}

/** 自定义字符没有固定名称。把字符码的十六进制数位映射为 a–p。结果只含英文字母。 */
export function encodeAppletChar(char: string): string {
  const name = Object.hasOwn(appletCharNames, char)
    ? appletCharNames[char]
    : `unicode${Array.from(char, c => c.codePointAt(0)!.toString(16).replace(/[\da-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)))).join('z')}`
  return `_${name}_`
}

/**
 * 按 uni-app-x 的类名白名单编码。
 * 只保留 `A-Za-z0-9_-`。其余字符都编码。
 * @param value - 要编码的字符串
 * @returns 编码后的字符串
 */
export function encodeStrictClass(value: string): string {
  let output = ''
  for (const char of value) {
    output += /^[\w-]$/.test(char)
      ? char
      : encodeAppletChar(char)
  }
  return output
}

/**
 * 把非空格的非 ASCII 字符编码成字符码。
 *
 * 每个码点之间用 `z` 分隔。
 * 没有分隔符时，不同长度的码点序列可能拼出同一个数字串。
 * `z` 不是数字。所以分段没有歧义。
 *
 * @param str - 要编码的字符串
 * @example
 * ```ts
 * encodeNonSpaceLatin('你好') // '20320z22909'
 * ```
 * @returns 编码后的字符串
 */
export function encodeNonSpaceLatin(str: string): string {
  // eslint-disable-next-line regexp/prefer-w, regexp/no-obscure-range
  const regex = /[^A-Z0-9!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~\\ ]+/gi

  if (!regex.test(str))
    return str

  return str.replace(regex, match => Array.from(match, char => char.codePointAt(0)!).join('z'))
}
