# packages/preset-applet

项目里最核心的包。
`presetApplet()` 返回改造过的 wind3 或 wind4 preset。
用户配这一条，同时得到选择器改写和源码改写。

## 文件分工

| 文件 | 作用 |
| --- | --- |
| `src/index.ts` | `presetApplet`：选预设、删规则、换变体、注入 postprocess、自动注册 transformer |
| `src/transformers.ts` | `transformerApplet`：把源码里的非法工具类改成 `_a_` 别名，并注册 shortcut |
| `src/variants.ts` | `space-x-*` / `divide-*` / `*:` 的小程序替代实现 |
| `src/types.ts` | 对外选项类型 |

## 不能破坏的不变量

**`postprocess` 同时处理 `selector` 和 `parent`。**
wind3 把复杂变体拍平成复合选择器。只改 `selector` 就够。
wind4 会重构成嵌套形式。类名在 `util.parent` 里。
漏掉 `parent` 时，wxss 引用不到，样式静默失效。
正则要双重转义。传入时 `.` 已经变成 `\.`。

**`questionMark` 规则按 pattern 删除，不按位置删除。**
上游规则会把三元表达式里的 `?` 当成工具类。
`transformerApplet` 把它改成 `_a_` 会损坏脚本代码（#108）。
用 `pop()` 依赖它恰好是数组最后一项。上游追加规则时会漏删。

**wind3 的 `variants` 用下标 1 替换。**
上游 `variants()` 前两项是 `placeholderModifier` 和 `variantSpaceAndDivide`。
66.14.0 仍然如此。
上游在这个位置前面插入新变体时，这里会换错对象。
`test/assets/output/preset-wind3-targets.css` 里 `space-x-*` 的 `>view+view` 会立刻对不上。

**wind3 的 preflight 只覆盖默认根选择器。**
不要重新实现上游 preflight。
上游已支持 `variablePrefix` 和 `preflight: 'on-demand'`。
这里只改 `theme.preflightRoot` 的默认值：
`:not(not),::before,::after` 和 `::backdrop`。用户配置优先。

**wind4 的 `property` preflight selector 必须去掉 `*`。**
小程序写不出通配选择器。
默认是 `*, ::before, ::after, ::backdrop`。改成 `:not(not), ::before, ::after, ::backdrop`。
用户显式写 `property: false` 时不要覆盖。

## transformer 的边界

`transformerApplet` 先解析，再改写。
`.vue` 走 `@vue/compiler-dom`。`.js/.ts/.jsx/.tsx` 走 `oxc-parser`。
它只改这些位置：
- 字符串字面量。带非法字符的 token 必须是真实工具类。
- 模板字符串的静态部分。
- `class` / `hover-class` 属性值。

模板文本是展示内容，不改写。
这些位置不改写：数组下标 `m[1]`、注释、正则、指令表达式、插值里的字符串（#114）。
只有裸片段、WXML、NVUE、HTML 回退到整文件正则。其他文件类型直接跳过。

解析失败时跳过改写，不做「尽力改写」。
宁可漏一个工具类，也不能把脚本改坏。
改这段逻辑前先读 `test/transformer-applet-source-safety.test.ts`。
它固定这些边界和 transformer 执行顺序（用户 transformer 先，applet 后）。

`transformerApplet({ strict: true })` 使用白名单编码。
只保留 `A-Za-z0-9_-`，其余字符都编码。
它同时支持 `.uvue`，供 `@unocss-applet/preset-uvue` 使用。
默认黑名单行为不变。

## 性能设计

候选 token 只从 AST span 里提取。
每个唯一 span 文本只提取一次。同一份结果也用于可信性检查。
所有候选 token 合成一条正则。长 token 排在前面。
源码只扫描一次。span 用排序后的游标查找。
不要改回下面的旧写法：
- 每个 token 建一条正则并扫描全文。
- 用 `spans.find()` 或 `claimed.some()` 做线性查找。

两者都会让大文件退化成平方级。

## 测试

```bash
cd ../.. && pnpm vitest run test/preset-applet-wind3.test.ts test/preset-applet-wind4.test.ts
cd ../.. && pnpm vitest run test/transformer-applet.test.ts test/transformer-applet-source-safety.test.ts test/transformer-applet-directives.test.ts
```

新增工具类覆盖时，加到 `test/assets/preset-wind3-targets.ts` / `preset-wind4-targets.ts`。
然后运行 `pnpm test:update`。
wind4 的已知不支持项记在 `test/preset-applet-wind4.test.ts` 的 `unmatched` 内联快照里。
它变了就是兼容性结论变了。

改完跑 `pnpm build:uni:mp-weixin` 和 `pnpm build:taro:weapp`。
单测只看固定 token 集。真实模板的写法更多。
