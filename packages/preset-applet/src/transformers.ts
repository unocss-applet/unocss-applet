import type { SourceCodeTransformer } from '@unocss/core'
import type { TransformerAppletOptions } from './types'
import { escapeRegExp, escapeSelector } from '@unocss/core'
import { parse as parseVue } from '@vue/compiler-dom'
import { parseSync as parseJs } from 'oxc-parser'
import { encodeAppletChar, encodeNonSpaceLatin, encodeStrictClass, UNSUPPORTED_CHARS } from '../../shared/src'

interface Span {
  start: number
  end: number
  /** 字符串字面量：带非法字符的 token 必须都是真实工具类。 */
  checkClassList?: boolean
}

// 可解析文件：先用 AST 找出能放类名的位置。
// 位置包括字符串字面量、模板字符串的静态部分、class 属性值。
// 只改写这些位置。
// 其他文件只对裸片段和小程序/HTML 模板回退到整文件正则。
const JS_ID_RE = /\.[cm]?[jt]sx?$/
const VUE_ID_RE = /\.(?:uvue|vue)$/
// 回退：裸片段、WXML、NVUE、HTML。
// 其他类型直接跳过，例如 .md 和 `?vue&type=custom`。
const FALLBACK_ID_RE = /\.(?:wxml|nvue|html?)(?:$|\?)/
const FALLBACK_QUERY_RE = /[?&]type=(?:template|script)(?:[&=]|$)/

// oxc-parser 的 start/end 是 UTF-16 code unit 偏移。
// 已用含非 BMP 字符的 fixture 和 MagicString 对照。
function collectJsSpans(code: string, filename: string): Span[] {
  const ast = parseJs(filename, code, { sourceType: 'module' })
  if (ast.errors?.length)
    throw new Error(`JS parse errors in ${filename}`)
  const spans: Span[] = []
  function visit(node: any): void {
    if (!node || typeof node !== 'object')
      return
    if (node.type === 'Literal' && typeof node.value === 'string') {
      spans.push({ start: node.start, end: node.end, checkClassList: true })
    }
    else if (node.type === 'TemplateLiteral') {
      // 只收静态文本部分；`${expr}` 里是可执行代码
      for (const quasi of node.quasis)
        spans.push({ start: quasi.start, end: quasi.end, checkClassList: true })
    }
    for (const key in node) {
      if (key === 'start' || key === 'end')
        continue
      const value = node[key]
      if (Array.isArray(value))
        value.forEach(visit)
      else if (value && typeof value === 'object' && value.type)
        visit(value)
    }
  }
  visit(ast.program)
  return spans
}

