# @unocss-applet/preset-uvue

uni-app-x **蒸汽模式**（App 平台）的 [UnoCSS](https://github.com/unocss/unocss) 预设。只支持 TS 和蒸汽模式。不支持 UTS 和 VDOM 模式。

App 平台使用原生渲染。它只支持部分 CSS。`presetUvue` 在 `preset-wind3` 外做四件事：

- 只保留 class 选择器（`.a`、`.a.b`、`.a,.b`）和 `page` 选择器。其他选择器在 postprocess 丢弃，并输出警告。
- 只保留 `prefers-color-scheme` 媒体查询。宽度断点、`@supports`、`@container` 等直接丢弃。
- 把 `--un-*-opacity` 内联成数值。把 `rgb(r g b / a)` 和 `hsl(h s l / a)` 改成 `rgba()` 和 `hsla()`。
- 把 rem 转成 px。把 preflight 挂到 `page`。

`presetUvue` 自动注册 `transformerHover` 和 strict 模式的 `transformerApplet`。

UnoCSS 的 Vite 和 CLI 集成只读用户配置的 `content.pipeline.include`。预设不能修改这个列表。你必须在 `uno.config.ts` 里加入 `.uvue`。不加时，`.uvue` 文件不会被扫描或改写，也不生成 CSS。

注意：`content.pipeline.include` 会替换默认列表。请同时列出其他需要的扩展名。

## 安装

```bash
npm i @unocss-applet/preset-uvue --save-dev # with npm
yarn add @unocss-applet/preset-uvue -D # with yarn
pnpm add @unocss-applet/preset-uvue -D # with pnpm
```

## 使用

```ts
import { presetUvue } from '@unocss-applet/preset-uvue'
import { defineConfig } from 'unocss'

export default defineConfig({
  presets: [
    presetUvue(),
  ],
  content: {
    pipeline: {
      include: [
        /\.uvue($|\?)/,
        // 这个数组会替换默认列表。按工程需要补充其他扩展名。
        /\.(vue|[cm]?[jt]sx?|html?)($|\?)/,
      ],
    },
  },
})
```

在入口文件引入生成的 CSS。入口文件随工程类型变化。常见入口是 `main.ts` 或 `App.uvue`：

```ts
import 'virtual:uno.css'
```

组件默认使用样式隔离策略 2.0 的 `isolated`。全局 class 影响不到组件。组件需要写成：

```ts
defineOptions({
  styleIsolation: 'app',
})
```

## 选项

在 `presetWind3` 的选项外增加：

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `remToPx` | `boolean \| { baseFontSize?: number }` | `true` | 把 rem 转成 px。App 只支持 px 和 rpx。 |
| `normalizeColors` | `boolean` | `true` | 内联透明度变量，并规范颜色语法。 |
| `warnUnsupported` | `boolean` | `true` | 丢弃不支持的选择器时，输出警告。 |
| `preflightRoot` | `string \| string[]` | `['page']` | preflight 的根选择器。 |

`dark` 默认是 `media`。不要改成 `class`。class 模式会生成 `.dark .foo` 后代选择器。蒸汽模式不支持后代选择器。

## 支持范围

| 能力 | 支持 | 说明 |
| --- | :---: | --- |
| 单 class、复合 class、分组选择器 | ✅ | `.a`、`.a.b`、`.a,.b` |
| `page` 选择器 | ✅ | preflight 和页面变量使用 |
| `prefers-color-scheme` | ✅ | 蒸汽模式需要 HBuilderX 5.25+ |
| `px`、`rpx` | ✅ | rem 已自动转成 px |
| `rgba()`、`hsla()` | ✅ | 现代空格语法已转换 |
| 关系选择器（`>`、`+`、`~`、后代） | ❌ | `space-*`、`divide-*`、`group-*`、`peer-*`、`*:` 都被丢弃 |
| 伪类、伪元素 | ❌ | `hover:` 由 `transformerHover` 搬到 `hover-class`。其他伪类丢弃。 |
| 属性选择器、attributify | ❌ | App 不支持 |
| 宽度媒体查询 | ❌ | `sm:`、`md:` 等断点无效 |
| wind4 | ❌ | wind4 依赖 `color-mix`、`@property`、`@supports` |

## 其他限制

- 文字样式必须写在 `<text>` 上。App 样式不继承。
- flex 默认方向是 `column`。Web 默认方向是 `row`。
- 单 class 的覆盖顺序按元素上的 class 属性顺序。Web 按样式表顺序。冲突的工具类可能跨端不一致。
- 运行时拼接的类名不会被扫描。请写完整类名，或使用 `safelist`。
- `bg-opacity-*` 这类只设置透明度变量的工具类会被丢弃。请改用 `bg-red-500/50`。
- 组件默认 `isolated`。全局工具类不会进入组件。请显式设置 `styleIsolation: 'app'`。
- 不支持 UTS 脚本和 VDOM 模式。

## 验证

```bash
cd ../.. && pnpm vitest run test/preset-uvue.test.ts
```

测试固定以下不变量：

- 输出选择器只含 class、复合 class、分组和 `page`。
- 输出只含 `prefers-color-scheme` 媒体查询。
- 输出不残留 `rem`。
- 颜色函数里不残留 `--un-*-opacity`。
- `.uvue` 的类名按白名单编码。
