#!/usr/bin/env node
/**
 * ulwplan scaffold - 生成 ulwplan 的持久化草稿，以及审批通过后的计划骨架。
 *
 * 为什么要有脚本：计划文件的结构（八个固定章节、任务行语法、每条任务必须带的字段）
 * 是 /ulwplan 的硬约束。手搓一定会漂移，所以骨架由脚本生成、由 check-plan.mjs 校验，
 * 人（和模型）只负责往骨架里填内容，不改骨架本身。
 *
 * 用法：
 *   node scaffold-plan.mjs <slug> (--clear|--unclear) [--draft-only] [--review-required]
 *                          [--dir <plans-dir>] [--reset --force]
 *
 * 行为：
 *   - 默认写入 <cwd>/.dsh/plans/<slug>.draft.md 与 <cwd>/.dsh/plans/<slug>.md
 *   - --draft-only 只创建草稿，不创建计划（审批前只允许这一步）
 *   - 已存在的文件默认原样保留（幂等），重复执行是安全的空操作
 *   - 草稿已存在时 intent 从草稿 front matter 读取；--review-required 会把
 *     草稿里的 review_required 改成 true（这是"自动置 true"的落地机制）
 *   - --reset 会覆盖；必须同时给 --force，否则拒绝
 *
 * 退出码：0 成功 / 2 参数或环境错误
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 计划文件的九个固定章节，顺序即契约。check-plan.mjs 与 references/plan-template.md 必须与之一致。 */
export const PLAN_SECTION_HEADERS = [
  "## TL;DR (For humans)",
  "## 三问答（核心三问）",
  "## Scope",
  "## Verification strategy",
  "## Execution strategy",
  "## Todos",
  "## Final verification wave",
  "## Commit strategy",
  "## Success criteria",
];

const FINAL_VERIFICATION_ITEMS = [
  "F1. Plan compliance audit（计划合规：每条 todo 与计划正文一致）",
  "F2. Code quality review（代码质量与风格）",
  "F3. Real manual QA（真实跑一遍，agent 执行，不许要用户代劳）",
  "F4. Ideal-state fidelity（交付行为对每一条 IS 行 1:1 闭环）",
];

class UsageError extends Error {}

function usage(msg) {
  if (msg) console.error(`错误：${msg}`);
  console.error(
    "用法：node scaffold-plan.mjs <slug> (--clear|--unclear) [--draft-only] [--review-required] [--dir <plans-dir>] [--reset --force]",
  );
  process.exit(2);
}

function parseArgs(argv) {
  const opts = {
    slug: null,
    intent: null,
    draftOnly: false,
    reviewRequired: false,
    dir: null,
    reset: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--clear" || a === "--unclear") {
      opts.intent = a === "--clear" ? "clear" : "unclear";
      opts.intentFlags = (opts.intentFlags ?? 0) + 1;
    }
    else if (a === "--draft-only") opts.draftOnly = true;
    else if (a === "--review-required") opts.reviewRequired = true;
    else if (a === "--reset") opts.reset = true;
    else if (a === "--force") opts.force = true;
    else if (a === "--dir") {
      i += 1;
      if (!argv[i]) usage("--dir 缺少参数");
      opts.dir = argv[i];
    } else if (a === "--help" || a === "-h") {
      console.log(
        "用法：node scaffold-plan.mjs <slug> (--clear|--unclear) [--draft-only] [--review-required] [--dir <plans-dir>] [--reset --force]",
      );
      console.log("");
      console.log("  --clear | --unclear   意图路由结论（新建草稿时必填）");
      console.log("  --draft-only          只建草稿，不建计划（审批前只允许这一步）");
      console.log("  --review-required     把草稿的 review_required 置 true");
      console.log("  --dir <plans-dir>     计划目录，默认 <cwd>/.dsh/plans");
      console.log("  --reset --force       覆盖已存在的草稿与计划");
      console.log("");
      console.log("退出码：0 成功 / 2 参数或环境错误");
      process.exit(0);
    } else if (a.startsWith("-")) {
      usage(`未知参数 ${a}（若这是 slug，注意 slug 不能以连字符开头）`);
    } else if (opts.slug === null) {
      opts.slug = a;
    } else {
      usage(`多余的参数 ${a}`);
    }
  }
  return opts;
}