function collectVueSpans(code: string): Span[] {
  // 用 whitespace: 'preserve'。默认的 'condense' 会改写文本节点空白。
  // 改写空白会弄乱偏移量，也会损坏 script/wxs 块里的 JS。
  // parse 不在根节点暴露 errors，所以用 onError 收集。3.4 和 3.5 都是这样。
  const parseErrors: unknown[] = []
  const ast = parseVue(code, {
    comments: true,
    whitespace: 'preserve',
    onError: err => parseErrors.push(err),
  })
  if (parseErrors.length)
    throw new Error('Vue template parse errors')
  const spans: Span[] = []
  // 文本子节点是可执行代码的元素。只改写其中的字符串字面量。
  const codeTags = new Set(['script', 'wxs'])
  // 内容既不是模板文本也不是 JS 的元素。永不改写。
  const opaqueTags = new Set(['style'])

  // wrap 用于裸表达式，例如 `cond ? 'a' : 'b'` 和对象字面量。
  // 裸表达式要包一层括号，才能按 program 解析。
  // script/wxs 内容本身是完整 program，不能再包。
  function pushJsStrings(content: string, offset: number, filename: string, wrap: boolean): void {
    try {
      const source = wrap
        ? `(${content})`
        : content
      const shift = wrap
        ? -1
        : 0
      const jsSpans = collectJsSpans(source, filename)
      for (const span of jsSpans) {
        spans.push({
          ...span,
          start: offset + shift + span.start,
          end: offset + shift + span.end,
        })
      }
    }
    catch {
      // 解析不了的片段：宁可跳过不改写，也不能把整个片段标成可改写——
      // 那会重新引入 #114（片段内的 `m[1]` 这类下标被改坏）
    }
  }

  function visit(node: any, codeMode: boolean): void {
    if (!node || typeof node !== 'object')
      return
    switch (node.type) {
      case 1: { // 元素
        const inner = codeTags.has(node.tag)
        // UTS 脚本不是类名来源。跳过整个脚本块。
        const isUtsScript = node.tag === 'script'
          && node.props.some((prop: { type: number, name: string, value?: { content?: string } | null }) => prop.type === 6 && prop.name === 'lang' && String(prop.value?.content).toLowerCase() === 'uts')
        if (opaqueTags.has(node.tag) || isUtsScript)
          return
        // hover 属性的值是类名位置。transformerHover 会把 hover: 工具类搬进来。
        // postprocess 生成的是别名选择器，例如 .bg-red_a_50。
        // 值不改写时，运行时类名和 CSS 对不上。按压态样式会静默失效。
        const hoverAttrNames = ['hover-class', 'hoverClass']
        for (const prop of node.props) {
          if (prop.type === 6) { // 静态属性：只有 class/className 和 hover-class 是类名位置。
            // placeholder/aria 等属性的值是可见文案。改写会破坏界面。
            if (prop.value && (prop.name === 'class' || prop.name === 'className' || hoverAttrNames.includes(prop.name)))
              spans.push({ start: prop.value.loc.start.offset, end: prop.value.loc.end.offset })
          }
          else if (prop.type === 7 && prop.exp) { // 指令表达式：只改写类名语义指令里的字符串字面量。
            // @click 实参、v-model、自定义指令是运行时代码。改写会破坏行为。
            // 例：@click="copy('p-2.5')" 被改成 copy('p-2_a_5')，剪贴板内容就错了。
            const arg = prop.arg
              ? String(prop.arg.content)
              : undefined
            // v-bind="obj" 没有 arg，取不到类名语义，不处理。
            // 只处理 :class / :hover-class 这类带 arg 的绑定。
            const isClassDirective = prop.name === 'bind' && !!arg
              && ['class', 'className', ...hoverAttrNames].includes(arg)
            if (isClassDirective)
              pushJsStrings(prop.exp.content, prop.exp.loc.start.offset, 'expr.ts', true)
          }
        }
        for (const child of node.children ?? [])
          visit(child, inner)
        return
      }
      case 2: { // 文本
        // 模板文本是展示内容，不是类名位置。custom block（如 <i18n>）的文本也走这里。
        // script/wxs 的文本是可执行代码。只改写其中的字符串字面量。
        if (codeMode)
          pushJsStrings(node.content, node.loc.start.offset, 'script.ts', false)
        return
      }
      case 3: // 注释：永不改写。
        return
      case 5: { // 插值 `{{ expr }}`：表达式不碰。
        // 插值是展示文本或运行时求值。里面的字符串字面量不是类名位置。
        // 改写会改变用户可见输出和运行时行为。
        // 动态类名请写在 :class 里。那里会处理字符串字面量。
        return
      }
      case 9: { // v-if：逐个分支遍历。
        for (const branch of node.branches ?? []) {
          for (const child of branch.children ?? []) {
            visit(child, codeMode)
          }
        }
        return
      }
      case 11: { // v-for：遍历子节点。
        for (const child of node.children ?? []) {
          visit(child, codeMode)
        }
        return
      }
      default:
        for (const child of node.children ?? [])
          visit(child, codeMode)
    }
  }
  visit(ast, false)
  return spans
}

