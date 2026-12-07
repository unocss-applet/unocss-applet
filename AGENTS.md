# AGENTS.md

本文件给在这里改代码的 AI agent 使用。人类贡献者看 [CONTRIBUTING.md](./CONTRIBUTING.md)。
两边冲突时以本文件为准，并同步修改 CONTRIBUTING.md。

## 这是什么项目

`unocss-applet` 让 UnoCSS 在 uni-app / Taro 构建的小程序里运行。
它不是 UnoCSS 的 fork。它包住上游 `@unocss/preset-wind3` / `@unocss/preset-wind4`，做三件事：

1. 删除小程序解析不了的规则和变体。
2. 改写选择器里的非法字符。
3. 把源码里的工具类改写成小程序安全的形式。

`examples/` 有两套真实示例：uni-app + Vite，Taro 4 + Webpack5。
小程序端的问题只有跑这两套构建才能发现。单测覆盖不到。

## 环境

- Node 26（`.node-version`）。发布的包要求 `>= 22.12`。
- pnpm 12（`packageManager` 字段）。建议先运行 `corepack enable`。

## 常用命令

```bash
pnpm install          # 安装依赖
pnpm typecheck        # tsc --noEmit
pnpm lint             # eslint .
pnpm test             # vitest watch
pnpm vitest run       # 跑一遍
pnpm test:update      # 更新快照
pnpm build            # 构建所有包

# 真实构建链路。改 preset / transformer / 依赖版本后必须跑。
pnpm build:uni:mp-weixin
pnpm build:uni:h5
pnpm build:taro:weapp
pnpm build:taro:h5
```

## 目录

```
packages/     发布的包。每个包有独立的 AGENTS.md。
examples/     uni-app 与 Taro 示例。端到端验证手段。
test/         单测与快照。test/assets/output/ 是 CSS，test/fixtures/output/ 是改写后的模板。
patches/      依赖补丁。只用于 @unocss/webpack 的 CJS interop 缺陷。
```

## 改代码前必须知道的事

**依赖版本集中在一处。** 所有 `@unocss/*` 版本走 `pnpm-workspace.yaml` 的 catalog。
不要在包的 `package.json` 里写死版本。
升级流程见 CONTRIBUTING.md 的「升级上游 UnoCSS」。流程包括 catalog、
`minimumReleaseAgeExclude`、补丁、peer 范围、快照和文档。

**`@unocss/webpack` 的补丁绑定版本号和产物文件名。**
`patches/@unocss__webpack@<版本>.patch` 改的是 `dist/unplugin-<hash>.cjs` 里的一行 interop。
换 unocss 版本必须重新生成补丁。只改版本号会让补丁静默失配。
Taro 构建会报 `magic_string.default is not a constructor`。
补丁能删的前提是上游自己修好了。

**快照是兼容性结论，不是噪音。**
`test/assets/output/*.css` 记录小程序端会生成什么 CSS。
`pnpm test:update` 之后要逐条看 diff。每一项都要对应上游提交或本次改动。
对不上就是行为变了。先查清楚再提交。
`test/preset-applet-wind4.test.ts` 的 `unmatched` 内联快照是小程序端的已知不支持清单。
它变了，COMPATIBILITY.md 的结论也就变了。

## 性能约束

`transformerApplet` 只从 AST span 里提取候选 token。
它用一条合并正则扫描源码，再用游标查找 span。
不要改回「每个 token 建一条正则扫描全文」的写法。
那会在 token 多、文件大时退化成平方级。
`matchElements` 是线性扫描器。不要改回回溯正则。

## 约定

- 代码、注释、文档都用中文。文件和目录用 kebab-case。
- 注释说明「为什么」，以及「绕过了上游的哪个行为」。不要复述代码。
  引用上游文件时给链接。
- 文档和注释用短句。一句表达一个意思。多用主动语态。
- 跨端改动要同时说明小程序端和 H5 端。
- commit 用 Conventional Commits。scope 用包名，例如 `fix(preset-applet): ...`。
- 不手写 lockfile。用 pnpm 生成。

## 验证标准

改完至少跑 `pnpm lint`、`pnpm typecheck`、`pnpm vitest run`。
碰到下面这些还必须跑对应示例构建：

- 改 `packages/preset-applet`、`shared`，或改 `packages/*/src` 里影响 CSS 生成的逻辑。
- 改 unocss 依赖版本或补丁。
- 改 `examples/*/uno.config.ts`、`vite.config.ts`、`config/index.ts`。
