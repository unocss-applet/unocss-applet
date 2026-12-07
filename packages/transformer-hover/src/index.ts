import type { SourceCodeTransformer } from '@unocss/core'
import type { AttrEdit } from '../../shared/src'
import type { TransformerHoverOptions } from './types'
import MagicString from 'magic-string'
import { attributeRE, collapseTagSpacing, encodeAppletChar, encodeNonSpaceLatin, encodeStrictClass, matchElements, scanBracedExpression, splitterRE, UNSUPPORTED_CHARS } from '../../shared/src'

export * from './types'

/**
 * 把 `hover:xxx` 工具类搬进原生 `hover-class` 属性。
 *
 * 小程序 wxss 不支持 `:hover` 伪类。UnoCSS 生成的 `hover:xxx` 在运行时会被丢弃。
 * 原生 `view` / `button` 组件用字符串 `hover-class` 表示按压态。
 *
 * 本 transformer 从静态 `class` / `className` 搬走 `hover:` 工具类。
 * 搬移时去掉 `hover:` 前缀。属性本身已表示按压态。
 *
 * 搬走的 token 也要别名化。规则与 `presetApplet` 的 postprocess 相同。
 * 然后注册 shortcut。这样运行时类名和生成的 CSS 选择器一致。
 * 不别名化时，`hover:bg-red/50` 搬出去仍是 `bg-red/50`。
 * CSS 侧是 `.bg-red_slash_50`。wxss 引用不到，按压态会静默失效。
 *
 * `hover-class` 只接受字符串（微信/支付宝官方文档）。
 * 输出永远是单个空格拼接的字符串，不会是数组。
 * 也永不输出空值。`hover-class="none"` 是关闭按压效果的保留值。
 * 空值可能与框架默认值撞车。
 *
 * 适用范围：`.uvue`（uni-app-x 蒸汽模式）、`.vue`（uni-app / Taro-vue）、
 * `.jsx` / `.tsx`（Taro React）。
 * 标记扫描的边界与 `transformer-attributify` 相同。完整清单见它的文件头注释。
 * 注意：JSX 表达式容器里的任何 `>` 都会被当成标签结束。
 * 元素只匹配到那个 `>` 为止，然后被静默跳过。
 *
 * 搬移条件：去掉开头的 `!` 和 `hover:` 后，剩余部分必须满足两条：
 * 1. 是真实的 UnoCSS 工具类。
 * 2. 没有其他变体限定。判定方式：`[...]` 外没有顶层 `:`。
 *
 * 会搬移：`hover:bg-red`、`!hover:bg-red`、`hover:bg-[url(http://x)]`、`hover:bg-red/50`。
 * 不会搬移：`hover:dark:bg-red`、`hover:focus:bg-red`、`hover:peer-focus:bg-red`、
 * `dark:hover:bg-red`。hover-class 表达不了这些条件。
 * 搬移后，开头的 `!` 会加回剩余部分。
 *
 * 不处理的情况：
 * - 带其他变体的 `hover:`。变体在哪一侧都不处理。token 留在 `class` 里。
 * - 动态表达式里的 `hover:` token，例如 `:class="[cond ? 'hover:a' : 'hover:b']"`。
 *   正则无法可靠读取 JS 表达式里的字符串字面量。请手写 `hover-class`。
 * - 不是工具类的 `hover:` token。token 留在 `class` 里。
 */
// 标记扫描由 `shared/src/markup.ts` 实现。契约见该文件。

/**
 * 判断 body 里是否有顶层 `:`。顶层指不在任意值 `[...]` 里。
 *
 * 纯工具类没有顶层 `:`。例如 `bg-red`、`bg-[url(http://x)]`、
 * `content-['a:b']`、`w-[calc(100%-1px)]`、`bg-red/50`。
 * 任何变体都有顶层 `:`。例如 `dark:`、`focus:`、`active:`、`peer-focus:`、`md:`。
 * hover-class 表达不了这些条件。所以这些 token 必须留在 `class` 里。
 *
 * 这个判定比看选择器形状可靠。
 * 伪类变体（`focus:`、`active:`）编译后是单个复合选择器。
 * 它没有空白，也没有 `@media` 父级。按形状判断会误判成纯工具类。
 * body 里的顶层冒号才是变体标志。
 */