function buildDraft(slug, intent, { reviewRequired, planRelPath }) {
  const assumptionsNote =
    intent === "unclear"
      ? "意图 UNCLEAR：靠调研消除歧义，采用最佳实践默认值（不提问），每一条都要在计划 TL;DR 里露面，供用户否决。"
      : "这里记录每一个\"我替你定了\"的默认值，用户在审批门可以直接否决。";
  return `---
slug: ${slug}
status: drafting
intent: ${intent}
review_required: ${reviewRequired}
plan_path: ${planRelPath}
approach: <待填：你打算怎么规划>
---

# 草稿：${slug}

> 这份草稿是**续跑点**。上下文被压缩 / 会话中断后，先读它，从已有状态继续，不要从头重新探查。

## Affected user and ideal state（受影响用户与理想状态）
<!-- 谁会被这个产出影响：客户、另一个程序员、一个消费它的程序或 agent，常常不止一个。 -->
<!-- 写清他们今天怎么用、做完之后怎么用。 -->
| 行 | 陈述 | 理由 |
| --- | --- | --- |
| IS-1 | <理想状态下用户做什么 / 看到什么 / 什么永远不会坏> | <为什么这对他是理想状态> |
| GAP-1 | <今天和 IS-1 差在哪> | <这个差距为什么对他有影响> |

## Components（拓扑台账）
<!-- 先把形状钉死，再谈深度。一行一个能独立成功/失败的一级组件。 -->
| id | 产出（一行） | 状态 active/deferred | 证据路径 |

## Open assumptions（我替用户定的默认值）
<!-- ${assumptionsNote} -->
| 假设 | 采用的默认值 | 理由 | 可逆吗 |

## Findings（有引用的发现）
<!-- 只写能给出 路径:行号 或 命令输出 的事实；subagent 的结论在独立核实前一律算"声称"。 -->

## Decisions（决策与理由）

## Scope IN

## Scope OUT（Must NOT have）

## Open questions
<!-- 只留真正属于用户拍板的分叉：不可逆 / 破坏性 / 安全相关 / 跨产品面的选择。 -->

## Approval gate
status: drafting
<!-- 探查穷尽、未知项清零后，把这里和 front matter 的 status 都改成 awaiting-approval，再把 brief 摆给用户。 -->
<!-- 这条持久记录就是防循环守卫：下一轮读它，直接回到审批门，不要重新探查。 -->
`;
}

