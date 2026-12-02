# login-rate-limit - Work Plan

## TL;DR (For humans)
<!-- 最后填。等下面详细计划全部写完再回来写，让它总结"真实的计划"，而不是"意图"。 -->

**这份东西为谁而做、他们会有什么变化：** 为登录接口的运维和普通用户。上线后，单个 IP 在一分钟内第六次尝试登录会被挡下并收到明确的限流提示，而正常用户完全感觉不到变化。

**你会得到什么：** 一个按 IP 计数的滑动窗口限流器、登录路由上的接入点、一份覆盖"正常/超限/恢复"三种情况的自动化测试，以及一份可回滚的配置开关。

**为什么这么做：** 限流状态放在已有的进程内缓存里，不引入新依赖；阈值走配置而不是写死，出问题能立刻调回。

**它不会做什么：** 不做账号级别的锁定，不改密码校验逻辑，不引入 Redis 或任何外部存储。

**Effort:** Medium
**Risk:** Low - 纯增量中间层，不改现有认证路径，可随时关掉开关回滚。
**Review required:** false
**值得你扫一眼的决定：** 采用滑动窗口（进程内时间戳队列）而不是固定窗口——固定窗口在整分钟边界上会放过近两倍的突发；窗口容量与时长都可配。

你的下一步：批准后我会把这份计划交给执行会话；或先说一句"高精度复核"让我先跑双复核。完整执行细节在下面。

---

> TL;DR (machine): Effort Medium / Risk Low; IP 级登录限流 + 测试 + 配置开关。

## 三问答（核心三问）

### Q1 为什么这么改
登录接口今天零限流，暴力破解零成本。限流要加在认证之前，阈值要能配置（误伤时改代码发版太慢），开关要能一键关掉（新策略上线首日必然误杀）。所以只做"能挡、能调、能撤"三件事，不做账号锁定和验证码。

### Q2 涉及的 3 个核心文件 + 最大风险
| # | 文件 | 在这件事里的作用 |
| --- | --- | --- |
| 1 | src/lib/rate-limit.ts | 新增进程内滑动窗口计数器，提供 hit() 判定与 retryAfterMs |
| 2 | src/config/index.ts | 新增 loginRateLimit.{enabled,windowMs,max} 三项配置与默认值 |
| 3 | src/routes/login.ts | 在认证前接入限流，超限返回 429 与错误体 |

**最大风险：** 进程内计数在多实例部署下会按实例数放大实际阈值（3 个实例 = 实际 15 次/分钟）；可回滚——把 loginRateLimit.enabled 置 false 即恢复原行为。

### Q3 旧逻辑 vs 新逻辑的本质区别
旧逻辑是"每个登录请求都无条件进入密码校验"，限流不存在，系统对请求频率没有记忆。新逻辑在认证之前插入一个有状态的判定：同一个 IP 在一个时间窗口内的尝试次数被记住，超过阈值就在进入密码校验前被拒绝。本质差别不是"多了一层检查"，而是**系统第一次对'谁试了多少次'有了记忆**——从无状态放行，变成有状态配额。

## Scope
### Affected user and ideal state
**Affected user:** 运维同学（要能限流、能调阈值、能一键关掉）与普通登录用户（不该被误伤）。

| 行 | 陈述 | 理由 |
| --- | --- | --- |
| IS-1 | 同一 IP 一分钟内第 6 次登录请求得到 429 和明确提示，前面的请求行为不变 | 挡掉暴力破解，同时不打扰正常用户 |
| IS-2 | 阈值与窗口时长在配置里改完即生效，不需要改代码重新发版 | 线上误伤的止损动作要快 |
| IS-3 | 关掉开关后，登录路径与今天完全一致 | 出问题时能立刻退回原状 |
| GAP-1 | 今天登录接口没有任何频率限制，可被无限次尝试 | 暴力破解零成本 |
| GAP-2 | 今天若要限流，只能改源码 | 止损太慢 |
| GAP-3 | 今天没有"关掉限流"的开关 | 误伤时无法快速回滚 |

### Must have
- IP 维度计数、429 响应、配置化的阈值与窗口
- 覆盖正常放行 / 超限拦截 / 窗口过期后恢复的自动化测试

