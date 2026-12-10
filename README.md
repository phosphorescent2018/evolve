# Evolve + 私有 Gist 云存档

把开源放置游戏 [Evolve（进化）](https://github.com/pmotschmann/Evolve) 部署在自己的 GitHub Pages 上，
并用一个**私有 Gist** 存存档，实现多设备同步。

- 上游游戏：`pmotschmann/Evolve` v1.4.10，MPL-2.0
- 本仓库改动：新增 `cloud-save.js`（云存档面板），把 CDN 依赖改成本地文件，去掉统计脚本
- 数据归属：存档在你自己的 GitHub 账号下（Gist），不经过任何第三方服务

## 工作原理

```
浏览器（GitHub Pages 静态页）
   │
   ├── localStorage（本地存档，游戏原有机制）
   └── GitHub REST API → 私有 Gist（evolve-save.txt）
```

游戏本身没有后端。`cloud-save.js` 复用游戏自带的 `exportGame()` / `importGame()`，
定时把导出的存档串 PATCH 到 Gist，启动时比对云端版本，不一致就弹横幅让你选择，**不会静默覆盖**。

## 部署

1. Fork 本仓库（或直接使用本仓库的 Pages）
2. Settings → Pages → Source 选 **GitHub Actions**
3. push 到 `main` 后 `.github/workflows/pages.yml` 会自动发布
4. 访问 `https://<你的用户名>.github.io/evolve/`

## 首次配置（每台设备一次）

1. 打开 GitHub → Settings → Developer settings → **Personal access tokens → Fine-grained tokens**
2. 新建 token，权限只勾 **Gists: Read and write**（不要给 repo 权限），并设置过期时间
3. 打开游戏，点右下角 **☁** → 粘贴 token → 点「验证」
4. 点「新建」→ 创建私有 Gist 并生成**同步码**（Gist ID），复制保存
5. 其它设备：填同一个 token + 同步码 → 「连接」

之后每 3 分钟、以及切后台时自动上传一次；也可以手动「立即上传 / 立即拉取」。

## 安全说明

- Token 只存在**本机浏览器 localStorage**，不写进网页、不提交仓库
- 仓库是公开的（免费账号的 Pages 不支持私有仓库），但仓库里没有任何密钥
- 建议 token 只给 `Gists` 权限并设置有效期；泄露可随时在 GitHub 撤销
- secret gist 是「不公开列出」，知道 ID 的人仍可读取；存档只有游戏进度，不敏感

## 和上游同步

```bash
git remote add upstream https://github.com/pmotschmann/Evolve.git
git fetch upstream && git merge upstream/master
```

上游更新后 `evolve/main.js` 会变化，`cloud-save.js` 只依赖 `window.exportGame` / `window.importGame`，一般无需改动。

## License

游戏代码与本文修改均遵循 **MPL-2.0**，见 `LICENSE`。

---

# 上游 README（原文）

## Play

https://pmotschmann.github.io/Evolve/

## About

An incremental game about evolving a civilization from primordial ooze into a space faring empire.
Evolve combines elements of a clicker with an idler and has lots of micromanagement.

What will you evolve into?

## Submitting Issues

If you think you have discovered a bug or have some other issue with the game then you can open an issue here on Github.
Please do not open Github issues to ask gameplay questions, use Reddit or Discord for that.
Links for both can be found in the footer of the game.

## Build Commands

```
npm run build      # builds everything on Linux
npm run build-win  # builds everything on Windows
npm run serve      # local server on localhost:4400
npm run deploy     # deploy to GitHub Pages
```

## Docker

```
docker build . -t evolve
docker run --name evolve -p 8080:80 -d evolve
```