function buildPlanSkeleton(slug, intent, { reviewRequired } = {}) {
  const decisionsLine =
    intent === "unclear"
      ? "**我替你做的决定：** <最后填：采用的最佳实践默认值，用户可在此否决>"
      : "**值得你扫一眼的决定：** <最后填：少数几个值得人看一眼的选择>";
  return `# ${slug} - Work Plan

## TL;DR (For humans)
<!-- 最后填。等下面详细计划全部写完再回来写，让它总结"真实的计划"，而不是"意图"。 -->
<!-- 给非工程师看的平实语言：不出现文件路径、不出现 todo 编号、不出现 wave / agent / 工具名。 -->

**这份东西为谁而做、他们会有什么变化：** <最后填 - 受影响用户 + 做完后他们的体验，1-2 句>

**你会得到什么：** <最后填 - 用人的话说交付物，1-2 句>

**为什么这么做：** <最后填 - 一两个承重的关键决策及其理由>

**它不会做什么：** <最后填 - 1-3 行平实的话，对应 Must NOT have>

**Effort:** <Quick | Short | Medium | Large | XL>
<!-- 只能填一个档位，永远不写小时/天：Quick=单点改动几分钟；Short=一处集中改动、几个文件；Medium=多文件功能，一次会话；Large=多波次，一次长会话；XL=跨会话或架构级。 -->
**Risk:** <Low | Medium | High> - <一句话说明驱动因素>
**Review required:** ${reviewRequired ? "true（UNCLEAR 非 Trivial / 用户明确要求高精度）" : "false"}
${decisionsLine}

你的下一步：<最后填 - 例如「批准，开始执行」或「先跑一次高精度复核」> 完整执行细节在下面。

---

> TL;DR (machine): <1 行 - effort、risk、交付物>

## 三问答（核心三问）
<!-- 每次交付必须先回答这三问。不写步骤、不写过程、不写"我打算怎么做"，只给结论。 -->
<!-- 用最短能说清问题的语言，不要啰嗦；Q1 偏长只会提示（W082），不会判失败。 -->

### Q1 为什么这么改
<!-- 最短能说清就行。别铺垫、别复述需求、别解释为什么需要更多篇幅。 -->
<用最少的字说清动机与依据>

### Q2 涉及的 3 个核心文件 + 最大风险
| # | 文件 | 在这件事里的作用 |
| --- | --- | --- |
| 1 | <path/to/file-1> | <作用> |
| 2 | <path/to/file-2> | <作用> |
| 3 | <path/to/file-3> | <作用> |

**最大风险：** <最坏坏在哪、影响多大、能不能回滚>

### Q3 旧逻辑 vs 新逻辑的本质区别
<!-- 不要给步骤。只回答"从什么变成什么"，最短的一段话说清。 -->
<旧逻辑是什么 → 新逻辑是什么 → 本质差别在哪>

## Scope
### Affected user and ideal state
<!-- 来自草稿台账：先写谁受影响、今天怎么用、之后怎么用；然后一行一个 IS，再一行一个 GAP。 -->
<!-- 下面每一条 todo 都必须关掉至少一个 GAP 行；## Success criteria 逐条证明每一个 IS 行。 -->
**Affected user:** <谁，今天怎么用、之后怎么用>

| 行 | 陈述 | 理由 |
| --- | --- | --- |
| IS-1 | <用户做什么 / 看到什么 / 什么永远不会坏> | <为什么这是理想状态> |
| GAP-1 | <今天与 IS-1 的差距> | <为什么对他重要> |

### Must have
### Must NOT have（护栏、反过度设计、范围边界）

## Verification strategy
> 零人工介入 —— 全部验收由 agent 执行。任何需要"用户手动测一下"的条目都不算验收标准。
- 测试决策：<TDD | 写后补测 | 不写测试> + 框架
- 证据落盘：.dsh/evidence/<slug>/task-<N>-<描述>.<ext>

## Execution strategy
### Parallel execution waves
> 每波目标 5-8 条 todo；除最后一波外少于 3 条说明拆得不够。

### Dependency matrix
| Todo | 依赖 | 阻塞谁 | 可与谁并行 |
| --- | --- | --- | --- |
| 1 | 无 | 无 | 无 |

## Todos
> Implementation + Test = 一条 todo，永远不拆成两条。
<!-- 在下面这一行之下追加任务批次：不要改写上面的任何标题。 -->
- [ ] 1. <标题>
  What to do / Must NOT do: <做什么 / 明确不做什么>
  Closes: GAP-<n>
  Parallelization: Wave <N> | Blocked by: <...> | Blocks: <...>
  References（执行者没有访谈上下文，写全）: <src/path:lines | 命令 | 文档链接>
  Acceptance criteria（agent 可执行）: <确切命令或断言，含期望输出>
  QA scenarios（写明工具与调用方式）: happy <...> / failure <...>；Evidence .dsh/evidence/${slug}/task-1-<desc>.<ext>
  Commit: <Y/N> | <type>(<scope>): <summary>
  Executor: <subagent | 主代理> · 难度 <低|中|高> · <一句话理由>

## Final verification wave
> 全部 todo 完成后并行跑，全部 APPROVE 才算完；结果要摆给用户并等用户明确点头。
${FINAL_VERIFICATION_ITEMS.map((item) => `- [ ] ${item}`).join("\n")}

## Commit strategy
<待填：每个任务一个 commit？还是按波合并？写清粒度。>

## Success criteria
> 一个 IS 一行。只有当每个 IS 都有交付 todo 与证明它的 QA 场景时，计划才算完成。
> F4 逐条比对交付行为与这些行；出现缺口就变成新的 \`- [ ] N.\` 任务，而不是一句备注。
| IS | 交付 todo | 证明它的 QA 场景 | 证据路径 |
| --- | --- | --- | --- |
| IS-1 | <N> | <todo N 里的场景名> | .dsh/evidence/${slug}/task-<N>-<desc>.<ext>
`;
}

function readDraftIntent(draftText) {
  const m = /^intent:\s*(clear|unclear)\s*$/m.exec(draftText);
  return m ? m[1] : null;
}

function setReviewRequired(draftText) {
  if (/^review_required:\s*true\s*$/m.test(draftText)) return { text: draftText, changed: false };
  if (/^review_required:\s*(false)?\s*$/m.test(draftText)) {
    return { text: draftText.replace(/^review_required:.*$/m, "review_required: true"), changed: true };
  }
  // 没有这个字段（旧草稿）：补在 front matter 第一行 --- 之后
  const text = draftText.replace(/^---\n/, "---\nreview_required: true\n");
  return { text, changed: text !== draftText };
}