function hasVariantSeparator(body: string): boolean {
  let depth = 0
  for (const ch of body) {
    if (ch === '[')
      depth++
    else if (ch === ']')
      depth = Math.max(0, depth - 1)
    else if (ch === ':' && depth === 0)
      return true
  }
  return false
}

export function transformerHover(options: TransformerHoverOptions = {}): SourceCodeTransformer {
  // 别名化用的替换正则。字符表是 UNSUPPORTED_CHARS，与 presetApplet 的 postprocess 相同。
  // 这样搬进 hover-class 的别名与 CSS 选择器一致。
  // 本包暂无 unsupportedChars 选项。presetApplet 将来重定义字符表时，两侧要同步。
  const escapedUnsupportedChars = UNSUPPORTED_CHARS.map(char => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const charReplaceReg = new RegExp(`[${escapedUnsupportedChars.join('')}]`, 'g')
  return {
    name: 'transformer-hover',
    enforce: 'pre',
    async transform(s, id, { uno, tokens: unoTokens }) {
      if (!/\.(?:uvue|vue|[jt]sx)$/.test(id))
        return

      const isJsx = /\.(?:j|t)sx$/.test(id)
      const classAttrName = options.classAttributeName ?? (isJsx ? 'className' : 'class')
      // Vue 用 kebab-case 的 `hover-class`；JSX 用 camelCase 的 `hoverClass`。动态绑定的
      // 写法分别是 `:hover-class`（Vue）和 `hoverClass={expr}`（JSX）。
      const hoverAttrName = options.hoverAttributeName ?? (isJsx ? 'hoverClass' : 'hover-class')

      const code = new MagicString(s.toString())
      const shortcutNames = new Set(uno.config.shortcuts.map(([name]) => name))

      // UTS 脚本不是支持的源码。
      // 正则无法可靠区分脚本里的 HTML 字符串。
      // 所以先记下 UTS 脚本块的范围。匹配元素时跳过。
      // Applet transformer 用 AST 做同样的事。
      const utsScriptRanges: Array<[number, number]> = []
      if (/\.(?:uvue|vue)$/.test(id)) {
        for (const match of code.original.matchAll(/<script\b[^>]*>/gi)) {
          if (!/\blang\s*=\s*["']uts["']/i.test(match[0]))
            continue
          const end = code.original.toLowerCase().indexOf('</script>', match.index! + match[0].length)
          if (end >= 0)
            utsScriptRanges.push([match.index!, end + '</script>'.length])
        }
      }
      const isInsideUtsScript = (pos: number): boolean =>
        utsScriptRanges.some(([start, end]) => pos >= start && pos < end)

      // 回写条件用 code.hasChanged()，不用“是否发过 overwrite”的标志。
      // 某个改写可能恰好产出原文。这时整文件 overwrite 是 no-op 编辑。
      // MagicString 会把全文件记成已编辑 chunk，但 hasChanged() 仍是 false。
      // 下游 transformerApplet 按原文偏移 overwrite 时就会抛
      // `cannot split a chunk that has already been edited`。attributify 的修复同理。
      for (const eleMatch of matchElements(code.original)) {
        const start = eleMatch.index
        if (isInsideUtsScript(start))
          continue
        let matchStrTemp = eleMatch.text
        const attrSeg = eleMatch.attrSeg
        // attrSeg 在标签里的偏移。第一个空白是标签名和属性的分界。
        // 扫描器已经处理了制表符和换行。旧实现的 `indexOf(' ')` 会返回 -1，
        // 后续下标会错位到标签名上，把标签改坏。
        const segOffset = eleMatch.attrOffset
        const attributes = Array.from(attrSeg.matchAll(attributeRE))

        // 从当前元素的 class 属性收集到的 hover token。稍后搬进 hover-class。
        const hoverTokens: string[] = []
        // 每个静态 class 属性各有一条编辑描述。
        // 畸形写法里，一个元素可能有多个 `class` 属性。必须逐个改写。
        // 只记一份 (start, end, value) 时只会保留最后一个。
        // 前面的 `class` 里的 `hover:` token 会原样留着，同时出现在旧字面量和新 hover-class 里。
        interface ClassSlotEdit { valueStart: number, valueEnd: number, kept: string }
        const classSlotEdits: ClassSlotEdit[] = []
        // 待应用的位置编辑。从右往左应用，前面的下标才始终有效。
        const edits: AttrEdit[] = []
        // 已有 hover-class 槽位的状态。属性遍历时识别，后面往里合并。
        // 这样不会注入重复属性。
        let hoverAttrValue = '' // 静态字面量值（如果有）
        let hoverAttrStart = -1 // 静态 hover-class 值的 span（引号之间）
        let hoverAttrEnd = -1
        // 动态 hover-class（`:hover-class="expr"` / `hoverClass={expr}`）。
        // 稍后把 expr 包进模板字符串。token 在运行时追加，原值不丢。
        let hoverDynContent = '' // 原始的 `{expr}` 或 `"expr"` 片段
        let hoverDynStart = -1 // matchStrTemp 里的绝对 span
        let hoverDynEnd = -1
        // 无值简写（`<div hover-class/>`）。记录裸属性的 span。
        // 后面把它改成带值形式，不注入重复属性。
        let hoverShorthandStart = -1
        let hoverShorthandEnd = -1

        // 预扫描 `{...}` 表达式容器。
        // 避免容器里的零散子 token 被误读成独立属性。
        // 来源包括 spread 和被 attributeRE 切碎的值绑定。
        const consumedRanges: Array<[number, number]> = []
        if (isJsx) {
          for (let i = 0; i < attrSeg.length; i++) {
            if (attrSeg[i] !== '{')
              continue
            const full = scanBracedExpression(attrSeg, i, attrSeg.length)
            if (full) {
              consumedRanges.push([i, i + full.length - 1])
              i += full.length - 1
            }
          }
        }
        const isInsideConsumed = (pos: number): boolean => {
          for (const [cs, ce] of consumedRanges) {
            if (pos > cs && pos <= ce)
              return true
          }
          return false
        }

        let skipElement = false
        for (const attribute of attributes) {
          const matchStr = attribute[0]
          const name = attribute[1]
          const attrStart = attribute.index!

          if (isInsideConsumed(attrStart))
            continue

          let content = attribute[2]
          const contentOffset = content
            ? matchStr.indexOf(content)
            : -1

          // JSX 值绑定 `attr={expr}`。
          // attributeRE 可能在花括号内的第一个空白处截断值。
          // 这时重新提取完整的 `{...}`。
          let braceUnbalanced = false
          if (isJsx && content && content.startsWith('{') && !content.endsWith('}')) {
            const braceStart = attrStart + contentOffset
            const full = scanBracedExpression(attrSeg, braceStart, attrSeg.length)
            if (full)
              content = full
            else
              braceUnbalanced = true
          }
          if (braceUnbalanced) {
            skipElement = true
            break
          }

          const isJsxDynamicValue = isJsx && !!content && /^\{[\s\S]*\}$/.test(content)

          // --- class / className 槽位 ---
          // Vue 动态 `:class` 和 JSX 动态 `className={expr}` 原样保留。
          // 正则无法可靠提取 JS 表达式里的 `hover:` 字面量。
          // 这里只收集静态字面量。
          const isStaticClass = name === classAttrName && !isJsxDynamicValue && !!content
            && !content.startsWith('{')
          if (isStaticClass) {
            const rawValue = content.replace(/['"`]/g, '')
            const tokens = rawValue.split(splitterRE).filter(Boolean)
            const kept: string[] = []
            let movedAny = false
            for (const tok of tokens) {
              // 去掉开头的 `!` important 修饰符，让 `hover:bg-red` 和 `!hover:bg-red` 都符合
              // 搬移条件（UnoCSS 把它们当成同一条规则，加 `!important` 应用）。搬移时 `!`
              // 会重新加回剩余部分。
              const important = tok.startsWith('!')
              const stripped = important
                ? tok.slice(1)
                : tok
              // 只有独立的 `hover:`（前面没有其他变体）符合条件；`dark:hover:bg-red` 这种
              // token 开头是 `dark:` 不是 `hover:`，会正确地留在原地——hover-class 表达
              // 不了变体限定。
              if (stripped.startsWith('hover:')) {
                const body = stripped.slice('hover:'.length)
                const moved = important
                  ? `!${body}`
                  : body
                // 校验的是重新拼好的 token（不只是 body），这样 `!hover:!bg-red` 这种双重
                // important 的输入不会被输出成非法的 `!!bg-red`。同时用
                // `hasVariantSeparator` 的顶层冒号检查拒绝带变体限定的 body
                // （`hover:focus:`、`hover:dark:`）。
                const util = await uno.parseToken(moved)
                if (!hasVariantSeparator(body) && util?.[0]) {
                  // 搬进 hover-class 的值是运行时类名。
                  // postprocess 生成的 CSS 选择器是别名形式（`bg-red/50` → `.bg-red_slash_50`）。
                  // 不别名化时，两侧对不上，按压态样式静默失效。
                  // 别名使用与 postprocess 相同的字符表和编码。
                  const alias = options.strict
                    ? encodeStrictClass(moved)
                    : encodeNonSpaceLatin(moved.replace(charReplaceReg, encodeAppletChar))
                  if (alias !== moved) {
                    // 注册 别名 -> 原始工具类 的 shortcut，让别名 token 也能生成 CSS。
                    // 同一个别名只注册一次，避免开发态每次保存都追加一条。
                    if (!shortcutNames.has(alias)) {
                      uno.config.shortcuts.push([
                        alias,
                        moved,
                        { layer: util[0]?.[4]?.layer },
                      ])
                      shortcutNames.add(alias)
                    }
                    unoTokens?.add?.(alias)
                  }
                  hoverTokens.push(alias)
                  movedAny = true
                  continue
                }
              }
              kept.push(tok)
            }
            if (movedAny) {
              // 记录当前这个 class 属性值的 span，供下面改写。每个静态 class 属性都有自己
              // 的编辑，多个 `class` 属性都能被清理。span 是引号之间的内容
              // （contentOffset..+content.length 覆盖含引号的值，+1/-1 收窄到内部值）。
              const valueStart = segOffset + attrStart + contentOffset + 1
              classSlotEdits.push({
                valueStart,
                valueEnd: valueStart + content.length - 2,
                kept: kept.join(' '),
              })
            }
            continue
          }

          // --- hover-class 槽位识别 ---
          // 覆盖 hover 属性的几种写法：静态 `hover-class` / `hoverClass`、Vue 动态
          // `:hover-class`、JSX 动态 `hoverClass={expr}`。
          const isHoverAttr = name === hoverAttrName
            || (!isJsx && name === `:${hoverAttrName}`)
          if (!isHoverAttr)
            continue

          if (isJsxDynamicValue || (!isJsx && name.startsWith(':'))) {
            // 动态 hover-class。稍后把表达式包进模板字符串。span 覆盖引号内的值
            // （Vue `:hover-class="expr"`）或花括号表达式（JSX `hoverClass={expr}`）；
            // Vue 侧包模板字符串时会去掉外层引号。
            hoverDynContent = content
            hoverDynStart = segOffset + attrStart + contentOffset
            hoverDynEnd = hoverDynStart + content.length
          }
          else if (content) {
            // 静态 hover-class 字面量——读出它的 token，与收集到的合并。
            hoverAttrValue = content.replace(/['"`]/g, '')
            hoverAttrStart = segOffset + attrStart + contentOffset + 1
            hoverAttrEnd = hoverAttrStart + content.length - 2
          }
          else {
            // 无值简写（`<div hover-class/>`）。没有值 span 可覆盖，但属性存在——记录它的
            // span，下面直接改写成带值形式，而不是注入重复的 `hover-class="..."`。
            hoverShorthandStart = segOffset + attrStart
            hoverShorthandEnd = hoverShorthandStart + matchStr.length
          }
        }

        if (skipElement)
          continue

        if (!hoverTokens.length)
          continue

        // 先合并已有的静态 hover-class token，保持它们相对新收集 token 的顺序
        // （issue 示例 2：`text-xl bg-red`）。
        const merged = hoverAttrValue
          ? [
              ...hoverAttrValue.split(splitterRE).filter(Boolean),
              ...hoverTokens,
            ]
          : hoverTokens

        if (hoverAttrStart !== -1) {
          // 覆盖已有的静态 hover-class 值。
          edits.push({
            start: hoverAttrStart,
            end: hoverAttrEnd,
            replacement: merged.join(' '),
          })
        }
        else if (hoverDynContent) {
          // 把动态 hover-class 表达式包进模板字符串，用 `${...}` 插值在运行时追加收集到的
          // token：
          //   Vue :hover-class="expr"  -> :hover-class="`${expr} tokens`"
          //   JSX hoverClass={expr}    -> hoverClass={`${expr} tokens`}
          // 原表达式原样放进 `${}`，运行时值不会丢；收集到的 token 作为静态后缀追加。
          // Vue 的 content 是带引号的 `"expr"`；JSX 的是花括号 `{expr}`。两者都
          // slice(1, -1) 取出内部表达式。
          const expr = hoverDynContent.slice(1, -1)
          const template = `\`\${${expr}} ${merged.join(' ')}\``
          // 保留 Vue 绑定原有的引号字符，避免表达式里含 `"`（包在 `'...'` 里）时和外层
          // 引号撞车——写死 `"` 会提前终止属性值，改坏标记。
          const vueQuote = hoverDynContent[0] === '\''
            ? '\''
            : '"'
          edits.push({
            start: hoverDynStart,
            end: hoverDynEnd,
            // Vue `:hover-class="expr"` -> `:hover-class="`${expr} tokens`"`（带引号）。
            // JSX `hoverClass={expr}` -> `hoverClass={`${expr} tokens`}`（带花括号）。
            replacement: isJsx
              ? `{${template}}`
              : `${vueQuote}${template}${vueQuote}`,
          })
        }
        else if (hoverShorthandStart !== -1) {
          // 把无值简写 `hover-class` 改写成带值的 `hover-class="..."`。
          edits.push({
            start: hoverShorthandStart,
            end: hoverShorthandEnd,
            replacement: `${hoverAttrName}="${merged.join(' ')}"`,
          })
        }
        // 「原本没有 hover-class 属性」的情况由下面的注入逻辑处理（在 collapse 之后），
        // 因为插入位置要基于折叠后的文本计算，而不是原始文本。

        // 改写每个静态 class 属性（删掉搬走的 token）。class 被删空时，把编辑范围扩大到
        // 整个 `class="..."` 属性，直接删掉。每个槽位独立处理，多个 `class` 属性都能清理。
        for (const { valueStart, valueEnd, kept } of classSlotEdits) {
          if (kept) {
            edits.push({ start: valueStart, end: valueEnd, replacement: kept })
          }
          else {
            // 扩大到吞掉整个 `name="value"` 属性。valueStart 指向开引号内的第一个字符；
            // 向后退到属性名，向前越过闭引号。
            // matchStrTemp 里属性的排布：...<sp>name<sp?>=<sp?>"value"<sp?>...
            let i = valueStart - 1 // 开引号
            i-- // 现在在 `=` 或空格上
            while (i >= 0 && /[\s=]/.test(matchStrTemp[i]!))
              i--
            // i 现在在属性名的最后一个字符上；继续向前走到属性名开头。
            while (i >= 0 && /[\w$:.-]/.test(matchStrTemp[i]!))
              i--
            const attrNameStart = i + 1
            edits.push({
              start: attrNameStart,
              end: valueEnd + 1,
              replacement: '',
            })
          }
        }

        // 从右往左应用编辑，保证前面的下标始终有效。
        edits.sort((a, b) => b.start - a.start)
        for (const { start: eStart, end: eEnd, replacement: eRep } of edits)
          matchStrTemp = `${matchStrTemp.slice(0, eStart)}${eRep}${matchStrTemp.slice(eEnd)}`

        // 折叠属性删除留下的孤立空白。实现见 `shared/src/markup.ts`。
        matchStrTemp = collapseTagSpacing(matchStrTemp)

        // 没有现成的 hover-class（无静态值、无动态绑定、无简写）且有 token 要写时，
        // 注入 hover-class 属性。放在折叠 pass 之后，插入位置才能基于当前文本算对。
        if (hoverAttrStart === -1 && !hoverDynContent && hoverShorthandStart === -1 && hoverTokens.length) {
          const selfClosing = matchStrTemp.endsWith('/>')
          const insertPos = matchStrTemp.length - (selfClosing ? 2 : 1)
          const sep = matchStrTemp[insertPos - 1] === ' '
            ? ''
            : ' '
          matchStrTemp = `${matchStrTemp.slice(0, insertPos)}${sep}${hoverAttrName}="${hoverTokens.join(' ')}"${matchStrTemp.slice(insertPos)}`
        }

        code.overwrite(start, start + eleMatch.text.length, matchStrTemp)
      }

      // 真的有变化时才回写源码。空文件（或没有可处理元素）时 `s.overwrite(0, 0, ...)`
      // 或 `(0, len, 原文)` 会抛异常或白做一次；MagicString 拒绝零长度改写。
      if (code.hasChanged())
        s.overwrite(0, s.original.length, code.toString())
    },
  }
}

export default transformerHover
