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
| `ulwafter` | 一批代码改完之后，你不想读 diff，只想知道"它到底动了什么、哪几处值得看" | 挑出最承重的 3 处，逐处说清"为什么这么改""不这么改会出什么 Bug"；只读讲解，不改代码 |
| `ulwplan` | 用户说 ulwplan / 先给方案 / 先规划再动手 | 只读探查 → 意图路由 → 审批门 → 产出决策完备的计划文件并跑结构校验；不碰产品代码 |

`ulwplan` 带 `references/` 与 `scripts/`（`check-plan.mjs`、`scaffold-plan.mjs`、`selftest.mjs`），加载时会给出技能目录的绝对路径，相对路径直接可用。

## 为什么需要 `ulwafter`

AI 改完一轮代码，你真正想知道的其实只有一件事：**它到底动了什么，哪几处值得我花时间看。**

但摆在面前的通常是一坨读不下去的东西：几十个文件、上百行 diff，外加一长串工具调用记录。全读，时间成本高到不现实；不读，又等于把项目交给一个黑盒——你不知道它改得对不对，也学不到它为什么这么改，想针对性地学一段或验一段都无从下手。

`ulwafter` 把这个「读不下去」变成「读得完」。它不写总结，做的是**减法**：从这次改动里挑出最承重的 3 处，每处只回答两个问题。

| 它回答的问题 | 具体讲什么 |
|---|---|
| **为什么这么改** | 这处在解决什么、绕开了哪个坑、有没有更直白的写法被否掉 |
| **不这么改会出什么 Bug** | 按原来的写法会在什么条件下炸、炸在哪、报什么错 |

挑选不按行数，也不按文件顺序，而是按「**缺了它，这次任务就不成立**」来排：

- **承重**——去掉它功能直接不工作（不是"变差"，是不工作）
- **静默失败**——写错了不报错，但结果错，这种最该讲
- **牵连最广**——一处改动决定其它几处怎么写（契约、接口、数据结构）
- **反直觉**——光看代码看不出为什么要这么写

纯格式化、重命名、import 排序、注释、日志文案、依赖版本号一律排除。不足 3 处就直说"本次只有 2 处承重改动"，不凑数；超过 3 处就砍，其余一行带过。

开场先给一行真数，不客套：

```
本次改动：N 个文件 / M 处变更；下面只讲承重的 3 处。
```

> **适用**：一批改动刚完成，你想验收、想搞懂、或者想在合并前快速判断"这份改动能不能信"。
> **不适用**：想逐行 review（直接看 diff 更快）；想让 AI 顺手再改一遍（它只读，不动代码）。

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