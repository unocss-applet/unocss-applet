# 兼容性说明

本文件说明 `unocss-applet` 与上游 [UnoCSS](https://github.com/unocss/unocss) 各 preset / transformer / extractor 的兼容关系，并给出小程序端不可用时的替代或变通方案。

`unocss-applet` **不是** UnoCSS 的 fork，而是对 `@unocss/preset-wind3` / `@unocss/preset-wind4` 的包裹层。小程序端的兼容由两处配合实现：

- **`presetApplet` 的 postprocess**：在生成 CSS 时把选择器里的非法字符（`. : [ / % ! # ( ) ...`）按英文名称编码为 `_<名称>_`（如 `/` → `_slash_`、`.` → `_dot_`），避免不同标点产生相同类名，并把非 ASCII（如中文）编码为字符码。升级编码格式后需完整重建模板和 CSS；启用本 preset 的 H5 端也使用同一规则。
- **`transformerApplet`（由 `presetApplet` 自动注入）**：把源码里能放类名的位置（模板 `class` / `hover-class` 属性、`:class` 表达式里的字符串字面量、`.js/.ts` 字符串等）中的非法字符工具类（如 `py-3.5`、`bg-[url(...)]`）改写为 applet 安全别名，并注册为 shortcut 指回原始工具类。改写前会先解析代码（`.vue` 用 Vue 模板编译器、`.js/.ts/.jsx/.tsx` 用 oxc），所以可执行代码不会被碰：数组下标 `m[1]`、注释、正则、`@click` 等指令表达式和插值 `{{ }}` 里的字符串都保持原样（[#114](https://github.com/unocss-applet/unocss-applet/issues/114)）。已知类型的文件解析失败时直接跳过改写（宁可漏一个工具类，也不损坏脚本）。完整边界见 [`packages/preset-applet/README.md`](./packages/preset-applet/README.md) 的「源码改写规则」。

模板文本和 custom block 文本不改写。字符串里的工具类只在可信时改写：带非法字符的 token 必须都是真实工具类。URL 和路径保持原样，自定义类名照常保留。

两者闭环后，绝大多数 wind3/wind4 工具类可在小程序端正常使用。解析失败或无法识别的文件类型（Markdown、`?vue&type=custom` 等）不改写。只有裸片段、WXML、NVUE、HTML 回退到整文件正则。

与 `transformerHover` 组合时，实际执行顺序是 hover 先（用户 transformers 在前）、applet 后（preset 注入在后）：hover 先把 `hover:` token 搬进 `hover-class`，applet 只处理剩余 token，不会与 hover 的编辑重叠。这一顺序不变量由 `test/transformer-applet-source-safety.test.ts` 固定。

## uni-app-x 蒸汽模式（App）

`@unocss-applet/preset-uvue` 面向 uni-app-x **蒸汽模式 + TS**。不支持 UTS 和 VDOM 模式。

`@unocss/vite` 和 `@unocss/cli` 只读用户配置的 `content.pipeline.include`。预设不能加入 `.uvue`。用户必须在 `uno.config.ts` 里加入 `.uvue`，否则 `.uvue` 不会被扫描，也不生成 CSS。`content.pipeline.include` 会替换默认列表，请同时保留其他需要的扩展名。

App 平台使用原生渲染。CSS 规则和 Web、小程序不同。preset 只输出以下内容：

| 能力 | 支持 | 说明 |
| --- | :---: | --- |
| class、复合 class、分组选择器 | ✅ | `.a`、`.a.b`、`.a,.b` |
| `page` 选择器 | ✅ | preflight 和页面变量 |
| `prefers-color-scheme` | ✅ | 蒸汽模式需要 HBuilderX 5.25+ |
| `px`、`rpx` | ✅ | rem 自动转成 px |
| `rgba()`、`hsla()` | ✅ | 转换现代空格和斜杠语法 |
| 关系选择器 | ❌ | `space-*`、`divide-*`、`group-*`、`peer-*`、`*:` 被丢弃 |
| 伪类、伪元素 | ❌ | `hover:` 由 `transformerHover` 搬到 `hover-class`。其他伪类丢弃。 |
| 属性选择器、attributify | ❌ | App 不支持 |
| 宽度媒体查询 | ❌ | `sm:`、`md:` 等断点无效 |
| wind4 | ❌ | `color-mix`、`@property`、`@supports` 不可用 |

其他限制：

- 组件默认 `isolated`。全局工具类影响不到组件。组件需要 `defineOptions({ styleIsolation: 'app' })`。
- 文字样式必须写在 `<text>` 上。App 样式不继承。
- flex 默认方向是 `column`。
- 单 class 覆盖顺序按元素上的 class 属性顺序。Web 按样式表顺序。
- 运行时拼接的类名不会被扫描。请使用完整类名或 `safelist`。
- `bg-opacity-*` 等只设置透明度变量的工具类会被丢弃。请使用 `bg-red-500/50`。
- CSS 交付方式、组件样式隔离和真实 App 编译必须在 HBuilderX 蒸汽模式工程里验证。单测只覆盖 CSS 生成。

## 版本支持

`unocss-applet` 当前验证的 UnoCSS 版本是 [`66.14.0`](https://github.com/unocss/unocss/releases/tag/v66.14.0)。`66.13.0`、`66.13.1` 与 `66.14.0` 均已确认支持。`peerDependencies.unocss` 允许下游使用 `>=66.10.1 <66.15.0`，即 66.10 到 66.14 之间的任意版本。

- 本仓库的开发与测试环境使用 `~66.14.0`。catalog 当前解析到 `66.14.0`。下游按需要取区间内的版本。超出区间时，装包工具给出 peer 警告。
- wind3 的生成结果在 66.10.1 到 66.14.0 之间逐字节相同。`test/assets/output/preset-wind3-targets.css` 在本次升级中没有变化。
- wind4 的生成结果有差异。66.11 起，规则排序不再受 token 顺序影响。66.12 起，任意 CSS 变量颜色直接输出 `var(--x)`。`order-first` 改为 `-9999`。66.13 起，主题变量按 key 排序。`contain-*` 的变量名按 `size` / `layout` / `paint` / `style` 归一。66.13.1 起，默认 `variantApplyOrder: 'left-to-right'`。容器查询输出 `@container (width >= 24rem)`。66.14.0 起，支持裸 `data-*` 变体。data/aria 属性值在需要时加引号。`test/assets/output/preset-wind4-targets.css` 因此新增 2 条 `data-dropdown` 规则。
- 66.14.0 包含上游引擎的性能优化（token 解析、规则与变体分派、CSS 生成）。本仓库不依赖这些内部实现。
- 需要 Node.js `>= 22.12`。原因：本包 `transformer-attributify` / `transformer-hover` 的运行时依赖 `magic-string@1.x` 只提供 ESM 入口。CJS 链路（如 Taro webpack 的 `@unocss/webpack`）依赖 Node 22.12 起默认支持的 `require(esm)`。
- **Taro（Webpack/CJS 链路）已知上游缺陷**：unocss 自 66.8 起，`@unocss/webpack` 的 CJS 产物外部依赖 ESM-only 的 `magic-string@1.x`。它的 interop 在 `require(esm)` 返回的命名空间上取错 default。构建报 `magic_string.default is not a constructor`。uni-app/Vite 走 ESM 入口，不受影响。本仓库用 [`patches/@unocss__webpack@66.14.0.patch`](./patches/@unocss__webpack@66.14.0.patch) 修复 Taro 示例构建。CI 会构建 `build:taro:weapp` / `build:taro:h5`。上游修复后删除该补丁。直接使用 `@unocss/webpack@66.8+` 的 Taro 项目会命中同样问题。可参考该补丁处理。补丁改的是产物里的 chunk 文件。文件名跟着版本变（66.10.1 是 `dist/unplugin-DZWdE8SL.cjs`，66.12.0 是 `dist/unplugin-BGwGRfkV.cjs`，66.13.0 是 `dist/unplugin-3TNVNVlj.cjs`，66.13.1 是 `dist/unplugin-CLLHKpKf.cjs`，66.14.0 是 `dist/unplugin-DmM91Spx.cjs`）。升级时用 `pnpm patch` 重新生成。只改 `patchedDependencies` 里的版本号会让补丁失配。
- 下表矩阵基于 66.14.0 验证。上游 minor/patch 升级通常兼容。主版本升级需重新验证。
- 下方各 preset/transformer 的「支持 / 部分支持 / 不支持」结论均针对此版本。

### unocss-applet 与 UnoCSS / Node.js 版本对应

各版本 `unocss-applet` 实际验证对应的 UnoCSS 版本如下（依据各 git tag 与 npm 发布的 `peerDependencies` / `engines`）：

| unocss-applet | unocss | Node.js | 说明 |
| --- | --- | --- | --- |
| `0.18.0` | `>=66.10.1 <66.15.0` | `>=22.12` | 验证基于 66.14.0；catalog 升到 `~66.14.0`；源码改写改为单次正则匹配与按 span 提取，大文件约快 20 倍；修复 attributify 的多层变体值和属性名中间前缀。 |
| `0.17.0` | `>=66.10.1 <66.14.0` | `>=22.12` | 验证基于 66.13.1；新增 `@unocss-applet/preset-uvue`；strict 类名编码；加固类名别名与 uvue 扫描。 |
| `0.16.3` | `>=66.10.1 <66.14.0` | `>=22.12` | 验证基于 66.13.1；修复 wind4 的 `important` 与 `variablePrefix`，保留上游 postprocess。 |
| `0.16.2` | `>=66.10.1 <66.14.0` | `>=22.12` | 验证基于 66.13.0；wind4 快照随上游主题变量排序与 `contain-*` 修复同步。 |
| `0.16.1` | `>=66.10.1 <66.13.0` | `>=22.12` | 修复 `[&>view]:` 这类含 `>` 的任意变体被丢弃（[#115](https://github.com/unocss-applet/unocss-applet/issues/115)）。 |
| `0.16.0` | `>=66.10.1 <66.13.0` | `>=22.12` | peer 从 `~66.10.1` 改为区间。验证基于 66.12.0。 |
| `0.15.0` – `0.15.1` | `~66.10.1` | `>=22.12` | 本包声明 `engines.node`。 |
| `0.14.0` | `~66.8.1` | `>=22.12` | 本包声明 `engines.node`。 |
| `0.13.8` | `~66.7.5` | 未声明 | 0.14.0 前未声明 `engines`。发布基于 Node 22 LTS。 |
| `0.13.0` – `0.13.7` | `~66.7.4` | 未声明 | 0.13.0 起 peerDependencies 从 `>=66.0.0` 收紧为 `~66.7.4`。上游发布包自 66.7.0 起不再声明 `engines`。 |
| `0.12.2` | `>=66.0.0` | `>=14`（上游声明） | 0.12.x 唯一发布版。实际开发与测试基于 66.4。 |
| `0.10.0` – `0.11.0` | `>=66.0.0` | `>=14`（上游声明） | 实际开发与测试基于 66.0。 |
| `0.8.3` – `0.9.0` | `>=0.62` | `>=14`（上游声明） | 发布环境 Node 18。 |
| `0.8.0` – `0.8.2` | `>=0.59` | `>=14`（上游声明） | |
| `< 0.8.0` | — | — | 未声明 `peerDependencies.unocss`。 |

0.12.x 及更早版本允许的 `>=66.0.0` / `>=0.62` 是宽松下限，未逐一验证上限；如遇生成异常，请优先按上表对齐 UnoCSS 版本。

## Presets 兼容矩阵

> 上游 preset 列表见 <https://github.com/unocss/unocss/tree/main/packages-presets>。

| 上游 Preset | 小程序端 | H5 端 | 说明与变通 |
| --- | :---: | :---: | --- |
| `preset-mini` | ✅ 包裹 | ✅ | 由 `presetApplet({ preset: 'wind3' })` 内部包含；无需单独使用。 |
| `preset-wind3` | ✅ 包裹 | ✅ | `presetApplet` 默认即基于 wind3，等价于 wind3。 |
| `preset-wind4` | ⚠️ 部分支持 | ✅ | `presetApplet({ preset: 'wind4' })`。wind4 的新语法（`text-[...]`、`c-*`、`border-*`、`rounded-1/2` 等）在 applet 下存在已知生成失败项，完整清单见 [`test/preset-applet-wind4.test.ts`](./test/preset-applet-wind4.test.ts) 的 `unmatched` 内联快照。**推荐使用 `wind3`**（默认）。 |
| [`preset-attributify`](https://unocss.dev/presets/attributify) | ❌ 不支持 | ✅ | 运行期依赖属性选择器 `[un-text=""]`，小程序 wxss 不支持。**变通**：小程序端改用本仓库 [`transformerAttributify`](./packages/transformer-attributify)，把属性编译进 `class=""`；H5 端仍用上游 `presetAttributify`。两套 example 均按此 if/else 分支配置。写法取舍见下文「关于 attributify 的写法建议」。 |
| [`preset-tagify`](https://unocss.dev/presets/tagify) | ❌ 不支持 | ✅ | 生成 `<marker>` 标签选择器，小程序不支持自定义标签选择器。无内置变通。 |
| [`preset-icons`](https://unocss.dev/presets/icons) | ✅ 支持 | ✅ | 生成 `.i-xxx` 类名（`background-image` / `mask`），不依赖属性选择器。两套 example 均直接加载上游 `presetIcons`，无需额外处理。 |
| [`preset-typography`](https://unocss.dev/presets/typography) | ❌ 不支持 | ✅ | 重度使用 `:where` / `:is` / `:not` 与后代选择器，小程序不支持。无内置变通，建议手写 prose CSS 或使用 [`@unocss-applet/reset`](./packages/reset) 的 tailwind preflight。 |
| [`preset-web-fonts`](https://unocss.dev/presets/web-fonts) | ⚠️ 受限 | ✅ | 通过 `@import` / `@font-face` 引入外链字体，小程序对外链字体支持因平台而异（通常需 `wx.loadFontFace` 或本地字体）。H5 端正常。 |
| [`preset-rem-to-px`](https://unocss.dev/presets/rem-to-px) | ✅ | ✅ | 与本仓库 [`presetRemRpx`](./packages/preset-rem-rpx) 功能重叠。小程序端用 `presetRemRpx({ mode: 'rem2rpx' })`，H5 端用 `presetRemRpx({ mode: 'rpx2rem' })`，两端共用一份配置。 |
| [`preset-legacy-compat`](https://unocss.dev/presets/legacy-compat) | ✅ 支持 | ✅ | 纯兼容性规则（如逗号分隔颜色），不引入小程序不兼容的选择器，可叠加使用。 |
| `preset-uno` / `preset-wind`（deprecated） | — | — | 上游已废弃，本项目不涉及。 |

## Transformers 兼容矩阵

| Transformer | 小程序端 | H5 端 | 说明与变通 |
| --- | :---: | :---: | --- |
| [`transformer-variant-group`](https://unocss.dev/transformers/variant-group) | ✅ 支持 | ✅ | 纯源码展开（`foo-(bar baz)` → `foo-bar foo-baz`），输出标准 class，可被 `presetApplet` 的 postprocess 再处理。两套 example 未启用，但可放心叠加。 |
| [`transformer-directives`](https://unocss.dev/transformers/directives) | ❌ 不支持 | ✅ | `@apply` / `@screen` 在 UnoCSS 的 generator 上下文里无法把声明绑定到自定义选择器（`.foo { @apply p-2; }` 只产出 `.p-2{...}`，`.foo` 包裹丢失），且小程序构建链不注入 UnoCSS 插件层来补救；`@screen` / `theme()` 等则被静默丢弃。H5 端配合 UnoCSS Vite/Webpack 插件可用。 |
| [`transformer-compile-class`](https://unocss.dev/transformers/compile-class) | ⚠️ 需验证 | ✅ | 把 `:uno: xxx` 编译为 hash shortcut。hash 类名本身 applet 安全，但与 `transformerApplet` 叠加时需实际测试两者执行顺序与最终选择器是否符合预期。 |
| [`transformer-attributify-jsx`](https://unocss.dev/transformers/attributify-jsx) | ➡️ 不适用 | ➡️ 不适用 | 面向 JSX/TSX 的无值 attributify，依赖运行期 `presetAttributify`，小程序端不可用。uni-app（Vue3）与 Taro React（JSX/TSX）均使用本仓库 `transformerAttributify`（已支持 `.vue`/`.jsx`/`.tsx`，JSX 端注入 `className`）。 |
| 本仓库 `transformerAttributify` | ✅ 官方变通 | ➡️ 不需要 | 小程序端 Attributify 的官方实现，把 `.vue` / `.jsx` / `.tsx` 模板里的属性编译进 `class=""`（JSX 端注入 `className`）。只在沿用 attributify 写法时需要，写法取舍见下文「关于 attributify 的写法建议」。 |
| 本仓库 [`transformerHover`](./packages/transformer-hover) | ✅ 官方变通 | ➡️ 不需要 | 把 `hover:` 工具类改写到原生 `hover-class` 属性（`view`/`button` 按下态）。`hover-class` 仅支持字符串，transformer 自动合并并去前缀。**仅小程序端启用**——H5 端 `:hover` 原生可用，启用反而失效。 |

## Extractors

`extractor-pug` / `extractor-mdc` / `extractor-svelte` / `extractor-arbitrary-variants` 均面向特定模板语言（Pug / MDC / Svelte / 任意变体），与小程序（uni-app `.vue` / Taro 模板）无关，不适用。`presetApplet` 已通过 postprocess + transformer 覆盖了小程序模板的提取与改写。

## 推荐配置

两套 example 均采用统一的「小程序 / H5 分支」模式，可直接参照：

- [`examples/uni-app/uno.config.ts`](./examples/uni-app/uno.config.ts)
- [`examples/taro/uno.config.ts`](./examples/taro/uno.config.ts)

核心模式（以 uni-app 为例）：

```ts
const isApplet = process.env?.UNI_PLATFORM?.startsWith('mp-') ?? false

if (isApplet) {
  // 小程序端：presetApplet + rem2rpx + transformerAttributify（替代上游 presetAttributify）
  presets.push(presetApplet())
  presets.push(presetRemRpx()) // rem2rpx
  transformers.push(transformerAttributify({
    ignoreAttributes: ['block']
  }))
}
else {
  // H5 端：presetApplet + rpx2rem + 上游 presetAttributify（直接可用）
  presets.push(presetApplet())
  presets.push(presetRemRpx({ mode: 'rpx2rem' }))
  presets.push(presetAttributify())
}

// icons 两端通用，始终加载
presets.push(presetIcons({ scale: 1.2, warn: true, /* ... */ }))
```

**各段作用：**

| 配置项 | 小程序端 | H5 端 | 作用 |
| --- | --- | --- | --- |
| `presetApplet` | ✅ 必需 | ✅ 必需 | 包裹 wind3/wind4，注入 postprocess + transformerApplet，处理非法字符。 |
| `presetRemRpx` | `rem2rpx`（默认） | `rpx2rem` | 两端 rem/rpx 互转，共用一份样式。 |
| `transformerAttributify` | ➡️ 仅在沿用 attributify 写法时需要 | ➡️ 不需要 | 小程序 attributify 变通方案，处理 `.vue` / `.jsx` / `.tsx`。 |
| `presetAttributify`（上游） | ❌ 不可用 | ➡️ 仅在沿用 attributify 写法时需要 | H5 端 attributify 运行期支持。 |
| `presetIcons`（上游） | ✅ 可选 | ✅ 可选 | 图标，两端通用。 |

### 关于 attributify 的写法建议

上游作者 Anthony Fu 给 AI agent 的 UnoCSS 规则是：项目配置不清楚时避免使用 attributify 等高级特性，优先写基础的 `class`（[`antfu/skills` 的 UnoCSS skill](https://github.com/antfu/skills/blob/main/skills/unocss/SKILL.md)，基于 UnoCSS v66.10.5，生成于 2026-09-25；规则原文在该仓库的 `instructions/unocss.md`）。按这个定位，attributify 是需要明确约定才用的写法，默认写字面 `class`。

对本仓库的含义：

- `presetAttributify`（H5）与 `transformerAttributify`（小程序）继续维护，服务沿用了 attributify 的已有代码，以及团队里明确决定要用的项目。
- 小程序端多一层构建期改写（模板属性 → `class=""`），排查样式问题时既要看模板改写结果，也要看生成的 wxss；`class` 写法不经过这一步。
- 新写的模板按 `class="flex gap-2"` 组织即可，上面「推荐配置」里的 attributify 分支属于能力演示。

## 小程序端已知的非兼容点

除上表外，下列 wind3/wind4 工具类在小程序端**不生成**或行为不同，源于小程序本身的选择器/语法限制：

- `space-x-*` / `space-y-*` / `divide-*`：上游用 `> * + *`，applet 改写为枚举元素选择器（默认 `view`/`button`/`text`/`image`），可通过 `presetApplet({ betweenElements })` 自定义元素列表。
- `*:` 通配变体：上游 `> *` 在 applet 展开为枚举元素选择器（同上，可通过 `wildcardElements` 自定义）。
- wind4 新增的若干语法（见上文 wind4 行）。

## 伪类变体写法

结构性伪类（`:first-child` / `:last-child` / `:nth-child` 等）的变体名遵循上游 UnoCSS / Tailwind 的约定——**变体 key 与 CSS 伪类名并不相同**，这是上游 `PseudoClasses` 表决定的，并非小程序引入的不兼容。下表列出常用写法：

| 期望语义 | 正确写法 | 错误写法（不生成样式） |
| --- | --- | --- |
| `:first-child` / `:not(:first-child)` | `first:` / `not-first:` | ~~`first-child:` / `not-first-child:`~~ |
| `:last-child` / `:not(:last-child)` | `last:` / `not-last:` | ~~`last-child:` / `not-last-child:`~~ |
| `:only-child` / `:not(:only-child)` | `only-child:` / `not-only-child:` | ~~`only:` / `not-only:`~~ |
| `:first-of-type` / `:not(:first-of-type)` | `first-of-type:` / `not-first-of-type:` | |
| `:last-of-type` / `:not(:last-of-type)` | `last-of-type:` / `not-last-of-type:` | |
| `:only-of-type` / `:not(:only-of-type)` | `only-of-type:` / `not-only-of-type:` | |
| `:nth-child(2n)` 等 | `[&:nth-child(2n)]:`（任意值变体） | ~~`nth-child-2n:`~~ |

任意值形式 `[&:nth-child(2n)]:` 经英文名称别名化后在小程序端可用；其余变体同理。详见 [#52](https://github.com/unocss-applet/unocss-applet/issues/52)。

### 子选择器 / 后代选择器任意变体

任意变体括号里的 `>`（子选择器）和空格（后代选择器）都能用：类名里的 `&`、`>`、`[`、`]`、`:` 按英文名称变成 `_<名称>_` 别名，选择器结构里的 `>` 和空格两个组合符原样保留，小程序 wxss 都支持。

| 写法 | 生成的选择器 | 说明 |
| --- | --- | --- |
| `[&>view]:text-red` | `._lbracket__ampersand__gt_view_rbracket__colon_text-red>view` | 只作用于直接子元素 |
| `[&_view]:text-red` | `._lbracket__ampersand__view_rbracket__colon_text-red view` | 作用于所有后代 |

`0.13.2` – `0.16.0` 期间，为挡掉 HTML 标签残渣而加的过滤把含 `>` 的 token 一并拒掉，`[&>view]:` 在源码里不被改写，类名与 wxss 对不上，样式静默失效；`0.16.1` 起只拒绝括号外的 `<` / `>`（[#115](https://github.com/unocss-applet/unocss-applet/issues/115)）。

### `hover:` 变体（小程序原生 `hover-class`）

小程序不支持 `:hover` 伪类，原生 `view`/`button` 通过字符串属性 `hover-class` 表达按下态。`hover:bg-red` 这类工具类经英文名称别名化后生成的 CSS 仍带 `:hover`，在小程序端被静默丢弃。使用本仓库 [`transformerHover`](./packages/transformer-hover) 把 `hover:` 工具类从 `class` 移到 `hover-class`（自动去前缀、合并既有值），即可在小程序端生效：

```html
<div class="hover:bg-red hover:text-xl"/>
⬇ transformerHover
<div hover-class="bg-red text-xl"/>
```

**移动条件**：仅当 `hover:` 去前缀后的 body 是一个**无进一步变体限定符**的纯工具类时才移动（即 body 的顶层 `:` 必须位于 `[...]` 任意值组之内，例如 `bg-[url(http://x)]` 的 `:` 算合法）。前导 `!` important 修饰符会保留并随 body 一起移动（`!hover:bg-red` → `hover-class="!bg-red"`）。

**限制（不会被移动）**：

- 变体限定符（任意一侧）：`dark:hover:`、`md:hover:`、`hover:dark:`、`hover:focus:`、`hover:peer-focus:` 等——`hover-class` 无法表达 dark/focus/media/peer 限定。
- 动态 `:class="[cond ? 'hover:a' : 'hover:b']"` / `className={[...]}` 表达式内的 `hover:` 字符串字面量——正则无法可靠解析 JS 表达式。
- body 不被 UnoCSS 识别为工具类的 `hover:`（如 `hover:notarealthing`）。

上述情况需手动写 `hover-class`。详见 [#19](https://github.com/unocss-applet/unocss-applet/issues/19)。