### Must NOT have（护栏、反过度设计、范围边界）
- 不加 Redis、不加数据库表、不改密码校验
- 不做账号维度锁定、不做验证码
- 不改动除登录路由外的任何接口

## Verification strategy
> 零人工介入 —— 全部验收由 agent 执行。
- 测试决策：写后补测，用仓库已有的测试框架
- 证据落盘：.dsh/evidence/login-rate-limit/task-1-test-output.txt

## Execution strategy
### Parallel execution waves
- Wave 1：任务 1、2（互不依赖）
- Wave 2：任务 3、4（依赖任务 1 的限流器接口）
- Wave 3：任务 5（依赖 3、4 的接线与测试）

### Dependency matrix
| Todo | 依赖 | 阻塞谁 | 可与谁并行 |
| --- | --- | --- | --- |
| 1 | 无 | 3, 4 | 2 |
| 2 | 无 | 3 | 1 |
| 3 | 1, 2 | 5 | 4 |
| 4 | 1 | 5 | 3 |
| 5 | 3, 4 | 无 | 无 |

## Todos
> Implementation + Test = 一条 todo，永远不拆成两条。

- [ ] 1. 实现进程内滑动窗口限流器
  What to do / Must NOT do: 新增 `rate-limit.ts`，导出 `hit(key): { allowed: boolean; retryAfterMs: number }`，内部用 Map 存时间戳队列并清理过期项。不要引入任何依赖，不要碰登录路由。
  Closes: GAP-1
  Parallelization: Wave 1 | Blocked by: 无 | Blocks: 3, 4
  References（执行者没有访谈上下文，写全）: 仓库现有缓存工具 `src/lib/cache.ts:12-48`（复用其清理风格）；现有工具函数测试写法 `src/lib/cache.test.ts:1-40`
  Acceptance criteria（agent 可执行）: 运行 `npx jest src/lib/rate-limit.test.ts` 退出码 0；用例必须包含"第 6 次 allowed=false"与"窗口过期后 allowed=true"。
  QA scenarios（写明工具与调用方式）: happy 连续 5 次 `hit("1.1.1.1")` 均 allowed=true；failure 第 6 次 allowed=false 且 retryAfterMs>0；Evidence .dsh/evidence/login-rate-limit/task-1-test-output.txt
  Commit: Y | feat(rate-limit): add in-process sliding window limiter
  Executor: subagent · 难度 中 · 纯函数加单测，边界清楚

- [ ] 2. 增加限流配置项与默认值
  What to do / Must NOT do: 在配置层新增 `loginRateLimit: { windowMs, max }`，默认 windowMs=60000、max=5，并从环境变量覆盖。不要改其他已有配置键。
  Closes: GAP-2
  Parallelization: Wave 1 | Blocked by: 无 | Blocks: 3
  References（执行者没有访谈上下文，写全）: `src/config/index.ts:1-60` 的配置合并方式；`src/config/index.test.ts:1-30`
  Acceptance criteria（agent 可执行）: 运行 `npx jest src/config/index.test.ts` 退出码 0；新增用例断言环境变量 `LOGIN_RATE_MAX=3` 时读到的 max 为 3。
  QA scenarios（写明工具与调用方式）: happy 无环境变量时默认 60000/5；failure 非法环境变量时回落到默认值而不是抛异常；Evidence .dsh/evidence/login-rate-limit/task-2-test-output.txt
  Commit: Y | feat(config): add login rate limit settings
  Executor: subagent · 难度 低 · 单文件配置接线

