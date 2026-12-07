import type { SourceCodeTransformer } from '@unocss/core'
import type { AttrEdit } from '../../shared/src'
import type { TransformerAttributifyOptions } from './types'
import { isValidSelector } from '@unocss/core'
import MagicString from 'magic-string'
import { attributeRE, collapseTagSpacing, matchElements, scanBracedExpression, splitterRE } from '../../shared/src'

export * from './types'

/**
 * 小程序端的 attributify 模式。用于 uni-app 和 Taro 的小程序端。
 *
 * 上游 `@unocss/preset-attributify` 用运行时属性选择器，例如 `[un-text='']`。
 * 小程序 wxss 不支持属性选择器。
 * 本 transformer 在构建期把 attributify 写法编译成普通 `class="..."`。
 * 例：`<view text="red" mt-2 />` -> `<view class="text-red mt-2" />`。
 *
 * 处理范围：`.vue`（uni-app / Taro-vue）和 `.jsx` / `.tsx`（Taro React）。
 * JSX 动态表达式（`text={cond ? 'a' : 'b'}`、`{...spread}`）无法在构建期静态编译。
 * 所以 JSX 侧只处理静态属性和无值简写属性。
 *
 * JSX 侧的已知边界。标记用扫描器读取，不是完整的 JSX 解析器：
 * - Fragment 简写 `<` + `>...</` + `>` 不会命中。开头没有 `\w`。
 * - 像标签的字符串或注释子节点可能被读成真标签。
 *   例如字符串子节点 `'<div>'`，或含 `<foo>` 的 JSX 注释。
 *   不要把这类内容写进模板。或者只对手写标记启用本 transformer。
 * - JSX 表达式容器里的 `>` 会被当成标签结束。
 *   属性表达式里带 `>` 的元素会被截断，然后整个跳过。
 *   例如箭头函数 `onClick={() => fn()}`、比较运算 `disabled={a > b}`、
 *   字符串字面量里的 `<` / `>`。
 *   元素上的工具类会静默丢失，不报错。这是真实 Taro/React 代码里最常见的坑。
 *   把工具类挪进字面量 `className="..."` 就能避开。
 */
// 标记扫描由 `shared/src/markup.ts` 实现。契约见该文件。
const defaultIgnoreAttributes = [
  'placeholder',
  'setup',
  'lang',
  'scoped',
]

