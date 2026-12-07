import type { Variant } from '@unocss/core'
import type { Theme } from '@unocss/preset-wind3'
import type { PresetAppletOptions } from './types'

/**
 * 上游 variantSpaceAndDivide 的小程序替代实现。
 *
 * 上游 variant 生成相邻兄弟选择器 `>:not([hidden])~:not([hidden])`。
 * 小程序 wxss 解析不了。所以逐个列出内置组件。
 * `space-x-*` / `space-y-*` / `divide-*` 会改成明确的目标元素列表。
 * 默认是四个常用组件：`view`、`button`、`text`、`image`。
 * 生成的选择器类似 `${input}>view+view,${input}>view+button,...`。
 */
export function variantSpaceAndDivide(options: PresetAppletOptions): Variant<Theme>[] {
  const betweenElements = options?.betweenElements ?? ['view', 'button', 'text', 'image']

  return [
    (matcher) => {
      // `_*` 工具类是内部占位符。跳过。
      if (matcher.startsWith('_'))
        return

      if (/space-[xy]-.+$/.test(matcher) || /divide-/.test(matcher)) {
        return {
          matcher,
          selector: (input) => {
            // 展开成所有 (el + siblingEl) 组合。
            // 这样无论子元素是哪个内置组件，间距都能生效。
            const selectors = betweenElements.map((el) => {
              const res: string[] = []
              betweenElements.forEach((e) => {
                res.push(`${input}>${el}+${e}`)
              })
              return res.join(',')
            })
            return selectors.join(',')
          },
        }
      }
    },
  ]
}

/**
 * 为小程序展开 `*:` 通配变体。
 *
 * 小程序没有 `>` 通配选择器的写法。
 * 所以 `*:foo` 改成列出内置组件，例如 `>view,>button,>text,>image`。
 * 输出里不会出现 `page` 或 `*`。
 */
export function variantWildcard(options: PresetAppletOptions): Variant<Theme>[] {
  const wildcardElements = options?.wildcardElements ?? ['view', 'button', 'text', 'image']

  return [
    (matcher, ctx) => {
      if (matcher.startsWith('_'))
        return

      // 必须锚定开头，并自己消费 `*` 和分隔符。
      // 旧实现用不锚定的 `\*:` 匹配，`bg-[url(*:x)]` 和 `content-['*:']` 会被误判成通配变体。
      // 不消费前缀时，上游的 `*` 变体还会再处理一次，末尾会多出 `> *`。
      for (const separator of ctx.generator.config.separators) {
        if (!matcher.startsWith(`*${separator}`))
          continue
        return {
          matcher: matcher.slice(separator.length + 1),
          selector: input => wildcardElements.map(el => `${input}>${el}`).join(','),
        }
      }
    },
  ]
}
