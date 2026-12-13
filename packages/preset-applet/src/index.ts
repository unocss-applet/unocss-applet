import type { Preset } from '@unocss/core'
import type { PresetWind3Options } from '@unocss/preset-wind3'
import type { PresetWind4Options } from '@unocss/preset-wind4'
import type { PresetAppletOptions } from './types'
import { definePreset, escapeSelector, toArray } from '@unocss/core'
import { presetWind3 as internalPresetWind3 } from '@unocss/preset-wind3'
import { presetWind4 as internalPresetWind4 } from '@unocss/preset-wind4'
import { encodeAppletChar, encodeNonSpaceLatin, UNSUPPORTED_CHARS } from '../../shared/src'
import { transformerApplet } from './transformers'
import { variantSpaceAndDivide, variantWildcard } from './variants'

export * from './types'

const svgDataUrlRE = /\burl\(\s*"data:image\/svg\+xml;utf8,[^"]*"\s*\)/gi

export function presetApplet(options: PresetAppletOptions = {}): Preset<object> {
  options.preset = options.preset ?? 'wind3'
  const unsupportedChars = [
    ...UNSUPPORTED_CHARS,
    ...(options.unsupportedChars ?? []),
  ]
  // postprocess 拿到的 selector 已被 UnoCSS 转义一次，例如 `.` 变成 `\.`。
  // 构建匹配正则时要再转义一次。
  // 只转义一次时，正则匹配到的是字面反斜杠，不是原始字符。
  const escapedChars = new Map(unsupportedChars.map(char => [
    escapeSelector(char),
    encodeAppletChar(char),
  ]))
  const escapedUnsupportedChars = [
    ...escapedChars.keys(),
  ].map(char => escapeSelector(char))
  const charTestReg = new RegExp(`${escapedUnsupportedChars.join('|')}`)
  const charReplaceReg = new RegExp(charTestReg, 'g')

  function replaceUnsupportedChars(str: string): string {
    if (charTestReg.test(str))
      str = str.replace(charReplaceReg, char => escapedChars.get(char)!)
    return str
  }

  // questionMark 规则把单独的 `?`（还有 `where`）当作工具类。
  // 小程序 wxss 写不出它需要的 `:where` 类选择器。
  // UnoCSS 默认 extractor 还会把三元表达式（`true ? 1 : 0`）拆成 token。
  // `?` 进入 matched 后，transformerApplet 会把它改成 `_a_`，脚本就被改坏（#108）。
  // 这里按 pattern 删除，不用 pop()。
  // pop() 依赖 questionMark 是数组最后一项。上游追加规则时 pop() 会漏删，#108 会回来。
  // @see https://github.com/unocss/unocss/blob/main/packages-presets/preset-mini/src/_rules/question-mark.ts
  const isQuestionMarkRule = (rule: unknown): boolean => {
    const pattern = Array.isArray(rule)
      ? rule[0]
      : rule
    return pattern instanceof RegExp && pattern.source === '^(where|\\?)$'
  }

  return definePreset((presetOptions: PresetWind3Options | PresetWind4Options = {}) => {
    // 不修改调用方传入的对象；下游可能复用同一份配置。
    presetOptions = { ...options.presetOptions }
    presetOptions.dark = presetOptions.dark ?? 'class'
    presetOptions.attributifyPseudo = presetOptions.attributifyPseudo ?? false
    presetOptions.preflight = presetOptions.preflight ?? true
    presetOptions.variablePrefix = presetOptions.variablePrefix ?? 'un-'

    let preset

    if (options.preset === 'wind3') {
      preset = internalPresetWind3({ ...(presetOptions as PresetWind3Options) })
      // 删掉 questionMark 规则。原因见上面 isQuestionMarkRule 的注释。
      preset.rules = preset.rules?.filter(rule => !isQuestionMarkRule(rule))
      // 替换内置的 variantSpaceAndDivide。
      // 上游 variant 生成相邻兄弟选择器 `>:not([hidden])~:not([hidden])`。
      // 小程序 wxss 解析不了。这里改成明确的元素列表，例如 `> view + view`。
      // 同时注入 wildcard variant。
      //
      // 下标是硬编码的。wind3 的 variants() 前两项是 placeholderModifier 和
      // variantSpaceAndDivide。66.14.0 仍然如此。
      // 上游在它前面插入新 variant 时，这里会换错对象。
      // 这时 `test/assets/output/preset-wind3-targets.css` 里 `space-x-*` 的 `>view+view`
      // 会立刻对不上。
      preset.variants?.splice(1, 1, ...variantSpaceAndDivide(options), ...variantWildcard(options))
      // 小程序写不出 `*` 选择器。只覆盖默认根选择器。
      // 保留上游 preflight 的 variablePrefix / on-demand 逻辑。
      preset.theme = {
        ...preset.theme,
        preflightRoot: preset.theme?.preflightRoot ?? [':not(not),::before,::after', '::backdrop'],
      }
    }
    else if (options.preset === 'wind4') {
      // 小程序写不出通配选择器。
      // wind4 的 property preflight 默认 selector 是 `*, ::before, ::after, ::backdrop`。
      // 这里把 `*` 换成 `:not(not)`，与 wind3 的 #99 修复一致。
      // 同时合并用户的 preflights。用户的 `reset: false` / `theme` 配置不会丢。
      // @see https://github.com/unocss-applet/unocss-applet/issues/99
      const wind4Options = presetOptions as PresetWind4Options
      const userProperty = wind4Options.preflights?.property
      wind4Options.preflights = {
        ...wind4Options.preflights,
        // 用户明确写了 `property: false` 就不动。保留关闭能力。
        ...(userProperty === false
          ? { property: false }
          : {
              property: {
                ...(typeof userProperty === 'object'
                  ? userProperty
                  : {}),
                selector: ':not(not), ::before, ::after, ::backdrop',
              },
            }),
      }

      preset = internalPresetWind4({ ...wind4Options })

      // 删掉 questionMark 规则。原因和 wind3 一样。
      // @see https://github.com/unocss/unocss/blob/main/packages-presets/preset-wind4/src/rules/question-mark.ts
      preset.rules = preset.rules?.filter(rule => !isQuestionMarkRule(rule))
      // wind4 自带 reset/theme/property preflights（trackedTheme/trackedProperties）。
      // 保持原样。用 wind3 风格的 preflight 覆盖会丢掉它们。
    }

    return {
      ...preset,
      name: 'unocss-preset-applet',
      // postprocess 把生成的 selector 改成小程序可用的形式。
      // 1. 不支持字符（`.`、`:`、`[` 等）按英文名称编码。避免不同标点共用别名。
      // 2. 非 ASCII 字符（如中文）编码成字符码。小程序类名只接受 `[A-Za-z0-9_-]`。
      // 它在 UnoCSS 解析规则之后运行。wind3/wind4 的所有选择器都会被处理。
      //
      // wind3 把复杂 variant 生成扁平复合 selector。
      // 例：`.group[data-state=open] .group-data-\[state\=open\]\:font-bold`。
      // 所以只处理 util.selector 就够了。
      //
      // wind4 会重构成嵌套形式。原始类名进入 util.parent，util.selector 变成相对主体。
      // 不处理 parent 时，外层类名会留着 `\:` `\[` `\=` `\]`。小程序 wxss 引用不到。
      // parent 里的 at-rule（`@media`、`@supports`）自带 `:` / `(` / `)`。
      // 这些是查询语法，不是类名。双重转义的正则只匹配带反斜杠的形式，不会误伤。
      //
      // 上游 preset 也带 postprocess。wind4 用它处理 important 和 variablePrefix。
      // 直接覆盖会让这两个选项静默失效。所以先保留上游的，再追加 applet 的编码。
      postprocess: [
        ...toArray(preset?.postprocess),
        (util) => {
          if (util.selector) {
            util.selector = replaceUnsupportedChars(util.selector)
            util.selector = encodeNonSpaceLatin(util.selector)
          }
          if (util.parent) {
            util.parent = replaceUnsupportedChars(util.parent)
            util.parent = encodeNonSpaceLatin(util.parent)
          }
          // WXSS（尤其是 iOS 微信）无法渲染 Iconify 3.1.8 新编码的 SVG URL。
          // 只还原 presetIcons 所用的双引号 URL 中的冒号和斜杠，保留其他转义。
          // @see https://github.com/unocss-applet/unocss-applet/issues/118
          util.entries = util.entries.map((entry) => {
            const [property, value, ...rest] = entry
            if (typeof value !== 'string')
              return entry
            const compatibleValue = value.replace(svgDataUrlRE, url => url.replace(/%3a/gi, ':').replace(/%2f/gi, '/'))
            return compatibleValue === value
              ? entry
              : [property, compatibleValue, ...rest]
          })
          return util
        },
      ],
      configResolved(config) {
        // 自动注册 source-code transformer。用户只加这个 preset 就行。
        // transformer 把源码里含不支持字符的 token 改成小程序安全类名。
        // 它同时注册 shortcut，指回原始工具类。
        if (!config.transformers)
          config.transformers = []
        // 用户可能已手动加了 transformer。同名只注册一次。
        if (!config.transformers.some(transformer => transformer.name === 'transformer-applet'))
          config.transformers.push(transformerApplet(options))
      },
    }
  },
  )
}

export default presetApplet

export { transformerApplet }