export function transformerAttributify(options: TransformerAttributifyOptions = {}): SourceCodeTransformer {
  const ignoreAttributes = options?.ignoreAttributes ?? defaultIgnoreAttributes
  const nonValuedAttribute = options?.nonValuedAttribute ?? true
  const prefix = options.prefix ?? 'un-'
  const prefixedOnly = options.prefixedOnly ?? false
  const deleteAttributes = options.deleteAttributes ?? true
  const ignoreTagPrefixes = options.ignoreTagPrefixes ?? []

  return {
    name: 'transformer-attributify',
    enforce: 'pre',
    async transform(s, id, { uno }) {
      // 只处理 Vue SFC 和 JSX/TSX；正则假设的是 HTML 风格的模板语法
      if (!/\.(?:vue|[jt]sx)$/.test(id))
        return

      const isJsx = /\.(?:j|t)sx$/.test(id)

      const code = new MagicString(s.toString())

      for (const eleMatch of matchElements(code.original, ignoreTagPrefixes)) {
        const start = eleMatch.index
        let matchStrTemp = eleMatch.text
        let hasStaticClass = false
        // 静态 class 字面量只用于决定追加时要不要加空格。
        // 是否存在由 hasStaticClass 跟踪。字面量可能是空串，直接判断会误报不存在。
        let staticClassValue = ''
        // JSX 动态 `className={expr}` / `class={expr}`。
        // 记录属性名、原始 `{expr}` 片段，以及它在 matchStrTemp 里的 span。
        // 之后把工具类用模板字符串追加，保留运行时表达式。
        // 用 span 锚定，不用 `indexOf`。`indexOf` 会命中第一个子串，
        // 可能碰到兄弟属性的值并改坏它。
        let dynamicClassName = ''
        let dynamicClassContent = ''
        let dynamicClassStart = -1
        let dynamicClassEnd = -1
        const attrSelectors: string[] = []
        const attrSeg = eleMatch.attrSeg
        // 元素正则是 `<\w[\w:.$-]*\s(...)`，第一个空白正好是标签名和属性的分割点，
        // attrSeg 紧跟在它后面。用 `search(/\s/)` 而不是 `indexOf(' ')`，兼容制表符/换行
        // 的情况（如 `<view\n  m-2 />`）——那种时候 `indexOf(' ')` 会返回 -1，后面所有
        // 下标都错位到标签名上，把标签改坏。用 `indexOf(attrSeg)` 则会在无值属性的名字
        // 恰好等于标签名时出错（如 `<flex flex />`）：attrSeg `"flex "` 在 `<flex ` 里
        // 也匹配，偏移会落在标签名上而不是属性段上。
        const segOffset = eleMatch.attrOffset
        const attributes = Array.from(attrSeg.matchAll(attributeRE))

        // 待应用的位置编辑。收集完工具类后一次性应用到 matchStrTemp。
        // 不用 `String.replace`。它会改写第一个子串匹配，
        // 可能命中值等于 `name` 或 `existsClass` 的无关属性。
        // 例：`<div data-foo="text-red" className="text-red" mt-2 />`。
        // 下面的下标都相对 matchStrTemp。
        const edits: AttrEdit[] = []
        // 在静态 `class` / `className` 的结束引号处排队一个插入点。
        // 按引用持有这个编辑对象。等 attrSelectors 确定后直接填内容，不再扫描编辑列表。
        let appendEdit: AttrEdit | null = null

        // 只为属性 token 本身（不含周围空白）推入删除编辑。
        // 相邻删除不会在共享空格上重叠。重叠会让后面的下标全部失效。
        // 删除留下的孤儿空白由折叠 pass 统一清理。
        const pushRemoval = (attrStart: number, attrLen: number): void => {
          const absStart = segOffset + attrStart
          edits.push({ start: absStart, end: absStart + attrLen, replacement: '' })
        }

        // attributeRE 会把 JSX 的 `{...}` 容器切碎。
        // 第一部分是 `name={fragment` 或 `{fragment`。
        // 后面是零散子 token，例如 `{a ? b : c}` 里的 `?`、`b`、`:`、`c`。
        // `{` 不在 attributeRE 的字符类里，不会单独成为 token。
        // 容器里像工具类的标识符（`flex`、`block`）会被误删，把运行时对象改坏。
        // 例：`{ a: flex }` -> `{ a: }`。
        //
        // 所以先扫描 attrSeg，记下每个花括号容器的 span。
        // 起点严格落在 span 内的 token 是内部零散 token，直接跳过。
        // 值绑定的开头 token 起点在 `{` 之前，不受影响。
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
            // 不配平——先放着；下面的逐 token 重提取会标记 skipElement。
          }
        }
        // pos 是否严格落在已消费容器的 span 内。
        // 值绑定的开头 token 从属性名开始，在 `{` 之前，不算已消费。
        // `{` 之后的内部零散 token 算已消费。
        const isInsideConsumed = (pos: number): boolean => {
          for (const [s, e] of consumedRanges) {
            if (pos > s && pos <= e)
              return true
          }
          return false
        }

        let skipElement = false
        for (const attribute of attributes) {
          const matchStr = attribute[0]
          const name = attribute[1]
          const attrStart = attribute.index!

          // 起点严格落在 `{...}` 容器内。这是展开语法或值绑定的内部零散 token，
          // 不是真属性。跳过。
          if (isInsideConsumed(attrStart))
            continue

          // 跳过 Vue 动态绑定（`:foo="..."`）。值是 JS 表达式，不是工具类 token。
          if (name.startsWith(':'))
            continue

          let content = attribute[2]

          // content 在 matchStr 里的偏移。
          // 用途一：定位 `{...}` 容器起点，供重提取。
          // 用途二：计算动态 class 改写的属性结束 span。
          // 无条件计算。动态 class 的 span 在未重提取时也需要它。
          // 例：不带空白的 `{c}`，或 `=` 两侧有空格的 `className = {c}`。
          const contentOffset = content
            ? matchStr.indexOf(content)
            : -1

          // JSX 值绑定 `attr={expr}`。
          // attributeRE 的 `\S+` 会在花括号内的第一个空白处截断。
          // 例：`{cond ? 'a' : 'b'}` 变成 `{cond`。
          // 花括号配平后重新取出完整 `{...}`。
          // 这样三目、对象字面量、模板字符串、带空格的标识符都能被识别。
          // 不带空白的 `{expr}` 已经被完整捕获。只重提取被截断的值。
          let braceUnbalanced = false
          if (isJsx && content && content.startsWith('{') && !content.endsWith('}')) {
            const braceStart = attrStart + contentOffset
            const full = scanBracedExpression(attrSeg, braceStart, attrSeg.length)
            if (full) {
              content = full
            }
            else {
              // 表达式容器在匹配到的片段里不配平——没法安全地分类或改写。跳过整个元素，
              // 免得这个属性或它的 `m-2` 简写被静默丢弃或重复添加。
              braceUnbalanced = true
            }
          }
          if (braceUnbalanced) {
            skipElement = true
            break
          }

          // JSX 动态绑定 `attr={expr}` 无法在构建期静态编译成工具类 token。跳过。
          // class / className 除外，它们在下面单独处理，保留运行时值。
          // Vue 的 `:attr="..."` 已被上面的 `:` 判断跳过。
          const isJsxDynamicValue = isJsx && !!content && /^\{[\s\S]*\}$/.test(content)
          if (isJsxDynamicValue && !['class', 'className'].includes(name))
            continue

          const nonPrefixed = name.startsWith(prefix)
            ? name.slice(prefix.length)
            : name
          if (!ignoreAttributes.includes(nonPrefixed)) {
            if (!content) {
              // 无值属性，如 `<div mt-2 />` -> class `mt-2`
              if (prefixedOnly && prefix && !name.startsWith(prefix))
                continue
              if (isValidSelector(nonPrefixed) && nonValuedAttribute) {
                // 只有 UnoCSS 确实认识这个 token 是工具类才保留
                if (await uno.parseToken(nonPrefixed)) {
                  attrSelectors.push(nonPrefixed)
                  deleteAttributes && pushRemoval(attrStart, matchStr.length)
                }
              }
            }
            else {
              // 有值属性，例如 `<div text="red" p="2" />`。
              if (name.includes('hover-class'))
                // `hover-class` 是小程序原生属性，永远不是 attributify 的目标
                continue
              if (['class', 'className'].includes(name)) {
                // Vue 的 `:class` 已被上面的 `name.startsWith(':')` 过滤。
                // 这里的 name 一定是字面 `class` 或 `className`，不含 `:`。
                if (isJsxDynamicValue) {
                  // JSX 的 `className={expr}` / `class={expr}`。构建期读不到 expr。
                  // 记下属性名和原始 `{expr}` 片段。之后用模板字符串追加工具类。
                  // span 覆盖 `name=`、`=` 两侧空白、完整 `{...}` 表达式。
                  // 用 contentOffset 锚定，不硬编码 `name.length + 1`。
                  // `=` 两侧有空格时（如 `className = {c}`），硬编码会偏短，产生非法 JSX。
                  dynamicClassName = name
                  dynamicClassContent = content
                  dynamicClassStart = segOffset + attrStart
                  dynamicClassEnd = dynamicClassStart + contentOffset + content.length
                }
                else {
                  // 静态 `class="foo"` / `className="foo"`。
                  // 在结束引号处排队一个零宽插入点。工具类追加进字符串内部。
                  // 不追加到标签里第一个值子串匹配的位置。
                  // 替换内容等 attrSelectors 确定后再填。
                  // 按引用持有编辑对象，不用字符串哨兵。class 值可能包含哨兵字符串。
                  hasStaticClass = true
                  staticClassValue = content.replace(/['"`]/g, '')
                  const insertAt = segOffset + attrStart + matchStr.length - 1
                  appendEdit = { start: insertAt, end: insertAt, replacement: '' }
                  edits.push(appendEdit)
                }
              }
              else {
                if (prefixedOnly && prefix && !name.startsWith(prefix))
                  continue

                const result: string[] = []

                for (const v of content.split(splitterRE).filter(Boolean)) {
                  // 值简写：b="~ green dark:red dark:2"。
                  // `~` 指属性名本身（自引用简写）。
                  // 开头的 `!` 是 UnoCSS 的 important 修饰符。保持在拼出的 token 前面。
                  const direct = v === '~'
                    ? nonPrefixed
                    : v.startsWith('!')
                      ? `!${nonPrefixed}-${v.slice(1)}`
                      : `${nonPrefixed}-${v}`
                  // 带变体前缀的值。例：text 属性上的 `dark:red` -> `dark:text-red`。
                  // 变体可以有多层（`dark:hover:red`）。按最后一个冒号切分。
                  // 先试拼接形式。再试值本身是完整工具类的情况（`text="dark:text-red"`）。
                  if (v.includes(':')) {
                    const colon = v.lastIndexOf(':')
                    const variant = v.slice(0, colon)
                    const body = v.slice(colon + 1)
                    const prefixed = `${variant}:${nonPrefixed}-${body}`
                    if (await uno.parseToken(prefixed)) {
                      result.push(prefixed)
                      continue
                    }
                    if (await uno.parseToken(v)) {
                      result.push(v)
                      continue
                    }
                  }
                  // 任意值可能自带冒号，例如 `bg="[url(http://x)]"`。
                  // 变体路径失败后再试直接拼接。
                  if (await uno.parseToken(direct))
                    result.push(direct)
                }

                attrSelectors.push(...result)
                result.length && deleteAttributes && pushRemoval(attrStart, matchStr.length)
              }
            }
          }
        }

        if (skipElement)
          continue

        if (attrSelectors.length) {
          if (hasStaticClass && appendEdit) {
            // 填入之前在静态 class 属性结束引号处排队的插入点。已有值为空时跳过开头的
            // 分隔空格，这样 `class=""` 加上工具类得到 `class="m-2"`，而不是 `class=" m-2"`。
            const sep = staticClassValue ? ' ' : ''
            appendEdit.replacement = `${sep}${attrSelectors.join(' ')}`
          }
          else if (dynamicClassContent) {
            // JSX 的 `className={expr}` / `class={expr}`——把 expr 包进模板字符串，让生成的
            // 工具类在运行时追加，不丢失原值。比如 `className={c}` + `m-2` ->
            // `className={`${c} m-2`}`。
            // 锚定到属性循环里记录的 span，而不是对拼好的目标做 `indexOf`——后者会命中第一个
            // 子串匹配，可能碰坏某个值恰好等于 `className={...}` 的兄弟属性。
            const expr = dynamicClassContent.slice(1, -1)
            const utilities = attrSelectors.join(' ')
            // 用普通字符串拼接组装 `name={`${expr} utilities`}`，不用 `String.replace`——
            // 这样 `expr` 里的 `$&`、`$1`、`$<name>`、`$$` 会原样复制，不会被当成替换模式解释。
            const replacement = `${dynamicClassName}={\`\${${expr}} ${utilities}\`}`
            edits.push({ start: dynamicClassStart, end: dynamicClassEnd, replacement })
          }

          // 从右到左应用排队的位置编辑。这样前面的下标始终有效。
          // span 是半开区间 [start, end)。纯 token 删除不会重叠。
          // 静态 class 结束引号处的插入带前导空格，也不重叠。
          edits.sort((a, b) => b.start - a.start)
          for (const { start: eStart, end: eEnd, replacement: eRep } of edits)
            matchStrTemp = `${matchStrTemp.slice(0, eStart)}${eRep}${matchStrTemp.slice(eEnd)}`

          // 属性删除会留下孤立空白。折叠规则见 `shared/src/markup.ts`。
          matchStrTemp = collapseTagSpacing(matchStrTemp)

          // 原本没有 class 属性时注入一个。
          // 放在编辑和折叠之后。插入位置基于当前 matchStrTemp，不基于原始字符串。
          // 否则触及闭合 `>` 的删除会让插入点落进存活文本中间。
          // 折叠 pass 已去掉 `>` / `/>` 前的空格。所以注入属性要自带前导空格。
          if (!hasStaticClass && !dynamicClassContent) {
            const classAttr = isJsx ? 'className' : 'class'
            const selfClosing = matchStrTemp.endsWith('/>')
            const insertPos = matchStrTemp.length - (selfClosing ? 2 : 1)
            // 插入点前已有空格时不再加前导空格。
            // 折叠 pass 在标签名和闭合 `>` 之间保留单个空格。再加一个会得到 `<div  class=`。
            const sep = matchStrTemp[insertPos - 1] === ' '
              ? ''
              : ' '
            matchStrTemp = `${matchStrTemp.slice(0, insertPos)}${sep}${classAttr}="${attrSelectors.join(' ')}"${matchStrTemp.slice(insertPos)}`
          }

          code.overwrite(start, start + eleMatch.text.length, matchStrTemp)
        }
      }

      // 只在真有改动时回写。
      // 无实质修改时，整文件 overwrite 是 no-op 编辑。
      // MagicString 会把整个文件记成已编辑 chunk，但 hasChanged() 返回 false。
      // unocss 的 applyTransformers 不会重建 MagicString。
      // 下一个 pre transformer（transformerApplet）按原文偏移 overwrite 时会抛
      // `cannot split a chunk that has already been edited`。create-uni CI 的 mp-weixin + ano-ui 命中过。
      // 与 transformer-hover 的 `if (changed)` 回写一致。
      if (code.hasChanged())
        s.overwrite(0, s.original.length, code.toString())
    },
  }
}

export default transformerAttributify
