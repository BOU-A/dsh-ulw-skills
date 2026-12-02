# dsh-ulw-skills

给 DeepSeek Harness（DSH）加三种工作模式：**ulw 超工作**、**ulwafter 改动复盘**、**ulwplan 规划**。
纯技能组合包（bundle）：只注册 SKILL.md，不加工具、不加 UI、不改提示词。

[![Listed on dsh-plugin.org](https://dsh-plugin.org/badges/listed.svg)](https://dsh-plugin.org/plugins/bou-a/dsh-ulw-skills)
[![npm](https://img.shields.io/npm/v/dsh-ulw-skills.svg)](https://www.npmjs.com/package/dsh-ulw-skills)
[![license](https://img.shields.io/npm/l/dsh-ulw-skills.svg)](LICENSE)

## 安装

```sh
# npm（推荐，预构建、无需授权构建脚本）
dsh plugin --profile web add dsh-ulw-skills

# 或直接从本仓库源码安装
dsh plugin --profile web add github:BOU-A/dsh-ulw-skills
```

- npm: <https://www.npmjs.com/package/dsh-ulw-skills>
- 仓库: <https://github.com/BOU-A/dsh-ulw-skills>

桌面端也可以打开 **插件 → 安装**，spec 填包名或仓库地址。装完重启一次，技能目录里会出现 `ulw` / `ulwafter` / `ulwplan`。

## 三个技能

| 技能 | 什么时候用 | 它强制做什么 |
|---|---|---|
| `ulw` | 用户说 ulw / ultrawork / 全力模式 / 不要中途停 | 先拆可验证清单 → 优先并行委派 subagent → 每步客观验收 → 关键结论独立复核 → 失败循环修复（上限 3 轮）→ 全通过才交付 |
| `ulwafter` | 一批代码改完之后，用户说"讲讲这次改了什么 / 别让我读 diff" | 只讲主干 3 处：为什么这么改、不这么改会出什么 Bug；只读讲解，不改代码 |
| `ulwplan` | 用户说 ulwplan / 先给方案 / 先规划再动手 | 只读探查 → 意图路由 → 审批门 → 产出决策完备的计划文件并跑结构校验；不碰产品代码 |

`ulwplan` 带 `references/` 与 `scripts/`（`check-plan.mjs`、`scaffold-plan.mjs`、`selftest.mjs`），加载时会给出技能目录的绝对路径，相对路径直接可用。

## 工作原理

```
package.json          dsh.bundle.patch → cordis.patch.yml
cordis.patch.yml      insert 一行：id=ulw-skills, name=dsh-ulw-skills
lib/index.js          读 assets/<skill>/SKILL.md，ctx.skills.register() 注册三个技能
assets/               三份 SKILL.md + ulwplan 的 references/、scripts/
```

- 零运行时依赖，纯 ESM，不需要构建。
- 技能注册为 `source: 'bundled'`，`resourceBase` 指向各自的 `assets/<skill>/`。
- 同一技能名按 rank 取胜：本包走运行时注册（rank 250），会**压过** `~/.dsh/skills`（rank 400）。装了本包就别再放同名本地副本，否则容易误以为改动没生效。

## 兼容性

`engines.dsh: >=0.2.2-rc.3`（在 DSH 0.2.2-rc.3 上实测通过）。
注意别把范围写成 `^0.2.2` —— 它对 `0.2.2-rc.3` 判定为不满足，插件会被静默禁用。

## 卸载

```sh
dsh plugin --profile web remove dsh-ulw-skills
```

## 许可

MIT