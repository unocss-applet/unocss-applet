# packages/transformer-attributify

小程序端的 attributify 变通实现。替代上游 `@unocss/preset-attributify`。
上游靠运行期属性选择器 `[un-text='']` 工作。小程序 wxss 不支持属性选择器。
本 transformer 在构建期把 `<view text="red" mt-2 />` 编译成 `<view class="text-red mt-2" />`。

## 要点

- `.vue` 走 `@vue/compiler-dom` 解析。`.jsx` / `.tsx` 用 `shared` 的线性扫描器找元素。
  JSX 侧的边界写在 `src/index.ts` 文件头。改代码前先读那段注释。
- 搬进 `class` 的工具类使用和 `presetApplet` 相同的别名规则。
  否则源码类名和生成的 CSS 选择器对不上。共用逻辑在 `../shared`。
- 自动生成的工具类是否合法由 `uno.parseToken` 判定。不要只做正则判断。
- `ignoreAttributes`、`prefixedOnly`、`deleteAttributes`、`ignoreTagPrefixes` 的行为
  由 `src/types.ts` 的 JSDoc 定义。改语义时同步改 JSDoc。
- 属性名只去掉开头的 `prefix`。不要用 `String.replace` 去掉中间出现的同名字符串。
- 值里的变体按最后一个冒号切分。变体可以有多层，例如 `dark:hover:red`。
- 上游 `preset-attributify` 在 66.11 改了 `ignoreAttributes` 与绑定前缀的顺序。
  那是上游自己的提取器。这里不共享代码。

## 测试

```bash
cd ../.. && pnpm vitest run test/transformer-attributify.test.ts
```

快照在 `test/fixtures/output/attributify.vue` 和 `attributify-prefixed-only.vue`。
输入 fixtures 是手写的小程序模板。
改了改写规则要连 fixtures 一起看，不能只 `-u`。
