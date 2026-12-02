# 发布清单（按官方分发方式：GitHub 仓库 + `dsh-plugin` topic）

官方文档明确：DSH **不内置任何索引源**，官方仓库**不收外部 PR**，第三方插件唯一的官方发现渠道是
GitHub 的 [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic。所以本包的分发方式就是"公开仓库 + topic"。

## 0. 先本地验一遍（可选，30 秒）

```sh
# 桌面端：插件页 → 安装 → 填本目录绝对路径
# 或 CLI：
dsh plugin --profile web add D:\CODEX\test\ulw-skills-bundle
```

预期：`profiles/web/package.json` 的 `dependencies` 多一条 `"dsh-ulw-skills": "link:..."`，
`dsh.profile.bundles` 末尾多一条；重启后技能目录出现三条。

## 1. 建仓库并推送

本目录已经是 git 仓库且有一次提交，只剩远端。

```sh
cd D:\CODEX\test\ulw-skills-bundle

# 在 GitHub 网页新建空仓库 dsh-ulw-skills（不要勾 README / .gitignore / license）
git remote add origin https://github.com/<你的用户名>/dsh-ulw-skills.git
git push -u origin main
```

## 2. 打 topic（关键的一步）

仓库页 → 右上 **⚙ Settings 旁的 About** → 齿轮 → **Topics** → 输入 `dsh-plugin` → Save。

也可用命令行（需已登录的 gh）：

```sh
gh repo edit <你的用户名>/dsh-ulw-skills --add-topic dsh-plugin
```

验证：打开 https://github.com/topics/dsh-plugin ，仓库应出现在列表里（GitHub 有几分钟延迟）。
这个 topic 就是官方产品页「社区插件」指向的位置：https://deepseek.com/harness

## 3. 补上仓库元信息（1 分钟，建议做）

仓库建好后把地址写进 package.json，市场抓取和用户溯源都靠它：

```sh
npm pkg set "repository.type=git" ^
            "repository.url=git+https://github.com/<你的用户名>/dsh-ulw-skills.git" ^
            "homepage=https://github.com/<你的用户名>/dsh-ulw-skills#readme"
git add package.json && git commit -m "chore: add repository metadata" && git push
```

## 4. 发 npm（可选，只有想进「插件中心」才必须）

只打 topic 就够官方分发了；但很多用户更愿意 `dsh plugin add <包名>` 一键装，而不是源码安装。

```sh
npm login
npm publish --access public
```

发完把 README 里的 `<owner>` 换成真实用户名，再提交一次。

## 5. 以后想上架时的两个选项（本次不做）

| 选项 | 需要什么 | 备注 |
|---|---|---|
| 自建 format-1 索引 | 一个 `index.json` 丢到 GitHub Pages，用户「发现 → 添加索引源」粘 URL | 体验最接近官方市场，完全自主 |
| 社区市场 dsh-plugin.org | 仓库公开 + topic + README 含安装命令 + 发 npm 包；再提 Issue `[插件提交] owner/repo — 一句话价值` | 非官方，有人工审核，收录 9000+ |

两条都不影响现在的 topic 分发，随时可以加。

## 自查表

- [x] 公开仓库（待推送）
- [x] 仓库根 `package.json`（name + version）
- [x] 导出 `apply(ctx)`（`lib/index.js`）
- [x] 声明 `dsh.bundle.patch`
- [x] README 含安装命令
- [ ] 已添加 GitHub topic `dsh-plugin`
- [ ] 已推送