/**
 * 源码 transformer。让小程序不支持的工具类在模板里可用。
 *
 * 小程序 wxss 不支持含 `.`、`:`、`[`、`/` 的类名。
 * UnoCSS 常生成这些类名，例如 `py-3.5`、`dark:bg-red`、`bg-[url(...)]`。
 * 本 transformer 对每个工具类做三件事：
 * 1. 生成小程序安全的别名。不支持字符按英文名称编码为 `_<名称>_`。
 *    非 ASCII 字符（如中文）编码为字符码。
 * 2. 把别名注册成 shortcut，指回原始工具类。保留原有 layer。
 * 3. 把源码里的工具类改成别名。
 *
 * `presetApplet` 的 postprocess 同步改写 CSS 选择器。两边规则必须一致。
 * 本 transformer 只处理裸工具类。attributify 由 `transformerAttributify` 负责。
 *
 * 改写只发生在类名位置：
 * - `class` / `hover-class` 属性值
 * - 类名指令（`:class` 等）里的字符串
 * - 脚本里的字符串字面量
 * - 模板字符串的静态部分
 *
 * 模板文本是展示内容，不改写。
 * 字符串里的工具类只在可信时改写。规则：带非法字符的 token 必须都是真实工具类。
 * 这样 URL、路径等数据字符串保持原样。自定义类名也保留。
 *
 * 可执行代码不匹配。包括数组下标 `m[1]`、计算属性 key、注释、正则字面量、插值表达式（#114）。
 * 解析失败时跳过改写。
 * 只有裸片段、WXML、NVUE、HTML 回退到整文件正则。
 * 其他文件类型（如 Markdown、custom block）直接跳过。
 * 行为边界由 `test/transformer-applet-source-safety.test.ts` 固定。
 */