function assertUsableTarget(p) {
  if (existsSync(p) && statSync(p).isDirectory()) {
    throw new UsageError(`目标路径是目录，无法写入文件：${p}`);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.slug) usage("缺少 <slug>");
  if (!SLUG_RE.test(opts.slug)) {
    usage(`slug "${opts.slug}" 非法：只允许小写字母、数字、连字符，且不能以连字符开头/结尾`);
  }
  if (opts.reset && !opts.force) usage("--reset 必须同时给 --force，避免误覆盖");
  if ((opts.intentFlags ?? 0) > 1) usage("--clear 与 --unclear 只能二选一");

  const cwd = process.cwd();
  const plansDir = opts.dir ? path.resolve(cwd, opts.dir) : path.join(cwd, ".dsh", "plans");
  const draftPath = path.join(plansDir, `${opts.slug}.draft.md`);
  const planPath = path.join(plansDir, `${opts.slug}.md`);
  const planRel = path.relative(cwd, planPath).split(path.sep).join("/");

  assertUsableTarget(draftPath);
  assertUsableTarget(planPath);

  mkdirSync(plansDir, { recursive: true });

  const report = [];
  const draftExists = existsSync(draftPath);
  let draftText = draftExists ? readFileSync(draftPath, "utf8") : null;

  // intent：草稿已存在时以草稿为唯一事实来源；命令行与之冲突只告警，不覆盖
  let intent = opts.intent;
  if (draftText) {
    const recorded = readDraftIntent(draftText);
    if (recorded) {
      if (intent && intent !== recorded) {
        report.push(`warn     命令行 intent=${intent} 与草稿记录的 ${recorded} 不一致，按草稿为准`);
      }
      intent = recorded;
    }
  }
  if (!intent) {
    usage("新建草稿必须指定 --clear 或 --unclear（意图路由结论）");
  }

  // review_required：草稿是真值来源，--review-required 只有"拉成 true"这一个方向
  let reviewRequired = opts.reviewRequired;
  if (draftText && /^review_required:\s*true\s*$/m.test(draftText)) reviewRequired = true;

  if (!draftExists || opts.reset) {
    writeFileSync(
      draftPath,
      buildDraft(opts.slug, intent, {
        reviewRequired,
        planRelPath: planRel,
      }),
      "utf8",
    );
    report.push(`created  ${draftPath}`);
  } else {
    report.push(`kept     ${draftPath}  (已存在，未覆盖)`);
    if (reviewRequired && !/^review_required:\s*true\s*$/m.test(draftText)) {
      const { text, changed } = setReviewRequired(draftText);
      if (changed) {
        writeFileSync(draftPath, text, "utf8");
        draftText = text;
        report.push(`updated  ${draftPath}  (review_required: true)`);
      }
    }
  }

  const reviewLine = (on) =>
    on
      ? "**Review required:** true（UNCLEAR 非 Trivial / 用户明确要求高精度）"
      : "**Review required:** false";

  if (opts.draftOnly) {
    report.push("skipped  plan skeleton (--draft-only：审批前不允许出现计划文件)");
  } else if (!existsSync(planPath) || opts.reset) {
    if (!draftExists) {
      report.push(`warn     这一步之前没有草稿；如果你在别的目录建过草稿，请带上同一个 --dir，否则会分裂成两份草稿`);
    }
    writeFileSync(planPath, buildPlanSkeleton(opts.slug, intent, { reviewRequired }), "utf8");
    report.push(`created  ${planPath}`);
  } else {
    report.push(`kept     ${planPath}  (已存在，未覆盖)`);
    // 计划里的 Review required 行必须与草稿一致，否则复核会被静默跳过
    const planText = readFileSync(planPath, "utf8");
    let next = planText;
    if (reviewRequired && /^\*\*Review required:\*\*\s*false/m.test(next)) {
      next = next.replace(/^\*\*Review required:\*\*.*$/m, reviewLine(true));
    } else if (!reviewRequired && /^\*\*Review required:\*\*\s*true/m.test(next)) {
      next = next.replace(/^\*\*Review required:\*\*.*$/m, reviewLine(false));
    }
    if (next !== planText) {
      writeFileSync(planPath, next, "utf8");
      report.push(`updated  ${planPath}  (**Review required:** -> ${reviewRequired})`);
    }
  }

  const checker = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-plan.mjs");

  console.log(report.join("\n"));
  console.log("");
  console.log(`slug=${opts.slug}`);
  console.log(`intent=${intent}`);
  console.log(`review_required=${reviewRequired}`);
  console.log(`plans_dir=${plansDir}`);
  console.log(`draft=${draftPath}`);
  console.log(`plan=${opts.draftOnly ? "(pending approval)" : planPath}`);
  console.log(
    `NEXT: ${
      opts.draftOnly
        ? `填 ${draftPath}，然后走审批门`
        : `填 ${planPath}，然后 node "${checker}" "${planPath}"`
    }`,
  );
}

try {
  main();
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`错误：${err.message}`);
    process.exit(2);
  }
  console.error(`环境错误：${err.message}`);
  process.exit(2);
}
