# packages/preset-uvue

uni-app-x 蒸汽模式（App 平台）的预设。只包 wind3。只输出 App 能编译的 CSS。

## 五条不变量

**`.uvue` 的扫描范围由用户配置决定。** `@unocss/vite` 和 `@unocss/cli` 只读用户配置的 `content.pipeline.include`。预设无法把 `.uvue` 加进去。README 的配置示例必须保留 `content.pipeline.include`。改动这段行为前先跑真实集成。

**选择器守卫在 postprocess 里返回 `[]`。** 返回值是空数组时，这条 util 被丢弃（`packages-engine/core/src/generator.ts` 的 reduce 分支）。不要保留非法选择器。App 编译会直接报错。选择器白名单是 `page`、`.class`、`.a.b`、`.a,.b`。父级只允许 `prefers-color-scheme`。

**preflight 根使用 `page`。** `presetWind3` 不读取 `options.theme`。不能把 `preflightRoot` 放进选项。必须在返回的 preset 上覆盖 `theme.preflightRoot`。上游默认的 `*,::before,::after` 在 App 端非法。

**颜色必须内联。** App 不解析颜色函数里的 CSS 变量。postprocess 先收集同一 util 的 `--un-*-opacity`。然后把它内联到 `rgb()` 或 `hsl()`。然后删除这些变量项。项被删空的 util（如 `bg-opacity-50`）一并丢弃。之后把现代空格语法改成 `rgba()` 或 `hsla()`。preflight 的 `getCSS` 也要包一层，做同样的转换。

**transformer 顺序不能反。** `configResolved` 先注册 `transformerHover`。然后注册 `transformerApplet({ strict: true })`。hover 把 `hover:` 搬进 `hover-class`。applet 再改写字面量。顺序反了会漏掉搬进去的类名。

## 文件分工

| 文件 | 作用 |
| --- | --- |
| `src/index.ts` | `presetUvue`。组装 wind3、preflight、颜色处理和 transformer。 |
| `src/selector.ts` | 选择器白名单、编码和父级媒体查询校验。 |
| `src/color.ts` | 内联透明度变量。把现代颜色语法转成旧语法。 |

## 测试

```bash
cd ../.. && pnpm vitest run test/preset-uvue.test.ts
```

快照 `test/assets/output/preset-uvue-targets.css` 是兼容性结论。改选择器或颜色逻辑后，先看 diff，再更新。`test/preset-uvue.test.ts` 里的 `ruleSelectors` 和 `ENCODED_SELECTOR_PART` 会逐条校验生成的选择器。

## 发布前

这个包只验证到 CSS 生成层。真实 App 编译需要 HBuilderX 蒸汽模式工程。CSS 选择器和属性错误只在 App 构建时暴露。改选择器、颜色或 preflight 后，必须在真实工程里跑一次 App 构建。单测不能替代 App 构建。
