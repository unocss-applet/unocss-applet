import type { Preset, UtilObject } from '@unocss/core'
import type { PresetWind3Options } from '@unocss/preset-wind3'
import { transformerApplet } from '@unocss-applet/preset-applet'
import { transformerHover } from '@unocss-applet/transformer-hover'
import { toArray } from '@unocss/core'
import { presetRemToPx } from '@unocss/preset-rem-to-px'
import { presetWind3 } from '@unocss/preset-wind3'
import { normalizeColorSyntax, normalizeColorValue } from './color'
import { encodeUvueSelector, isValidUvueParent, isValidUvueSelector } from './selector'

export interface PresetUvueOptions extends PresetWind3Options {
  /**
   * 把 rem 转成 px。uni-app-x App 只支持 px 和 rpx。
   * 传 `false` 关闭转换。
   * @default true
   */
  remToPx?: boolean | { baseFontSize?: number }

  /**
   * 丢弃不支持的选择器时输出警告。
   * @default true
   */
  warnUnsupported?: boolean

  /**
   * preflight 的根选择器。
   * uni-app-x App 只允许 page 选择器或 class 选择器。
   * @default ['page']
   */
  preflightRoot?: string | string[]

  /**
   * 内联 `--un-*-opacity`。把现代颜色语法改成 `rgba()` 或 `hsla()`。
   * @default true
   */
  normalizeColors?: boolean
}

/**
 * uni-app-x 蒸汽模式（App 平台）的 UnoCSS 预设。
 *
 * 规则：
 * - 只包 wind3。wind4 使用 `color-mix`、`@property`、`@supports`。App 不支持这些。
 * - 只保留 class 选择器和 `prefers-color-scheme` 媒体查询。
 *   其他规则在 postprocess 丢弃。
 * - 自动注册 strict 模式的 `transformerApplet`。它改写 `.uvue` 里的非法类名。
 */
export function presetUvue(options: PresetUvueOptions = {}): Preset<object> {
  const {
    remToPx = true,
    warnUnsupported = true,
    preflightRoot = ['page'],
    normalizeColors = true,
    ...wind3Options
  } = options

  wind3Options.dark = wind3Options.dark ?? 'media'
  wind3Options.attributifyPseudo = wind3Options.attributifyPseudo ?? false

  const wind3 = presetWind3(wind3Options)
  const rem = remToPx === false
    ? undefined
    : presetRemToPx(typeof remToPx === 'object'
        ? remToPx
        : {})

  // preflight 里的颜色也要规范化。
  const preflights = normalizeColors
    ? wind3.preflights?.map(preflight => ({
        ...preflight,
        getCSS: async (...args: Parameters<typeof preflight.getCSS>) => {
          const css = await preflight.getCSS(...args)
          return css == null
            ? css
            : normalizeColorSyntax(css)
        },
      }))
    : wind3.preflights

  const warned = new Set<string>()
  const uvuePostprocess = (util: UtilObject): UtilObject | UtilObject[] => {
    if (!isValidUvueSelector(util.selector) || !isValidUvueParent(util.parent)) {
      if (warnUnsupported) {
        const selector = `${util.selector}${util.parent
          ? ` ${util.parent}`
          : ''}`
        if (!warned.has(selector)) {
          warned.add(selector)
          console.warn(`[unocss-preset-uvue] 丢弃不支持的选择器：${selector}。uni-app-x App 只支持 class 选择器和 prefers-color-scheme 媒体查询。`)
        }
      }
      return []
    }
    util.selector = encodeUvueSelector(util.selector)

    if (normalizeColors) {
      const opacity = new Map<string, string>()
      for (const [property, value] of util.entries) {
        if (typeof property === 'string' && property.startsWith('--un-') && property.endsWith('-opacity') && value != null)
          opacity.set(property, String(value))
      }
      for (const entry of util.entries) {
        if (typeof entry[1] === 'string')
          entry[1] = normalizeColorValue(entry[1], opacity)
      }
      util.entries = util.entries.filter(([property]) => !(typeof property === 'string' && opacity.has(property)))
      if (!util.entries.length)
        return []
    }

    return util
  }

  return {
    ...wind3,
    name: 'unocss-preset-uvue',
    // wind3 不读取 options.theme。preflight 的根只能在 preset theme 上覆盖。
    theme: { ...wind3.theme, preflightRoot },
    preflights,
    postprocess: [
      ...toArray(wind3.postprocess),
      ...toArray(rem?.postprocess),
      uvuePostprocess,
    ],
    // `@unocss/vite` 和 `@unocss/cli` 只读用户的 `content.pipeline.include`。
    // 预设无法加入这个列表。用户要按 README 把 `.uvue` 加进去。
    configResolved(config) {
      if (!config.transformers)
        config.transformers = []
      // 顺序不能反。hover 先把 `hover:` 搬进 `hover-class`。applet 再改写字面量。
      if (!config.transformers.some(transformer => transformer.name === 'transformer-hover'))
        config.transformers.push(transformerHover({ strict: true }))
      if (!config.transformers.some(transformer => transformer.name === 'transformer-applet'))
        config.transformers.push(transformerApplet({ strict: true }))
    },
  }
}

export default presetUvue
export { encodeUvueSelector, isValidUvueParent, isValidUvueSelector } from './selector'