- [ ] 3. 在登录路由接入限流
  What to do / Must NOT do: 在登录处理器入口调用限流器，超限直接返回 429 与 `{ error: "too_many_requests", retryAfterMs }`。不要修改认证逻辑本身，不要动响应结构里已有的字段。
  Closes: GAP-1
  Parallelization: Wave 2 | Blocked by: 1, 2 | Blocks: 5
  References（执行者没有访谈上下文，写全）: 登录路由 `src/routes/login.ts:1-80`；错误响应约定 `src/routes/errors.ts:5-20`
  Acceptance criteria（agent 可执行）: 运行 `npx jest src/routes/login.test.ts` 退出码 0；新增用例连续 6 次 POST 第 6 次状态码为 429。
  QA scenarios（写明工具与调用方式）: happy 5 次 401/200 正常；failure 第 6 次 429 且 body.error 等于 too_many_requests；Evidence .dsh/evidence/login-rate-limit/task-3-test-output.txt
  Commit: Y | feat(login): enforce per-IP rate limit
  Executor: subagent · 难度 中 · 跨模块接线，但契约已由任务 1、2 固定

- [ ] 4. 增加一键关闭开关
  What to do / Must NOT do: 配置层新增 `loginRateLimit.enabled`，默认 true；关闭时登录路由完全跳过限流调用。不要用注释掉代码的方式实现开关。
  Closes: GAP-3
  Parallelization: Wave 2 | Blocked by: 1 | Blocks: 5
  References（执行者没有访谈上下文，写全）: 与任务 2 同一配置文件 `src/config/index.ts`；任务 3 的接入点 `src/routes/login.ts`
  Acceptance criteria（agent 可执行）: 运行 `npx jest src/routes/login.test.ts -t "disabled"` 退出码 0；断言 enabled=false 时第 6 次请求不再返回 429。
  QA scenarios（写明工具与调用方式）: happy enabled=true 时按任务 3 行为；failure enabled=false 时连续 10 次均不返回 429；Evidence .dsh/evidence/login-rate-limit/task-4-test-output.txt
  Commit: Y | feat(login): add rate limit kill switch
  Executor: subagent · 难度 低 · 单点分支

- [ ] 5. 补齐端到端测试与证据文件
  What to do / Must NOT do: 用仓库已有的 e2e 测试跑通"放行/拦截/过期恢复"三条链路，把真实输出写到证据目录。不要用 mock 替代真实 HTTP 调用。
  Closes: GAP-1
  Parallelization: Wave 3 | Blocked by: 3, 4 | Blocks: 无
  References（执行者没有访谈上下文，写全）: e2e 测试入口 `test/e2e/login.spec.ts:1-50`；测试运行方式见 `package.json` 的 scripts
  Acceptance criteria（agent 可执行）: 运行 `npx jest test/e2e/login.spec.ts` 退出码 0，且输出文件 `.dsh/evidence/login-rate-limit/task-5-e2e.txt` 存在且包含 "429"。
  QA scenarios（写明工具与调用方式）: happy 5 次请求后第 6 次 429；failure 等待窗口过期后再次请求恢复 200/401；Evidence .dsh/evidence/login-rate-limit/task-5-e2e.txt
  Commit: Y | test(login): add rate limit e2e coverage
  Executor: subagent · 难度 中 · 需要真实起服务，注意端口占用

## Final verification wave
> 全部 todo 完成后并行跑，全部 APPROVE 才算完；结果要摆给用户并等用户明确点头。
- [ ] F1. Plan compliance audit（计划合规：每条 todo 与计划正文一致）
- [ ] F2. Code quality review（代码质量与风格）
- [ ] F3. Real manual QA（真实跑一遍，agent 执行，不许要用户代劳）
- [ ] F4. Ideal-state fidelity（交付行为对每一条 IS 行 1:1 闭环）

## Commit strategy
每个任务一个 commit，共 5 个；全部通过终验后再统一考虑是否 squash。

## Success criteria
> 一个 IS 一行。只有当每个 IS 都有交付 todo 与证明它的 QA 场景时，计划才算完成。
| IS | 交付 todo | 证明它的 QA 场景 | 证据路径 |
| --- | --- | --- | --- |
| IS-1 | 1, 3, 5 | 第 6 次登录返回 429 且前 5 次行为不变 | .dsh/evidence/login-rate-limit/task-5-e2e.txt |
| IS-2 | 2 | 环境变量 LOGIN_RATE_MAX=3 生效 | .dsh/evidence/login-rate-limit/task-2-test-output.txt |
| IS-3 | 4 | enabled=false 时连续 10 次不返回 429 | .dsh/evidence/login-rate-limit/task-4-test-output.txt |
