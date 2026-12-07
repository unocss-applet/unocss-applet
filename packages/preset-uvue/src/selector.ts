import { encodeStrictClass } from '../../shared/src'

// uni-app-x App 的 class 选择器只接受 A-Z、a-z、0-9、_、-。
// 本文件使用白名单。黑名单会漏字符。
const ALLOWED_CLASS_CHAR = /^[\w-]$/
// App 平台只支持 prefers-color-scheme 媒体查询。蒸汽模式需要 HBuilderX 5.25+。
const COLOR_SCHEME_MEDIA = /^@media\s+(?:not\s+)?\(\s*prefers-color-scheme\s*:\s*(?:dark|light)\s*\)$/

// 按未转义的逗号切分。UnoCSS 把类名里的逗号转义成 `\,`。这种逗号不是分组分隔符。
function splitSelector(selector: string): string[] {
  const parts: string[] = []
  const chars = Array.from(selector)
  let current = ''
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '\\') {
      current += chars[i] + (chars[i + 1] ?? '')
      i++
      continue
    }
    if (chars[i] === ',') {
      parts.push(current)
      current = ''
      continue
    }
    current += chars[i]
  }
  parts.push(current)
  return parts
}

function isClassSelector(part: string): boolean {
  if (part === 'page')
    return true
  const chars = Array.from(part)
  let i = 0
  while (i < chars.length) {
    if (chars[i] !== '.')
      return false
    i++
    let size = 0
    while (i < chars.length && chars[i] !== '.') {
      if (chars[i] === '\\') {
        if (i + 1 >= chars.length)
          return false
        i += 2
        size++
        continue
      }
      // 原始非 ASCII 字符是类名内容。编码后可用。
      // 原始标点、空格和组合符不是类名内容。
      if (!ALLOWED_CLASS_CHAR.test(chars[i]) && !(chars[i].codePointAt(0)! > 0x7F))
        return false
      i++
      size++
    }
    if (!size)
      return false
  }
  return true
}

/**
 * 只允许 `page`、`.class`、`.a.b` 和用逗号分隔的以上形式。
 * 拒绝关系选择器、伪类、伪元素、属性选择器和通配符。
 */
export function isValidUvueSelector(selector: string): boolean {
  if (!selector)
    return false
  return splitSelector(selector).every((part) => {
    const value = part.trim()
    return !!value && isClassSelector(value)
  })
}

/**
 * parent 只能是由 `$$` 分隔的 prefers-color-scheme 媒体查询。
 * `.dark` 作用域会生成后代选择器。App 不支持这种选择器。直接拒绝。
 */
export function isValidUvueParent(parent: string | undefined): boolean {
  if (!parent)
    return true
  return parent.split(' $$ ').every((part) => {
    const value = part.trim()
    return !value || COLOR_SCHEME_MEDIA.test(value)
  })
}

/**
 * 把选择器里的类名编码成 App 可用的字符。
 * 编码规则与 transformerApplet({ strict: true }) 一致。
 * 转义字符先还原。非 ASCII 字符按字符编码。
 * `.` 和 `,` 等选择器语法保持原样。
 */
export function encodeUvueSelector(selector: string): string {
  return splitSelector(selector).map((part) => {
    const value = part.trim()
    if (value === 'page')
      return 'page'
    const chars = Array.from(value)
    let output = ''
    let index = 0
    while (index < chars.length && chars[index] !== '.')
      output += chars[index++]
    while (index < chars.length) {
      output += '.'
      index++
      let name = ''
      while (index < chars.length && chars[index] !== '.') {
        if (chars[index] === '\\') {
          name += chars[index + 1] ?? ''
          index += 2
        }
        else {
          name += chars[index]
          index++
        }
      }
      output += encodeStrictClass(name)
    }
    return output
  }).join(',')
}
