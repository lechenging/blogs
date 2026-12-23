# 第一阶段：Rust Worker 兼容后端

## Cloudflare Pages 从 GitHub 自动构建

先把包含根目录 `build.sh` 的 `rust` 分支推到 GitHub，再在现有 Pages 项目中设置：

| 配置项 | 值 |
| --- | --- |
| 生产分支 | `rust`，启用自动部署 |
| 框架预设 | None |
| 根目录 | 留空，使用仓库根目录 |
| 构建命令 | `bash build.sh` |
| 构建输出目录 | `rust-worker/target/pages` |
| 构建变量 | `NODE_VERSION=22.22.0` |

保留现有生产绑定 `DB`、`MY_BUCKET` 和环境变量。不要把仓库根目录作为发布目录。
脚本按需安装 Rust stable 和 WASM 目标，安装锁定依赖，运行新旧接口测试并检查产物。
脚本本身不登录、不发布、不执行数据库迁移。测试失败会以非零状态退出。
GitHub Actions 是独立的验证任务；生产发布由 Cloudflare Pages 的 Git 集成负责。
如启用其他分支预览，须确保这些分支也具备相同的构建入口。

## 运行结构

- `worker.mjs` 使用预编译的 WebAssembly.Module 初始化 wasm-bindgen。
- `src/lib.rs` 负责 /api 路由、错误处理与异步调用。每次请求单独持有绑定，不在全局保存认证数据。
- `src/settings.rs`：auth 和 config；`src/posts.rs`：posts、views、upload、delete；
  `src/comments.rs`：评论与审核；`src/publish.rs`：可选的 GitHub 发布接口。
- `bindings.mjs` 只对接 Request、D1、R2、GitHub 和 Response。表单和图片流不经过 WASM 内存。
- `stage.mjs` 重新生成 **仅含前端白名单** 的 public 目录。不要在此目录手工存文件。
  文章正文和图片仍由前端从 R2 公开域名读取。新增本站静态文件时同步更新白名单。

### 前台静态资源与冒芽

首页与文章页共用 `index.html`，独立资源页使用 `resources/index.html`。两个入口都加载 `assets/maoya.js`、`assets/maoya.css`、`assets/maoya.svg` 和 `assets/neu.css`。这些文件已经列入 [stage.mjs](stage.mjs)。修改源文件后重新构建，不要直接编辑 `public/` 或 `target/pages/`。

仅更新冒芽无需新增 Worker 路由、数据库表或存储绑定。构建成功后，按 [冒芽验收清单](../docs/maoya.md#验收清单) 在预览站检查动效；接口测试不验证浏览器动画。

## 验证（在 rust-worker 目录执行）

需要 Node.js 22.22+ 和 Rust stable。首次构建需要网络。npm ci 安装锁定版本的 wasm-pack 和 Wrangler。

```sh
node --experimental-sqlite tests/contract.mjs --legacy
node --test tests/bindings.mjs
rustup target add wasm32-unknown-unknown
cargo test --locked
npm ci
npm run preview:build
node --experimental-sqlite tests/contract.mjs
npm run test:local
```

dry-run 通过 wrangler.toml 的 build.command 调用 wasm-pack，不发布 Worker。
两次 contract 测试分别使用原 Functions 和真实编译产物，D1 替身使用 schema.sql 与内存 SQLite，
R2 和 GitHub 为模拟服务。test:local 通过 Wrangler 在本机启动隔离的 Worker、D1 和 R2，
用 HTTP 请求验证静态资源、登录、图片上传、文章、评论及清理。GitHub Actions 对 rust 分支执行相同验证，不携带部署凭据。
还需在真实 Workers 预览验证 D1/R2 行为、CPU 时间与压缩体积，不能以模拟测试替代。

## 覆盖现有 Cloudflare Pages 项目

在本目录执行 `npm ci` 和 `npm run pages:build`。生产发布目录是 `target/pages`，
其中的 `_worker.js/index.js` 加载 Rust WASM，`_routes.json` 只让 /api/* 进入 Worker。
仅上传该目录，不上传仓库根目录，不执行指向预览配置的 `wrangler deploy`。

1. 登录 Wrangler，确认正式域名对应的现有 Pages 项目、生产分支、生产环境 DB 和 MY_BUCKET 绑定。
   记录当前成功的生产部署 ID。沿用已有环境变量，不对生产库执行 schema.sql。
2. 在 rust-worker 目录运行 `npx wrangler pages deploy target/pages --project-name <现有项目名> --branch <生产分支>`。
   发布后检查正式域名的首页、后台、文章、资源页和只读接口，不写入测试数据。
3. 如果验证失败，在 Pages 的 Deployments 中回滚到之前记录的生产版本。代码回滚不会还原数据。
   如果项目关联 Git，原生产分支的自动部署仍可能覆盖手工发布版本，后续需同步构建设置。

## 可选：隔离预览

1. 在本目录复制 wrangler.toml 为 wrangler.local.toml。默认 D1 ID 是占位符，
   正式预览务必替换为**测试** D1 和 R2 的名称、ID，使用独立 Worker 名称。不要绑定生产库或正式域名。
2. 依据上级 README 初始化 posts、config、comments 表及索引；不要使用示例管理员密码。
   本地可用 `npx wrangler@4 d1 execute DB --local --config wrangler.local.toml --file schema.sql`，
   随附的 schema.sql 只包含建表和索引语句，不包含示例密码。
3. 本地密钥放入已忽略的 .dev.vars。ADMIN_PASSWORD 仅在库中没有管理员密码时用于常规登录；
   配置项 site_r2_domain 指向测试桶公开地址，支持 R2_PUBLIC_DOMAIN、R2_CUSTOM_DOMAIN 作为后备。
   旧 /api/publish 单独验证 ADMIN_PASSWORD，并依赖 GITHUB_TOKEN、REPO_OWNER、REPO_NAME。
   无需 GitHub 发布时不要配置这些 GitHub 凭据。
4. `node stage.mjs` 后运行 `npx wrangler@4 dev --local --config wrangler.local.toml`。
   检查首页、文章、/resources、管理后台、上传和评论，确认草稿不可公开查询。
5. 未通过验收前保留 Pages 正式站；不切域名、不运行生产迁移。切换前先备份 D1 和 R2。

## 与旧实现的明确差异

- 空口令始终拒绝；D1 查询失败时不回退到环境密码。错误响应不公开内部异常。
- 文章 ID 不接受路径分隔符和点目录。删除附件只识别配置域名下由上传接口生成的根目录文件，
  不清理任意链接。与旧实现一样，共用同一个上传图片的文章仍有误删风险。
- 阅读量采用 UPDATE ... RETURNING，编辑保留发布日期及阅读量。D1 和 R2 之间没有跨服务事务，
  预览时须测试单侧失败并核对元数据和正文。
- 现有认证协议仍使用原 Authorization 头和 config 表；密码存储升级不在本阶段。
