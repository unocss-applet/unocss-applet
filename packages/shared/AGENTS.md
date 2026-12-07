# packages/shared

`private: true`。不发布，不参与构建。
`preset-applet`、`transformer-attributify`、`transformer-hover` 用相对路径 `../../shared/src` 直接引用源码。

## 文件

`src/constants.ts` 的 `UNSUPPORTED_CHARS` 是「小程序类名里不能出现哪些字符」的唯一来源。
改这张表等于同时改三件事：

1. `presetApplet` 的 postprocess 把字符换成 `_<名称>_`。
2. `transformerApplet` 据此把源码 token 改成别名。
3. `transformerHover` 搬移时使用同一套判断。

三处共用 `encodeAppletChar`。不同非法字符必须使用不同名称。
否则分数和小数等工具类会碰撞。
漏改一处会出现「源码改写了、CSS 没改写」或相反的错位。

`src/markup.ts` 是标记扫描器和属性解析工具。
`matchElements` 是线性扫描器。不要改回回溯正则。
`src/helper.ts` 的 `encodeNonSpaceLatin` 把非 ASCII 字符编码成字符码。
` $$ ` 是 UnoCSS shortcut 的组合分隔符，`$` 和空格保留不编码。
否则选择器结构会被破坏。

## 注意

- 这里没有测试文件。覆盖它的用例在 `test/utils.test.ts` 和各 transformer 的测试里。
  加函数时在那个测试里补一条。
- 因为是源码级引用，改完不用 `pnpm build` 就能测试。
  打包后的 `dist` 会把它内联进各个包。发布前要重新构建全部包（`pnpm build`）。
