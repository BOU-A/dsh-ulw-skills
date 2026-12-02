#!/usr/bin/env node
/**
 * ulwplan check-plan - 计划文件的结构校验器。
 *
 * 为什么要有它：/ulwplan 的价值全在"决策完备"上，而决策完备里有一大部分是可以用结构机械检查的：
 * 章节齐不齐、任务行合不合语法、每条任务有没有 References/验收/QA/Commit/Executor、
 * 每个 GAP 有没有被关掉、每个 IS 有没有被 Success criteria 证明、必需的内容有没有留空。
 * 靠"我觉得写全了"是不算的 —— 跑这个脚本，退出码说了算。
 *
 * 边界（别指望它做它不做的事）：
 *   - 它只查**结构与占位**，不查语义是否真完备（语义靠独立复核）
 *   - 它不读 Dependency matrix 与 Parallelization 的一致性，只查它们存在且非空
 *
 * 用法：
 *   node check-plan.mjs <plan.md> [--json] [--quiet]
 *
 * 退出码：0 = 通过 / 1 = 有 error / 2 = 用法或读取错误
 */
import { readFileSync } from "node:fs";

const SECTION_ORDER = [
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

const TASK_KEY_LABELS = [
  "What to do",
  "Closes:",
  "Parallelization:",
  "References",
  "Acceptance criteria",
  "QA scenarios",
  "Commit:",
  "Executor:",
];

const REQUIRED_TASK_KEYS = [
  { label: "What to do", re: /^\s+What to do\b/m },
  { label: "Closes:", re: /^\s+Closes:/m },
  { label: "Parallelization:", re: /^\s+Parallelization:/m },
  { label: "References", re: /^\s+References\b/m },
  { label: "Acceptance criteria", re: /^\s+Acceptance criteria\b/m },
  { label: "QA scenarios", re: /^\s+QA scenarios\b/m },
  { label: "Commit:", re: /^\s+Commit:/m },
  { label: "Executor:", re: /^\s+Executor:/m },
];

const EFFORT_BANDS = ["Quick", "Short", "Medium", "Large", "XL"];

/**
 * 模板占位符一律形如 <...>：骨架里每个 <...> 都必须被填掉才允许交付。
 * 规则很硬但很简单——**正文需要写尖括号时，请放进代码块或行内代码**（反引号包裹），
 * 否则会被当成没填的占位符。好处是脚手架改了模板也不需要同步维护一张清单。
 */
const PLACEHOLDER_RE = /<[^<>\n]{1,80}>/;

/** 行内代码与单行 HTML 注释不参与占位符判定。 */
function stripNonProse(line) {
  return line.replace(/`[^`]*`/g, "").replace(/<!--.*?-->/g, "");
}

/** 验收必须是 agent 可执行的：出现人类代劳措辞即失败。 */
const HUMAN_VERIFICATION = [
  /用户手动/,
  /人工测试/,
  /人工验证/,
  /手动测试/,
  /手动验证/,
  /你自己测/,
  /请用户/,
  /让用户(来)?测试/,
  /用户验收/,
  /功能正常$/,
  /\bmanually test\b/i,
  /\bhuman test\b/i,
  /\bask the user to (test|verify)\b/i,
];

/** 字段块的分界：遇到下一个标签就结束当前字段的续行。 */
const FIELD_BOUNDARY = new RegExp(
  `^\\s+(?:${TASK_KEY_LABELS.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
);

function parseArgs(argv) {
  const opts = { file: null, json: false, quiet: false };
  for (const a of argv) {
    if (a === "--json") opts.json = true;
    else if (a === "--quiet") opts.quiet = true;
    else if (a === "--help" || a === "-h") {
      console.log("用法：node check-plan.mjs <plan.md> [--json] [--quiet]");
      console.log("退出码：0 通过 / 1 有错误 / 2 用法或读取错误");
      process.exit(0);
    } else if (a.startsWith("-")) {
      console.error(`未知参数 ${a}`);
      process.exit(2);
    } else if (!opts.file) opts.file = a;
    else {
      console.error("只能校验一个文件");
      process.exit(2);
    }
  }
  if (!opts.file) {
    console.error("用法：node check-plan.mjs <plan.md> [--json] [--quiet]");
    process.exit(2);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  let raw;
  try {
    raw = readFileSync(opts.file, "utf8");
  } catch (err) {
    if (opts.json) {
      console.log(
        JSON.stringify({
          ok: false,
          errors: [{ code: "E000", line: 0, msg: `读取失败：${err.message}` }],
          warnings: [],
          stats: {},
        }),
      );
    } else {
      console.error(`读取失败 ${opts.file}：${err.message}`);
    }
    process.exit(2);
  }

  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");

  // 代码围栏感知：围栏内的一切都不当结构解析
  const fenced = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      fenced.push(true);
      continue;
    }
    fenced.push(inFence);
  }

  const errors = [];
  const warnings = [];
  const seen = new Set();
  const err = (code, line, msg) => {
    const key = `${code}:${line}:${msg}`;
    if (seen.has(key)) return;
    seen.add(key);
    errors.push({ code, line, msg });
  };
  const warn = (code, line, msg) => {
    const key = `${code}:${line}:${msg}`;
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({ code, line, msg });
  };

  if (!text.trim()) {
    err("E001", 1, "文件为空");
    return report({ opts, errors, warnings, stats: { file: opts.file } });
  }

  // --- H1 -----------------------------------------------------------------
  const h1Idx = lines.findIndex((l, i) => !fenced[i] && /^#\s+\S/.test(l));
  const h1 = h1Idx >= 0 ? lines[h1Idx] : "";
  if (!/^#\s+.+\s-\sWork Plan\s*$/.test(h1)) {
    err("E002", h1Idx + 1 || 1, `一级标题必须形如 "# <slug> - Work Plan"，实际是 "${h1.trim()}"`);
  }

  // --- 章节 ----------------------------------------------------------------
  const sections = [];
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) sections.push({ name: `## ${m[1]}`, line: i + 1, index: i });
  });

  for (const want of SECTION_ORDER) {
    const hits = sections.filter((s) => s.name === want);
    if (hits.length === 0) err("E010", 1, `缺少章节 "${want}"`);
    else if (hits.length > 1) err("E011", hits[1].line, `章节 "${want}" 重复出现 ${hits.length} 次`);
  }

  const known = sections.filter((s) => SECTION_ORDER.includes(s.name));
  if (known.length > 1) {
    if (known[0].name !== SECTION_ORDER[0]) {
      err("E012", known[0].line, `第一个二级章节必须是 "${SECTION_ORDER[0]}"，实际是 "${known[0].name}"`);
    }
    for (let i = 1; i < known.length; i += 1) {
      const prev = SECTION_ORDER.indexOf(known[i - 1].name);
      const cur = SECTION_ORDER.indexOf(known[i].name);
      if (prev >= 0 && cur >= 0 && cur < prev) {
        err("E013", known[i].line, `章节顺序错误："${known[i].name}" 不能出现在 "${known[i - 1].name}" 之后`);
      }
    }
  }

  const secStart = (name) => {
    const s = sections.find((x) => x.name === name);
    if (!s) return null;
    const next = sections.find((x) => x.index > s.index);
    return { from: s.index, to: next ? next.index : lines.length };
  };

  const meaningful = (line) => {
    const t = line.trim();
    return t !== "" && !t.startsWith("<!--") && !t.startsWith("-->") && !/^#/.test(t) && !/^\|?\s*-{3,}/.test(t);
  };

  // --- Scope ---------------------------------------------------------------
  const scope = secStart("## Scope");
  const isRows = [];
  const gapRows = [];
  if (scope) {
    const body = lines.slice(scope.from, scope.to);
    const affected = body.findIndex((l) => /^###\s+Affected user and ideal state/.test(l));
    if (affected < 0) err("E020", scope.from + 1, '## Scope 里缺少子章节 "### Affected user and ideal state"');
    body.forEach((l, k) => {
      if (fenced[scope.from + k]) return;
      const is = /^\|\s*(IS-\d+)\s*\|/.exec(l);
      const gap = /^\|\s*(GAP-\d+)\s*\|/.exec(l);
      if (is) isRows.push({ id: is[1], line: scope.from + k + 1 });
      if (gap) gapRows.push({ id: gap[1], line: scope.from + k + 1 });
    });
    if (isRows.length === 0) err("E021", scope.from + 1, "缺少 IS-n 行（受影响用户的理想状态）");
    if (gapRows.length === 0) err("E022", scope.from + 1, "缺少 GAP-n 行（今天与理想状态的差距）");

    // Must have 非空
    const mustIdx = body.findIndex((l) => /^###\s+Must have\b/.test(l));
    if (mustIdx < 0) {
      err("E023", scope.from + 1, '## Scope 里缺少子章节 "### Must have"');
    } else {
      const rest = body.slice(mustIdx + 1);
      const end = rest.findIndex((l) => /^#{2,3}\s/.test(l));
      const seg = end < 0 ? rest : rest.slice(0, end);
      if (!seg.some(meaningful)) err("E023", scope.from + mustIdx + 2, "### Must have 是空的");
    }
  }

  // --- 章节非空 -------------------------------------------------------------
  for (const [name, code] of [
    ["## Commit strategy", "E024"],
    ["## Verification strategy", "E026"],
  ]) {
    const s = secStart(name);
    if (!s) continue;
    const body = lines.slice(s.from + 1, s.to);
    if (!body.some(meaningful)) err(code, s.from + 1, `${name} 是空的`);
  }

  // Dependency matrix 至少一行数据
  const exec = secStart("## Execution strategy");
  if (exec) {
    const body = lines.slice(exec.from, exec.to);
    const dmIdx = body.findIndex((l) => /^###\s+Dependency matrix/.test(l));
    if (dmIdx < 0) {
      err("E025", exec.from + 1, '## Execution strategy 里缺少子章节 "### Dependency matrix"');
    } else {
      const rest = body.slice(dmIdx + 1);
      const end = rest.findIndex((l) => /^#{2,3}\s/.test(l));
      const seg = end < 0 ? rest : rest.slice(0, end);
      const dataRows = seg.filter((l) => /^\|.*\|$/.test(l.trim())).filter((l) => !/^\|\s*-{2,}/.test(l.trim()));
      // 去掉表头行
      if (dataRows.length <= 1) err("E025", exec.from + dmIdx + 2, "### Dependency matrix 没有任何数据行");
    }
  }

  // --- 任务行 / 终验行 -------------------------------------------------------
  const tasks = [];
  const finals = [];
  let current = null;
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const sec = /^##\s+(.+?)\s*$/.exec(line);
    if (sec) {
      current = `## ${sec[1]}`;
      return;
    }
    const impl = /^- \[ \] (\d+)\.\s+\S/.exec(line);
    const fin = /^- \[ \] (F\d+)\.\s+\S/.exec(line);
    if (impl && current === "## Todos") tasks.push({ num: Number(impl[1]), line: i + 1, index: i });
    else if (impl) err("E030", i + 1, `实现任务行出现在 "${current || "(无章节)"}"，必须位于 "## Todos"`);
    if (fin && current === "## Final verification wave") finals.push({ id: fin[1], line: i + 1, index: i });
    else if (fin) err("E031", i + 1, `终验行出现在 "${current || "(无章节)"}"，必须位于 "## Final verification wave"`);
  });

  if (tasks.length === 0) err("E032", 1, '没有任何实现任务行（形如 "- [ ] 1. 标题"）');
  if (finals.length === 0) err("E033", 1, '没有任何终验行（形如 "- [ ] F1. 标题"）');
  else if (finals.length < 4) {
    err("E036", finals[0].line, `终验只有 ${finals.length} 条；标准是 F1-F4 四条（合规/质量/真跑/理想状态保真）`);
  }

  tasks.forEach((t, i) => {
    if (t.num !== i + 1) err("E034", t.line, `任务编号不连续：第 ${i + 1} 条应为 ${i + 1}，实际 ${t.num}`);
  });
  finals.forEach((f, i) => {
    if (f.id !== `F${i + 1}`) err("E035", f.line, `终验编号不连续：第 ${i + 1} 条应为 F${i + 1}，实际 ${f.id}`);
  });

  // --- 每条任务的必填字段 ----------------------------------------------------
  const todoSec = secStart("## Todos");
  const closedGaps = [];
  if (todoSec) {
    tasks.forEach((t, idx) => {
      const nextIdx = idx + 1 < tasks.length ? tasks[idx + 1].index : todoSec.to;
      const blockLines = lines.slice(t.index, nextIdx);
      const block = blockLines.join("\n");
      for (const key of REQUIRED_TASK_KEYS) {
        if (!key.re.test(block)) err("E040", t.line, `任务 ${t.num} 缺少字段 "${key.label}"`);
      }
      // Closes 值必须合法
      const closesLabel = /^\s+Closes:.*$/m.exec(block)?.[0] ?? "";
      if (closesLabel && !/^\s+Closes:\s*GAP-\d+/.test(closesLabel)) {
        err("E044", t.line, `任务 ${t.num} 的 Closes 值不合法（应形如 "Closes: GAP-3"），实际 "${closesLabel.trim()}"`);
      }
      // 只认 Closes: 行上列出的 GAP（允许一条 todo 关多个：Closes: GAP-1, GAP-3；
      // 也允许写多行 Closes:，全部登记）
      for (const closesLine of block.match(/^\s+Closes:.*$/gm) ?? []) {
        for (const g of closesLine.matchAll(/GAP-\d+/g)) {
          closedGaps.push({ gap: g[0], task: t.num, line: t.line });
        }
      }

      // 验收与 QA 必须 agent 可执行（整块扫描，不只看首行）
      for (const label of ["Acceptance criteria", "QA scenarios"]) {
        const seg = fieldBlock(blockLines, label);
        for (const h of HUMAN_VERIFICATION) {
          if (h.test(seg)) {
            err("E042", t.line, `任务 ${t.num} 的 ${label} 要求人工验证（命中 ${h}）：验收必须 agent 可执行`);
            break;
          }
        }
      }
    });
  }

  // 终验也必须 agent 执行
  for (const f of finals) {
    const text = lines[f.index] ?? "";
    for (const h of HUMAN_VERIFICATION) {
      if (h.test(text)) {
        err("E042", f.line, `终验 ${f.id} 要求人工验证（命中 ${h}）：终验必须 agent 执行`);
        break;
      }
    }
  }

  // Closes 指向不存在的 GAP
  const gapIdSet = new Set(gapRows.map((g) => g.id));
  for (const entry of closedGaps) {
    if (!gapIdSet.has(entry.gap)) {
      err("E041", entry.line, `任务 ${entry.task} 的 Closes 指向不存在的 ${entry.gap}（Scope 里没有这行）`);
    }
  }

  const closedSet = new Set(closedGaps.map((e) => e.gap));
  for (const g of gapRows) {
    if (!closedSet.has(g.id)) err("E043", g.line, `${g.id} 没有被任何任务的 Closes: 关掉`);
  }

  // --- Success criteria 覆盖 -------------------------------------------------
  const scSec = secStart("## Success criteria");
  if (scSec) {
    const body = lines.slice(scSec.from, scSec.to);
    const scRows = [];
    body.forEach((l, k) => {
      const m = /^\|\s*(IS-\d+)\s*\|([^|]*)\|/.exec(l);
      if (m) scRows.push({ id: m[1], cell: m[2], line: scSec.from + k + 1 });
    });
    for (const is of isRows) {
      if (!scRows.some((r) => r.id === is.id)) err("E050", is.line, `Success criteria 里没有 ${is.id} 的证明行`);
    }
    const taskNums = new Set(tasks.map((t) => t.num));
    for (const r of scRows) {
      const nums = [...r.cell.matchAll(/\b(\d+)\b/g)].map((x) => Number(x[1]));
      if (nums.length === 0) err("E051", r.line, `${r.id} 的"交付 todo"列没有列出任务编号`);
      for (const n of nums) {
        if (!taskNums.has(n)) err("E052", r.line, `${r.id} 引用了不存在的任务 ${n}`);
      }
    }
  }

  // --- TL;DR 里的 Effort ---------------------------------------------------
  const tldr = secStart("## TL;DR (For humans)");
  if (tldr) {
    const body = lines.slice(tldr.from + 1, tldr.to);
    const rel = body.findIndex((l) => /^\*\*Effort:\*\*/.test(l.trim()));
    if (rel < 0) {
      err("E060", tldr.from + 1, 'TL;DR 缺少 "**Effort:**" 行');
    } else {
      const lineNo = tldr.from + 1 + rel + 1;
      const effortLine = lines[lineNo - 1];
      const band = /\*\*Effort:\*\*\s*([A-Za-z]+)/.exec(effortLine)?.[1];
      if (!band || !EFFORT_BANDS.includes(band)) {
        err("E061", lineNo, `Effort 档位必须是 ${EFFORT_BANDS.join("/")} 之一，实际 "${band ?? ""}"`);
      }
      if (/\d+\s*(小时|天|周|hours?|days?|weeks?)/i.test(effortLine)) {
        err("E062", lineNo, "Effort 只许填档位，不许写时长（小时/天/周）");
      }
    }
  }

  // --- 三问答（核心三问）-----------------------------------------------------
  const qa = secStart("## 三问答（核心三问）");
  if (!qa) {
    err("E080", 1, '缺少章节 "## 三问答（核心三问）"：每次交付必须先回答那三问');
  } else {
    const body = lines.slice(qa.from + 1, qa.to);
    const subAt = (re) => body.findIndex((l) => re.test(l));

    const q1i = subAt(/^###\s*Q1\b/);
    const q2i = subAt(/^###\s*Q2\b/);
    const q3i = subAt(/^###\s*Q3\b/);
    for (const [label, idx] of [["Q1", q1i], ["Q2", q2i], ["Q3", q3i]]) {
      if (idx < 0) err("E081", qa.from + 1, `## 三问答 里缺少子章节 "${label}"`);
    }

    const slice = (from, to) => (from < 0 ? [] : body.slice(from + 1, to < 0 ? body.length : to));
    const meaningfulIn = (arr) => arr.filter(meaningful);

    // Q1：非空；过长只提示，不判失败
    if (q1i >= 0) {
      const q1Lines = meaningfulIn(slice(q1i, q2i >= 0 ? q2i : q3i));
      const text = q1Lines.join(" ").replace(/<!--.*?-->/g, "").replace(/`[^`]*`/g, "");
      if (!text.trim()) {
        err("E082", qa.from + 1 + q1i + 1, "Q1 是空的：必须回答「为什么这么改」");
      } else {
        // 只数中文句末标点 + 后接空白/结尾的英文句末标点；小数、版本号、路径不受影响
        const zh = (text.match(/[。！？]/g) ?? []).length;
        const en = (text.match(/[.!?](?=\s|$)/g) ?? []).length;
        const sentences = zh + en;
        const chars = text.replace(/\s/g, "").length;
        if (sentences > 5 || chars > 220) {
          warn("W082", qa.from + 1 + q1i + 1, `Q1 偏长（${sentences} 句 / ${chars} 字）：用最短能说清的语言，别啰嗦`);
        }
      }
    }

    // Q2：表格至少 3 个文件行 + 最大风险非空
    if (q2i >= 0) {
      const q2Lines = slice(q2i, q3i >= 0 ? q3i : -1);
      const fileRows = q2Lines.filter((l) => /^\|\s*\d+\s*\|/.test(l.trim()));
      if (fileRows.length < 3) {
        err("E083", qa.from + 1 + q2i + 1, `Q2 只列了 ${fileRows.length} 个核心文件，至少要 3 个（表格行形如 "| 1 | path | 作用 |"）`);
      }
      const riskIdx = q2Lines.findIndex((l) => /^\*\*最大风险[：:]/.test(l.trim()));
      if (riskIdx < 0) {
        err("E083", qa.from + 1 + q2i + 1, 'Q2 缺少 "**最大风险：**" 行');
      } else {
        const riskText = q2Lines[riskIdx].replace(/^\*\*最大风险[：:]\*\*/, "").trim();
        if (!riskText) err("E083", qa.from + 1 + q2i + 1 + riskIdx + 1, "Q2 的「最大风险」是空的");
      }
    }

    // Q3：非空
    if (q3i >= 0) {
      const q3Lines = meaningfulIn(slice(q3i, -1));
      if (!q3Lines.length) {
        err("E082", qa.from + 1 + q3i + 1, "Q3 是空的：必须说明旧逻辑与新逻辑的本质区别");
      }
    }
  }

  // --- 残留模板占位符 ---------------------------------------------------------
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    if (/^\s*<!--/.test(line)) return;
    if (PLACEHOLDER_RE.test(stripNonProse(line))) {
      err("E070", i + 1, `还有没填的模板占位符：${line.trim().slice(0, 80)}`);
    }
  });

  report({
    opts,
    errors,
    warnings,
    stats: {
      file: opts.file,
      sections: known.length,
      todos: tasks.length,
      finalVerifiers: finals.length,
      idealStateRows: isRows.length,
      gapRows: gapRows.length,
      bytes: Buffer.byteLength(raw, "utf8"),
    },
  });
}

/** 取某个字段的续行块（从标签行到下一个字段标签 / 任务行）。 */
function fieldBlock(blockLines, label) {
  const start = blockLines.findIndex((l) => new RegExp(`^\\s+${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(l));
  if (start < 0) return "";
  const out = [blockLines[start]];
  for (let i = start + 1; i < blockLines.length; i += 1) {
    const l = blockLines[i];
    if (FIELD_BOUNDARY.test(l)) break;
    if (/^- \[ \] /.test(l)) break;
    out.push(l);
  }
  return out.join("\n");
}

function closesSection(block) {
  const m = /^\s+Closes:.*$/m.exec(block);
  return m ? m[0] : null;
}

function report({ opts, errors, warnings, stats }) {
  const ok = errors.length === 0;
  if (opts.json) {
    console.log(JSON.stringify({ ok, errors, warnings, stats }, null, 2));
  } else if (!opts.quiet || !ok) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${stats.file ?? "(no file)"}`);
    for (const e of errors) console.log(`  ERROR ${e.code}  line ${e.line}  ${e.msg}`);
    for (const w of warnings) console.log(`  WARN  ${w.code}  line ${w.line}  ${w.msg}`);
    if (ok) {
      console.log(
        `  ${stats.todos} 条任务 / ${stats.finalVerifiers} 条终验 / ` +
          `${stats.idealStateRows} 个 IS / ${stats.gapRows} 个 GAP / ${stats.sections} 个章节`,
      );
    }
  }
  process.exit(ok ? 0 : 1);
}

main();
