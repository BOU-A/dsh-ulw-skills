#!/usr/bin/env node
/**
 * ulwplan selftest - 改过模板/校验器/脚手架之后跑这一条，确认没把约束改坏。
 *
 * 用法：node "<skill-root>/scripts/selftest.mjs"
 * 退出码：0 全过 / 1 有失败
 *
 * 覆盖：
 *   - 校验器：正例通过、占位符、字段缺失、人工验收、章节顺序/编号、多 GAP、悬空 GAP、围栏误伤
 *   - 脚手架：幂等、--draft-only、互斥参数、review_required 继承、intent 以草稿为准
 *   - 线上样例 references/example-plan.md 必须能通过校验
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.dirname(HERE);
const CHECKER = path.join(HERE, "check-plan.mjs");
const SCAFFOLD = path.join(HERE, "scaffold-plan.mjs");
const OUT = path.join(os.tmpdir(), `ulwplan-selftest-${process.pid}`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const base = readFileSync(path.join(SKILL, "references", "example-plan.md"), "utf8");

function run(args, cwd) {
  try {
    return { code: 0, out: execFileSync(process.execPath, args, { encoding: "utf8", cwd, stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (err) {
    return { code: err.status ?? -1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

let failed = 0;
let passed = 0;

function expect(label, cond, detail = "") {
  if (cond) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`FAIL  ${label}${detail ? `  ${detail}` : ""}`);
}

function caseCheck(label, text, expectCode, expectCodes = []) {
  const file = path.join(OUT, `${label.replace(/[^\w-]+/g, "_")}.md`);
  writeFileSync(file, text, "utf8");
  const r = run([CHECKER, file]);
  const got = [...new Set([...r.out.matchAll(/(?:ERROR|WARN)\s+([EW]\d{3})/g)].map((m) => m[1]))];
  expect(`${label}（期望 exit=${expectCode} ${expectCodes.join("/") || "-"}）`, r.code === expectCode && expectCodes.every((c) => got.includes(c)), `实际 exit=${r.code} codes=[${got.join(",")}]`);
}

// ---- 校验器 --------------------------------------------------------------
caseCheck("基线示例应通过", base, 0);
caseCheck("多 GAP 关闭", base.replace("Closes: GAP-1\n  Parallelization: Wave 1", "Closes: GAP-1, GAP-2, GAP-3\n  Parallelization: Wave 1").replace("Closes: GAP-2\n", "Closes: GAP-1\n").replace("Closes: GAP-3\n", "Closes: GAP-1\n"), 0);
caseCheck("悬空 GAP 引用", base.replace("Closes: GAP-3\n  Parallelization", "Closes: GAP-3, GAP-99\n  Parallelization"), 1, ["E041"]);
caseCheck("验收换行绕过", base.replace("Acceptance criteria（agent 可执行）: 运行 `npx jest src/lib/rate-limit.test.ts` 退出码 0；用例必须包含\"第 6 次 allowed=false\"与\"窗口过期后 allowed=true\"。", "Acceptance criteria（agent 可执行）: 运行 `npx jest src/lib/rate-limit.test.ts` 退出码 0，随后由\n  用户手动测试确认最终行为。"), 1, ["E042"]);
caseCheck("终验要求人工", base.replace("- [ ] F4. Ideal-state fidelity（交付行为对每一条 IS 行 1:1 闭环）", "- [ ] F4. 用户手动测试确认行为"), 1, ["E042"]);
caseCheck("终验不足四条", base.replace("- [ ] F4. Ideal-state fidelity（交付行为对每一条 IS 行 1:1 闭环）\n", ""), 1, ["E036"]);
caseCheck("Commit strategy 留空", base.replace("## Commit strategy\n每个任务一个 commit，共 5 个；全部通过终验后再统一考虑是否 squash。", "## Commit strategy\n"), 1, ["E024"]);
caseCheck("裸占位符", base.replace("## Commit strategy\n", "## Commit strategy\n<这里还没填>\n"), 1, ["E070"]);
caseCheck("行内代码里的尖括号不误伤", base.replace("## Commit strategy\n", "## Commit strategy\n正文里 `` `<div>` `` 不算占位符。\n"), 0);
caseCheck("代码围栏里的伪结构不误伤", base.replace("**Effort:** Medium", "**Effort:** Medium\n```\n## 假章节\n- [ ] 1. 假任务\n```"), 0);
caseCheck("缺 Executor", base.replace("  Executor: subagent · 难度 中 · 跨模块接线，但契约已由任务 1、2 固定\n", ""), 1, ["E040"]);
caseCheck("Closes 值非法", base.replace("Closes: GAP-3\n  Parallelization", "Closes: 随便写\n  Parallelization"), 1, ["E044"]);
caseCheck("任务行越界", base.replace("**Effort:** Medium", "**Effort:** Medium\n- [ ] 9. 越界任务"), 1, ["E030"]);
caseCheck("章节顺序反转", (() => {
  const i = base.indexOf("## Final verification wave");
  const j = base.indexOf("## Commit strategy");
  return base.slice(0, i) + base.slice(j) + base.slice(i, j);
})(), 1, ["E013"]);

// ---- 三问答 --------------------------------------------------------------
caseCheck("三问答整节缺失", (() => {
  const i = base.indexOf("## 三问答（核心三问）");
  const j = base.indexOf("## Scope");
  return base.slice(0, i) + base.slice(j);
})(), 1, ["E080"]);

caseCheck("三问答缺 Q3", base.replace("### Q3 旧逻辑 vs 新逻辑的本质区别", "### 附注"), 1, ["E081"]);

caseCheck("Q1 为空", (() => {
  const i = base.indexOf("### Q1 为什么这么改");
  const j = base.indexOf("### Q2");
  return base.slice(0, i) + "### Q1 为什么这么改\n\n" + base.slice(j);
})(), 1, ["E082"]);

caseCheck("Q2 只列两个文件", base.replace("| 3 | src/routes/login.ts | 在认证前接入限流，超限返回 429 与错误体 |\n", ""), 1, ["E083"]);

caseCheck("最大风险为空", base.replace("**最大风险：** 进程内计数在多实例部署下会按实例数放大实际阈值（3 个实例 = 实际 15 次/分钟）；可回滚——把 loginRateLimit.enabled 置 false 即恢复原行为。", "**最大风险：**"), 1, ["E083"]);

caseCheck("Q1 啰嗦只警告不失败", base.replace(
  "登录接口今天零限流，暴力破解零成本。限流要加在认证之前，阈值要能配置（误伤时改代码发版太慢），开关要能一键关掉（新策略上线首日必然误杀）。所以只做\"能挡、能调、能撤\"三件事，不做账号锁定和验证码。",
  "这是一个非常重要的问题，我们必须认真对待。首先，登录接口今天没有任何的频率限制机制，这导致了暴力破解的成本几乎为零。其次，从安全角度来看，限流必须加在认证之前。第三，考虑到运维的实际需求，阈值必须可配置。第四，开关必须能够一键关掉。第五，所以我们只做能挡能调能撤三件事。",
), 0, ["W082"]);

// ---- 脚手架 --------------------------------------------------------------
const work = path.join(OUT, "w");
mkdirSync(work, { recursive: true });
const plans = path.join(work, ".dsh", "plans");

let r = run([SCAFFOLD, "demo"], work);
expect("新建草稿缺 intent 应 exit 2", r.code === 2, `实际 ${r.code}`);

r = run([SCAFFOLD, "demo", "--clear", "--draft-only"], work);
expect("--draft-only 只出草稿", r.code === 0 && existsSyncSafe(path.join(plans, "demo.draft.md")) && !existsSyncSafe(path.join(plans, "demo.md")), `实际 ${r.code}`);

r = run([SCAFFOLD, "demo", "--clear"], work);
expect("去掉 --draft-only 后出计划", r.code === 0 && existsSyncSafe(path.join(plans, "demo.md")), `实际 ${r.code}`);

r = run([SCAFFOLD, "demo", "--clear"], work);
expect("重复执行幂等", r.code === 0 && /kept/.test(r.out), r.out.split("\n")[0]);

r = run([SCAFFOLD, "both", "--clear", "--unclear", "--draft-only"], work);
expect("--clear 与 --unclear 互斥", r.code === 2, `实际 ${r.code}`);

r = run([SCAFFOLD, "bad_slug", "--clear"], work);
expect("非法 slug 应 exit 2", r.code === 2, `实际 ${r.code}`);

r = run([SCAFFOLD, "demo", "--reset"], work);
expect("--reset 缺 --force 应 exit 2", r.code === 2, `实际 ${r.code}`);

// review_required 继承
run([SCAFFOLD, "rr", "--unclear", "--draft-only", "--review-required"], work);
r = run([SCAFFOLD, "rr"], work);
const planRR = readFileSync(path.join(plans, "rr.md"), "utf8");
expect("review_required 从草稿继承到计划", /\*\*Review required:\*\*\s*true/.test(planRR));
expect("脚手架输出按草稿实际值", /review_required=true/.test(r.out), r.out.match(/review_required=\w+/)?.[0] ?? "");

// intent 以草稿为准
r = run([SCAFFOLD, "rr", "--clear", "--draft-only"], work);
expect("命令行 intent 不覆盖草稿", /intent: unclear/.test(readFileSync(path.join(plans, "rr.draft.md"), "utf8")));

// 未填骨架必须失败
run([SCAFFOLD, "fresh", "--clear"], work);
const fresh = run([CHECKER, path.join(plans, "fresh.md")]);
expect("未填骨架必须 FAIL", fresh.code === 1 && /E070/.test(fresh.out), `实际 exit=${fresh.code}`);

// 线上样例自证
const example = run([CHECKER, path.join(SKILL, "references", "example-plan.md")]);
expect("references/example-plan.md 必须通过", example.code === 0, example.out.trim().split("\n").slice(0, 2).join(" | "));

rmSync(OUT, { recursive: true, force: true });

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

function existsSyncSafe(p) {
  try {
    readFileSync(p);
    return true;
  } catch {
    return false;
  }
}
