// uni-app-x App 不解析颜色函数里的 CSS 变量。
// 示例：`rgb(255 255 255 / var(--un-bg-opacity))`。
// 本文件把同名 util 里的 `--un-*-opacity` 内联成数值。
// 本文件也把现代空格/斜杠语法改成 `rgba(r, g, b, a)` 或 `hsla(h, s, l, a)`。

const OPACITY_VAR = /var\(--un-([\w-]+)-opacity(?:\s*,\s*([^)\s][^)]*))?\)/g
const RGB_ALPHA = /\brgba?\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+%?)\s*\/\s*([^)\s][^)]*)\)/g
const RGB = /\brgb\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+%?)\s*\)/g
const HSL_ALPHA = /\bhsla?\(\s*([\d.]+(?:deg)?)\s+([\d.]+%?)\s+([\d.]+%?)\s*\/\s*([^)\s][^)]*)\)/g
const HSL = /\bhsl\(\s*([\d.]+(?:deg)?)\s+([\d.]+%?)\s+([\d.]+%?)\s*\)/g

/**
 * 把现代颜色函数语法改成 App 支持的旧语法。
 * 已是逗号语法的值不变。
 */
export function normalizeColorSyntax(value: string): string {
  return value
    .replace(RGB_ALPHA, 'rgba($1, $2, $3, $4)')
    .replace(RGB, 'rgb($1, $2, $3)')
    .replace(HSL_ALPHA, 'hsla($1, $2, $3, $4)')
    .replace(HSL, 'hsl($1, $2, $3)')
}

/**
 * 先内联 `--un-*-opacity`，再规范颜色语法。
 * 规则没有定义变量时使用 fallback。
 * 两者都没有时使用 CSS 默认值 1。
 */
export function normalizeColorValue(value: string, opacity: Map<string, string>): string {
  if (opacity.size)
    value = value.replace(OPACITY_VAR, (_, name, fallback) => opacity.get(`--un-${name}-opacity`) ?? fallback ?? '1')
  return normalizeColorSyntax(value)
}
