# 贡献指南

感谢你对 unocss-applet 的兴趣！本文档介绍项目架构与开发流程，帮助你快速参与贡献。

## 项目简介

unocss-applet 让 [UnoCSS](https://github.com/unocss/unocss) 能在 uni-app、Taro 构建的小程序中运行，兼容小程序不支持的语法（`~`、`/`、`:()` 等选择器字符，以及 `space-x-*`、`divide-*` 等依赖后代/伪元素的工具类）。它**不是** UnoCSS 的 fork，而是通过包裹上游 `@unocss/preset-wind3` / `@unocss/preset-wind4` 并注入转换器来工作。

### 环境要求

| 依赖 | 版本 |
| --- | --- |
| Node | 26（见 `.node-version`）；发布的包要求 `>= 22.12`（见各包 `engines`） |
| pnpm | 12（见 `package.json` 的 `packageManager`） |

建议启用 [corepack](https://nodejs.org/api/corepack.html) 自动切换 pnpm 版本：`corepack enable`。

### 技术栈

- **Monorepo**：pnpm workspace + [catalog](https://pnpm.io/catalogs) 集中管理依赖版本（`pnpm-workspace.yaml`）
- **构建**：[tsdown](https://github.com/rolldown/tsdown)
- **测试**：[vitest](https://vitest.dev/)（快照位于 `test/assets/output/`、`test/fixtures/output/`）
- **Lint**：[@antfu/eslint-config](https://github.com/antfu/eslint-config)
- **示例**：uni-app（Vue3 + Vite）、Taro 4（React + Webpack5）

### 目录结构

```
.
├── packages/                # 发布的包
│   ├── unocss-applet/       # 主包，聚合入口
│   ├── preset-applet/       # 默认预设，包裹 wind3/wind4
│   ├── preset-rem-rpx/      # rem <-> rpx 互转
│   ├── transformer-attributify/  # 小程序 Attributify 模式
│   ├── transformer-hover/   # hover: → 原生 hover-class
│   ├── shared/              # private，源码级内部模块（不发布）
│   └── reset/               # 纯 CSS reset 集合（无构建）
├── examples/                # 集成示例
│   ├── uni-app/             # uni-app + Vue3 + Vite
│   └── taro/                # Taro 4.2 + React + Webpack5
├── test/                    # 单元测试与快照
├── patches/                 # 依赖补丁（当前：@unocss/webpack CJS interop 修复）
├── pnpm-workspace.yaml      # workspace 与 catalog 定义
└── package.json
```

### 架构图

下图展示包之间的依赖关系。实线为 `workspace:*` 包依赖，粗线为 npm registry 依赖（版本经 `catalog:` 统一管理），虚线为源码内相对路径导入（不产生包依赖）。

```mermaid
graph TD
  app["unocss-applet<br/>主包·聚合入口"]
  preset["preset-applet<br/>包裹 wind3/wind4"]
  remrpx["preset-rem-rpx<br/>rem / rpx 互转"]
  attr["transformer-attributify<br/>Attributify 模式"]
  hover["transformer-hover<br/>hover: → 原生 hover-class"]
  shared["shared<br/>private 源码模块（不发布）"]
  reset["reset<br/>纯 CSS 集合（无构建）"]

  core[["@unocss/core"]]
  wind3[["@unocss/preset-wind3"]]
  wind4[["@unocss/preset-wind4"]]
  mini[["@unocss/preset-mini"]]
  ms["magic-string"]

  app -->|workspace| preset
  app -->|workspace| remrpx
  app -->|workspace| attr
  app -->|workspace| hover

  preset ==>|npm| core
  preset ==>|npm| wind3
  preset ==>|npm| wind4
  preset -.->|相对路径导入 ../../shared/src| shared

  attr ==>|npm| core
  attr ==>|npm| ms

  hover ==>|npm| core
  hover ==>|npm| ms

  wind3 ==>|传递依赖| mini
  wind4 ==>|传递依赖| mini
```

**关键点：**

- `unocss-applet` 是聚合入口，对外暴露 `presetApplet`、`presetRemRpx`、`transformerAttributify`、`transformerHover`。
- `preset-applet` 通过调用上游 `presetWind3` / `presetWind4`、按规则形态过滤删除 `questionMark` 规则（不依赖其在数组中的位置）、替换 `variantSpaceAndDivide` 变体，并注入小程序专用的 `postprocess`（编码选择器非法字符）来工作。
- `shared` 是 `private` 包，仅通过相对路径被 `preset-applet` 引用，不发布到 npm。
- `reset` 是纯静态 CSS，直接发布 `taro/` 和 `uni-app/` 目录，无构建步骤。

### 各包职责

| 包 | 职责 |
| --- | --- |
| `unocss-applet` | 主包，聚合并重新导出 preset 与 transformer。 |
| `preset-applet` | 默认预设。包裹 `@unocss/preset-wind3`/`wind4`，移除小程序不兼容的规则与变体，注入选择器编码 postprocess。支持 `preset: 'wind3' \| 'wind4'`。 |
| `preset-rem-rpx` | 在 `rem2rpx`（小程序端）与 `rpx2rem`（H5 端）间转换，使同一份样式适配两端。 |
| `transformer-attributify` | 为小程序启用 Attributify 模式（把 `text="red"` 转成 `class="text-red"`），因为小程序不支持属性选择器生成的写法。 |
| `transformer-hover` | 把 `hover:` 工具类改写到原生 `hover-class` 属性（小程序不支持 `:hover` 伪类）。仅小程序端启用。 |
| `reset` | CSS reset 集合（tailwind、normalize、sanitize 等），每个文件含 uni-app / Taro 条件编译注释，区分 H5 与小程序端规则。 |

> preset / transformer 与上游 UnoCSS 的兼容关系、不支持项及变通方案详见 [`COMPATIBILITY.md`](./COMPATIBILITY.md)。

### 开发流程

```bash
# 1. 安装依赖
pnpm install

# 2. 开发模式（watch 模式持续重建 dist，源码改动实时生效）
pnpm dev

# 3. 构建所有包
pnpm build

# 4. 类型检查
pnpm typecheck

# 5. Lint（自动修复）
pnpm lint:fix

# 6. 测试（watch 模式）
pnpm test
# 更新快照
pnpm test:update
```

#### 调试示例

修改 preset/transformer 后，可在真实集成环境验证：

```bash
# uni-app
pnpm play:uni:mp-weixin   # 小程序
pnpm play:uni:h5           # H5

# Taro 4
pnpm play:taro:weapp
pnpm play:taro:h5
```

> 小程序端编译依赖原生工具链与平台插件，真机预览需在微信开发者工具中完成。

### 贡献规范

#### Commit message

遵循 [Conventional Commits](https://www.conventionalcommits.org/)：

```
feat(preset-applet): support wind4 property preflight
fix(reset): wrap form rules with ifdef H5
docs: add architecture diagram to CONTRIBUTING
chore(deps): bump unocss to 66.8
```

类型前缀：`feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`chore`、`ci`。

#### PR 流程

1. Fork 仓库并从 `main` 切出特性分支。
2. 确保 `pnpm typecheck`、`pnpm lint`、`pnpm test` 全部通过。
3. 若改动影响生成 CSS，用 `pnpm test:update` 更新快照，并在 PR 描述中说明 diff 的合理性。
4. 关联相关 issue。

#### 添加测试

测试位于 `test/`，快照位于 `test/assets/output/`（CSS）与 `test/fixtures/output/`（Vue 文件）。新增工具类或修复 bug 时：

- 新增的工具类目标可加入 `test/assets/preset-wind3-targets.ts` / `preset-wind4-targets.ts`。
- 运行 `pnpm test:update` 生成快照，核对 diff 确认符合预期。
- `unmatched` 列表（wind4 测试中的 inline snapshot）记录已知无法生成的目标，变更时同步更新。

### 关于 reset 的同步

`@unocss-applet/reset` 为**手工同步**，无自动脚本：

- `tailwind.css` 上游对应 UnoCSS 内置的 Tailwind preflight，需定期对照 `@unocss/reset/tailwind.css` 同步。
- `normalize.css`、`modern-normalize.css`、`sanitize.css`、`eric-meyer.css`、`button-after.css` 是各自独立项目的快照，与 UnoCSS 版本无关。
- 同步时注意：表单/浏览器兼容规则（`-webkit-appearance`、`::-webkit-*`、`:-moz-*`、`[type='search']` 等）只在 H5 端有效，必须放在 `#ifdef H5`（uni-app）/ `#ifdef  h5`（Taro）块内；`[hidden]`、`--un-content` 变量等双端通用规则放在条件编译外。

### 上游依赖补丁（patches/）

[`patches/@unocss__webpack@66.14.0.patch`](./patches/@unocss__webpack@66.14.0.patch) 修的是 `@unocss/webpack@66.8+` CJS 产物的 interop 缺陷：其 node-mode interop 在 `require(esm)` 下把 magic-string 命名空间当成 default 导出，Taro webpack 构建报 `magic_string.default is not a constructor`。补丁只改一行，把 `__toESM(magic_string, 1)` 改成 `__toESM(magic_string)`。Node 从 22.12 起 `require(esm)` 返回的命名空间带 `__esModule: true`，去掉 node-mode 标志后 esbuild 的 helper 会保留命名空间里真正的 `MagicString` 类，Taro 构建才能过。背景详见 [`COMPATIBILITY.md`](./COMPATIBILITY.md)。

补丁改的是产物里的 chunk 文件，文件名跟着版本变（66.10.1 是 `dist/unplugin-DZWdE8SL.cjs`，66.12.0 是 `dist/unplugin-BGwGRfkV.cjs`，66.13.0 是 `dist/unplugin-3TNVNVlj.cjs`，66.13.1 是 `dist/unplugin-CLLHKpKf.cjs`，66.14.0 是 `dist/unplugin-DmM91Spx.cjs`），所以换版本必须重新生成，不能只改版本号。只改版本号时 pnpm 会提示 `The following patches were not used`，Taro 构建照样报错。重新生成的步骤：

1. 先跑 `pnpm build:taro:weapp` 确认新版是否已修。已修则删掉 `patches/` 和 `pnpm-workspace.yaml` 里的 `patchedDependencies`。
2. 没修则 `pnpm patch @unocss/webpack@<新版本>`，在打印出的目录里把那一行改掉，再 `pnpm patch-commit '<打印出的路径>'`。pnpm 会写出新的 patch 文件并更新 `patchedDependencies`。
3. 删掉旧 patch 文件，`pnpm install` 后跑 `pnpm build:taro:weapp` 与 `pnpm build:taro:h5` 确认能过。

### 升级上游 UnoCSS

改 `pnpm-workspace.yaml` 里 `unocss` catalog 那一组版本时，下面这些地方要一起改，漏一处就会出验证不到的错：

- `patchedDependencies` 与 `patches/` 里的补丁文件名（按上一节的方式重新生成）。
- `packages/unocss-applet/package.json` 的 `peerDependencies.unocss`：它表示下游可用的范围（当前 `>=66.10.1 <66.15.0`），与本仓库锁定的开发版本不是一回事，不要跟着 catalog 改成 `~x.y.z`。
- `pnpm test:update` 只用来同步上游的有意变更。更新前逐条看 `test/assets/output/` 的 diff，确认每一项都能对应到上游提交；`preset-applet-wind4.test.ts` 里的 `unmatched` inline snapshot 记录已知不支持的目标，它变了就是兼容性结论变了，要同步改文档。
- [`COMPATIBILITY.md`](./COMPATIBILITY.md) 的版本支持段落、版本对应表，以及 README 里写的已验证版本。
- 最后跑 `pnpm build:taro:weapp`、`pnpm build:taro:h5`、`pnpm build:uni:mp-weixin`、`pnpm build:uni:h5`，真实构建链路的问题单测看不出来。

### 发布流程

发布由维护者通过 [bumpp](https://github.com/antfu/bumpp) 完成：

```bash
pnpm release
```

这会交互式升版本号、打 tag、推送，随后由 CI（GitHub Actions）完成发布。贡献者无需关心发布。

有其他问题请到 [GitHub Issues](https://github.com/unocss-applet/unocss-applet/issues) 提出。