export function transformerApplet(options: TransformerAppletOptions = {}): SourceCodeTransformer {
  const unsupportedChars = [
    ...UNSUPPORTED_CHARS,
    ...(options.unsupportedChars ?? []),
  ]
  const escapedUnsupportedChars = unsupportedChars.map(char => escapeSelector(char))
  // strict 用白名单：uni-app-x 只接受 A-Za-z0-9_-，黑名单永远可能漏字符。
  const charTestReg = options.strict
    ? /[^\w-]/u
    : new RegExp(`[${escapedUnsupportedChars.join('')}]`)
  const charReplaceReg = options.strict
    ? /[^\w-]/gu
    : new RegExp(`[${escapedUnsupportedChars.join('')}]`, 'g')
  // 匹配负值工具类开头的 `-`，例如 `-ml-1.5`。
  // 生成别名前先去掉负号，避免它被改写成 `_a_`。
  const negativeReplaceReg = /^-+/
  // 仅回退路径使用：块注释（`/* */`）和 HTML 注释（`<!-- -->`）。
  // 注释里的工具类不改写。
  const commentReg = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g

  return {
    name: 'transformer-applet',
    enforce: 'pre',
    async transform(s, id, ctx) {
      // 不支持 UTS。`.uts` 文件没有 AST 分支，会落到整文件正则。
      // 直接跳过，避免改坏原生代码。
      if (/\.uts(?:$|\?)/.test(id))
        return

      const { uno, tokens } = ctx
      // 前面的 pre transformer（transformerHover / transformerAttributify）可能改过文件。
      // 改过的文件不能再用 s.original 的偏移做 slice/overwrite。
      // MagicString 对已编辑区间 slice 会抛错。
      // 所以以当前内容为准：解析、匹配、收集编辑，最后整文件 overwrite 回写。
      // MagicString 允许整文件 overwrite 叠加在已有编辑之后。
      const source = s.hasChanged()
        ? s.toString()
        : s.original

      const idPath = id.split('?')[0]
      const hasBlockType = /[?&]type=/.test(id)
      const isVueSfc = VUE_ID_RE.test(idPath) && !hasBlockType
      const isJsSource = !isVueSfc && ((JS_ID_RE.test(idPath) && !hasBlockType) || JS_ID_RE.test(id))
      const isFallback = !isVueSfc && !isJsSource
        && (id === '' || FALLBACK_ID_RE.test(idPath) || FALLBACK_QUERY_RE.test(id))
      // 不认识的文件类型直接跳过。
      // 整文件正则只用于裸片段和模板文件。
      // 这样不会改坏 Markdown、JSON、custom block 等内容。
      if (!isVueSfc && !isJsSource && !isFallback)
        return

      let spans = isVueSfc || isJsSource
        ? (() => {
            try {
              return isVueSfc
                ? collectVueSpans(source)
                : collectJsSpans(source, id)
            }
            catch {
              // 已知类型的文件解析失败：跳过改写而不是回退整文件正则——回退会把
              // `m[1] = 2` 这类代码改坏（#114 的原始场景），漏一个工具类比损坏脚本轻
              return []
            }
          })()
        : null

      // 合并重叠的 span，再按起点排序。匹配时用游标前进，不再对每个匹配线性查找。
      if (spans) {
        spans.sort((a, b) => a.start - b.start)
        const merged: Span[] = []
        for (const span of spans) {
          const last = merged[merged.length - 1]
          if (last && span.start < last.end) {
            if (span.end > last.end)
              last.end = span.end
            last.checkClassList = !!(last.checkClassList || span.checkClassList)
          }
          else {
            merged.push({ ...span })
          }
        }
        spans = merged
      }

      const hasDirtyChar = (text: string): boolean => charTestReg.test(text) || /\P{ASCII}/u.test(text)

      // 只从可能改写的位置提取 token。整文件提取在长文件上很慢：
      // 任意值提取器的开销随长度超线性增长。按 span 提取还能复用同一份结果做可信性检查。
      const spanTokenCache = new Map<string, Promise<Set<string>>>()
      function extractSpan(text: string): Promise<Set<string>> {
        let pending = spanTokenCache.get(text)
        if (!pending) {
          pending = uno.applyExtractors(text)
          spanTokenCache.set(text, pending)
        }
        return pending
      }

      const extracted = new Set<string>()
      if (spans) {
        for (const span of spans) {
          const text = source.slice(span.start, span.end)
          if (!hasDirtyChar(text))
            continue
          for (const token of await extractSpan(text))
            extracted.add(token)
        }
      }
      else {
        for (const token of await uno.applyExtractors(source))
          extracted.add(token)
      }

      // 长 token 排前面，保证 `dark:p-2.5` 整体命中，内层 `p-2.5` 不会再被单独改写。
      const candidates = Array.from(extracted)
        .filter(hasDirtyChar)
        // 跳过 attributify 风格的 token（`[...]` 外含 `=`），那些归 `transformerAttributify` 管。
        // `[...]` 里的 `=` 合法（`group-data-[state=open]:font-bold`）。
        .filter(token => !token.replace(/\[[^\]]*\]/g, '').includes('='))
        // #109：纯文本模板里 extractor 会抽出混入标签残留的 token（`translate--1/2</text>`）。
        // 括号外的 `<`/`>` 一律拒绝。`[&>view]` 里的 `>` 合法，不能拒绝（#115）。
        .filter(token => !/[<>]/.test(token.replace(/\[[^\]]*\]/g, '')))
        .sort((a, b) => b.length - a.length)

      const aliases = new Map<string, string>()
      const shortcuts = new Set(uno.config.shortcuts.map(([name]) => name))
      for (const token of candidates) {
        // 提取器也会给出 URL、普通标识符这类非工具类 token，跳过。
        const util = await uno.parseToken(token)
        if (!util?.length)
          continue

        // 两边都去掉开头的 `-`：`-ml-1.5` 的负号留在源码里，由 negative variant 补回。
        const name = token.replace(negativeReplaceReg, '')
        if (aliases.has(name))
          continue
        const alias = (options.strict
          ? encodeStrictClass(token)
          : encodeNonSpaceLatin(token.replace(charReplaceReg, encodeAppletChar)))
          .replace(negativeReplaceReg, '')
        aliases.set(name, alias)

        // 注册 别名 -> 原始工具类 的 shortcut；`tokens.add` 让 UnoCSS 把别名当作已知 token。
        // 同一个别名只注册一次，避免开发态每次保存都追加一条。
        if (!shortcuts.has(alias)) {
          uno.config.shortcuts.push([
            alias,
            name,
            { layer: util[0]?.[4]?.layer },
          ])
          shortcuts.add(alias)
        }
        tokens.add(alias)
      }

      // 回退路径只跳过块注释和 HTML 注释里的工具类。`//` 行注释故意不处理：
      // `https://` 和正则字面量里的 `//` 与行注释无法区分。
      const commentRanges = spans
        ? []
        : Array.from(source.matchAll(commentReg), m => [m.index!, m.index! + m[0].length] as [number, number])
      let spanCursor = 0
      let commentCursor = 0

      function isInsideComment(start: number, end: number): boolean {
        while (commentCursor < commentRanges.length && commentRanges[commentCursor][1] <= start)
          commentCursor++
        const range = commentRanges[commentCursor]
        return !!range && start < range[1] && end > range[0]
      }

      // 字符串里的工具类只在可信时改写：每个带非法字符的 token 都必须是真实工具类。
      // 普通自定义类名（无非法字符）不影响判断。复用已提取的 token，按文本缓存。
      const classListCache = new Map<string, Promise<boolean>>()
      function isClassListSpan(span: Span): Promise<boolean> {
        const text = source.slice(span.start, span.end)
        let cached = classListCache.get(text)
        if (!cached) {
          cached = (async () => {
            for (const token of await extractSpan(text)) {
              if (!hasDirtyChar(token))
                continue
              if (!(await uno.parseToken(token)))
                return false
            }
            return true
          })()
          classListCache.set(text, cached)
        }
        return cached
      }

      const names = [
        ...aliases.keys(),
      ]
      const boundaryReg = names.length
        // 前后瞻防止部分匹配（`p-2.5` 匹配进 `p-2.55`）。匹配到的 `name` 已经去掉开头 `-`，
        // 所以 `-ml-1.5` 只改 `ml-1.5` 部分，源码里的负号原样保留。
        ? new RegExp(`(?<![A-Za-z0-9_])(?:${names.map(escapeRegExp).join('|')})(?![A-Za-z0-9_])`, 'g')
        : null

      const edits: Array<{ start: number, end: number, replacement: string }> = []
      if (boundaryReg) {
        for (const m of source.matchAll(boundaryReg)) {
          const start = m.index!
          const token = m[0]
          const end = start + token.length
          // span 路径：只改写落在 class span 内的出现（#114）
          if (spans) {
            while (spanCursor < spans.length && spans[spanCursor].end <= start)
              spanCursor++
            const span = spans[spanCursor]
            if (!span || start < span.start || end > span.end)
              continue
            // 字符串字面量：带非法字符的 token 必须都是工具类，才改写整段。
            if (span.checkClassList && !(await isClassListSpan(span)))
              continue
          }
          else if (isInsideComment(start, end)) {
            continue
          }
          edits.push({
            start,
            end,
            replacement: aliases.get(token)!,
          })
        }
      }

      // 未编辑的文件按精确 span 回写；已被前面的 transformer 改过的文件，把编辑叠在
      // 当前内容上，从右往左应用，最后用一次整文件 overwrite 回写。
      if (source === s.original) {
        for (const { start, end, replacement } of edits)
          s.overwrite(start, end, replacement)
      }
      else if (edits.length) {
        let out = source
        for (let i = edits.length - 1; i >= 0; i--) {
          const { start, end, replacement } = edits[i]
          out = out.slice(0, start) + replacement + out.slice(end)
        }
        s.overwrite(0, s.original.length, out)
      }
    },
  }
}
