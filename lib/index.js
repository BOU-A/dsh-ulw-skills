/**
 * dsh-ulw-skills — 把 ulw / ulwafter / ulwplan 注册成 Host 级技能。
 *
 * 纯 ESM、零运行时依赖：只读包内 assets/<skill>/SKILL.md，
 * 用 ctx.skills.register() 注册。resourceBase 指向技能目录，
 * 因此 SKILL.md 里引用的 references/、scripts/ 相对路径照旧可用。
 *
 * @module dsh-ulw-skills
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 技能目录根：本包 assets/。 */
const ASSET_ROOT = fileURLToPath(new URL('../assets/', import.meta.url))

/** 随包发布的技能（目录名即技能名，必须 kebab-case）。 */
const SKILL_NAMES = ['ulw', 'ulwafter', 'ulwplan']

const KEY_LINE = /^([A-Za-z][\w-]*):[ \t]*(.*)$/
const BLOCK_HEAD = /^([>|])([+-]?)$/

/**
 * 解析 SKILL.md 的 YAML frontmatter 子集。
 * 支持 `key: value`、折叠块 `>-` / `>`、字面块 `|` / `|-`。
 * @param {string} text - SKILL.md 全文。
 * @param {string} label - 报错时显示的技能名。
 * @returns {{ meta: Record<string, string>, body: string }}
 */
function parseFrontmatter(text, label) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (match === null) throw new Error(label + ': 缺少 YAML frontmatter')
  /** @type {Record<string, string>} */
  const meta = {}
  const lines = match[1].split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const kv = KEY_LINE.exec(lines[i])
    i += 1
    if (kv === null) continue
    const key = kv[1]
    const head = kv[2].trim()
    const block = BLOCK_HEAD.exec(head)
    if (block === null) {
      meta[key] = head
      continue
    }
    const folded = block[1] === '>'
    const collected = []
    while (i < lines.length) {
      const next = lines[i]
      if (next.trim() !== '' && !/^[ \t]/.test(next)) break
      collected.push(next.trim())
      i += 1
    }
    while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop()
    meta[key] = folded ? collected.join(' ').replace(/\s+/g, ' ').trim() : collected.join('\n').trim()
  }
  return { meta, body: text.slice(match[0].length) }
}

/** Cordis 插件名。 */
export const name = 'ulw-skills'

/** 需要技能注册表；服务缺席时本行保持 pending，不会崩。 */
export const inject = ['skills']

/**
 * 注册三个技能。同步读包内文件：内容随包发布，运行期不会变。
 * @param {import('@deepseek-ai/cordis').Context} ctx - Cordis 上下文。
 */
export function apply(ctx) {
  for (const skillName of SKILL_NAMES) {
    const dir = join(ASSET_ROOT, skillName)
    const raw = readFileSync(join(dir, 'SKILL.md'), 'utf8')
    const { meta, body } = parseFrontmatter(raw, skillName)
    if (typeof meta.name === 'string' && meta.name !== '' && meta.name !== skillName) {
      throw new Error('dsh-ulw-skills: ' + skillName + ' 的 frontmatter name 是 ' + meta.name + '，与目录名不一致')
    }
    const description = typeof meta.description === 'string' ? meta.description.trim() : ''
    if (description === '') throw new Error('dsh-ulw-skills: ' + skillName + ' 缺少 description')
    const whenToUse = typeof meta.whenToUse === 'string' ? meta.whenToUse.trim() : ''
    const content = body.trim()
    if (content === '') throw new Error('dsh-ulw-skills: ' + skillName + ' 正文为空')
    ctx.skills.register({
      name: skillName,
      description,
      ...(whenToUse === '' ? {} : { whenToUse }),
      source: 'bundled',
      resourceBase: { kind: 'directory', path: dir },
      content,
    })
  }
}
