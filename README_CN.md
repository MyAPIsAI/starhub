# StarHub

[English](README.md) | [简体中文](README_CN.md)

StarHub 是一个使用 Go 编写的 LLM API 网关服务,可将多个上游渠道聚合为统一的 OpenAI / Claude 风格 API,并提供用户、令牌、渠道、配额与计费比率的管理能力。

> 当前版本:`v0.1.0`(纯 Go 实现,无 CGO 依赖,单二进制部署)

## 功能特性

- **多协议中继(P3)**
  - **任意入站协议 × 任意出站渠道**:`/v1/chat/completions`(OpenAI 格式)、`/v1/messages`(Claude 格式)与 `/v1beta/models/{model}:generateContent`(Gemini 原生格式)请求可路由到任意类型的渠道,`relay/dto` 层的统一中间表示(IR)负责双向协议转换;渠道与客户端协议相同时走字节级透传
  - **多渠道类型**:OpenAI 兼容(1)、Claude(14)、Gemini(25)、AWS Bedrock(15,请求由 SigV4 签名,流式响应解析 AWS 二进制事件流)与 Google Vertex AI(42 —— Gemini 线格式跑在区域 `aiplatform` 端点上,凭据为服务账号密钥:RS256 JWT 换取 OAuth2 access token 并缓存至过期)——覆盖「鉴权头不同 / 路径风格不同 / 签名 V4」三类典型差异,新渠道只需实现 `relay/channel.ChatAdaptor` 并在 `relay/relay_adaptor.go` 注册
  - **全端点家族**:`/v1/embeddings`、`/v1/rerank`、`/v1/audio/speech`(TTS)、`/v1/audio/transcriptions|translations`(STT,multipart 可重放)、`/v1/images/generations|edits`(按张计价、流式图片 SSE)、`/v1/video/generations`(Sora 风格任务 API)、`/v1/realtime`(WebSocket,零第三方依赖的 RFC 6455 实现)
  - **任务型 API(提交-轮询)**:`TaskAdaptor` 接口内建计费钩子(`ValidateRequestAndSetAction → EstimateBilling(预扣) → 提交 → 轮询 ParseTaskResult → AdjustBillingOnComplete(终态差额结算)`),后台 reaper 兜底完成无人轮询的任务,失败任务全额退款
- **多渠道路由**:按「分组 + 模型」选择可用渠道,跨协议故障切换(首个渠道 5xx 时自动切换到其它协议的渠道),上游返回 `401/403` 时自动禁用渠道
- **配额与计费**
  - 预扣费 + 失败退款 + 事后按实际 usage 结算,三段式对文本 / 图片 / 任务 / Realtime 全部生效
  - 分组倍率(group ratio)、模型倍率(model ratio)、补全倍率(completion ratio)可动态配置
  - 换算关系:`1 USD = 500000` 配额
- **管理 API**:用户 / 渠道 / 令牌 / 选项 / 日志的完整增删改查
- **Web 控制台(P6)**:九个业务页面、中文/英文、明暗主题、移动端导航；用户自助令牌与兑换，管理员渠道、计价、审计及运行指标管理；可编译进单二进制。
- **权限体系**:普通用户(1)、管理员(10)、超级管理员(100)三级角色,会话鉴权 + Bearer Token 鉴权双通道
- **零依赖部署**:内置纯 Go SQLite(基于 glebarez/sqlite),无需外部数据库

## 快速开始

### 环境要求

- Go 1.26+
- 构建控制台另需 Node 24（具体版本见 `web/.node-version`）；运行发行版不需要 Node。

### 构建与运行

```bash
# Clone the repository
git clone <repo-url> starhub
cd starhub

# Build the server with the embedded web console
node scripts/build-release.mjs
```

Windows PowerShell 启动：

```powershell
.\release\starhub.exe

.\release\starhub.exe --config .\config.example.yml
```

Linux / macOS 启动：

```bash
./release/starhub

./release/starhub --config ./config.example.yml
```

访问 `http://localhost:3000/`。如已有旧服务占用端口，先停止旧服务，再启动上面的发行文件；保持原工作目录可继续使用原有 `starhub.db`。

直接执行 `go run .` 或 `go build -o starhub .` 是纯后端模式，不包含网页，访问 `/` 返回 404。需要控制台时请使用上述发行脚本，并运行 **`release/` 下的文件**；仓库根目录的旧 `starhub.exe` 不会被发行脚本覆盖。

启动后默认监听 `:3000`,数据库文件为工作目录下的 `starhub.db`(首次启动自动建表并写入种子数据)。

### 带控制台的发行版

```bash
node scripts/build-release.mjs
```

Windows 11 的 PowerShell/CMD、Linux 和 macOS 的终端都使用同一条命令，无需 Bash 或 PowerShell 作为额外依赖。先安装 Node.js 24+（含 npm）和 Go 1.26+ 并加入 PATH；脚本可从任意工作目录通过完整路径调用。

默认安装锁定依赖、验证前端、执行本机 Go build/vet/test，再生成 `release/starhub`（Windows 为 `release/starhub.exe`），包含控制台。运行后访问 `http://localhost:3000/`，自动进入控制台；首次使用 root 账号登录。任何步骤失败都会返回非零退出码。

指定目标或一次编译所有支持的平台：

```bash
node scripts/build-release.mjs --os windows --arch amd64
node scripts/build-release.mjs --os linux --arch amd64
node scripts/build-release.mjs --os darwin --arch arm64
node scripts/build-release.mjs --all
```

`darwin` 表示 macOS；`amd64` 用于 Intel/AMD，`arm64` 用于 ARM/Apple Silicon。`--all` 生成 Windows、Linux、macOS 的 amd64/arm64 六种产物，前端只构建一次，例如 `release/starhub-linux-amd64`、`release/starhub-darwin-arm64` 和 `release/starhub-windows-amd64.exe`。交叉编译不需要目标系统的编译器，统一使用 `CGO_ENABLED=0`；测试始终在本机执行，不尝试运行其他系统的程序。

其他选项：

```bash
node scripts/build-release.mjs --backend-only
node scripts/build-release.mjs --all --skip-checks
node scripts/build-release.mjs --output "./build output"
node scripts/build-release.mjs --stop-dev-server
node scripts/build-release.mjs --help
```

`--backend-only` 跳过 npm 与前端构建，产物名增加 `-backend`，与带控制台的版本分开保存。`--skip-checks` 仅跳过检查和测试，仍安装并编译前端；默认建议保留检查。`--output` 的相对路径以当前终端目录为基准，默认输出目录则始终位于仓库下。

Windows 下构建前需停止前端开发服务：Vite 会占用 Rollup 原生模块，导致 `npm ci` 替换依赖时出现 `EPERM`。脚本会在安装前检测本项目的依赖占用；加上 `--stop-dev-server` 可明确停止检测到的本项目 Vite/esbuild 进程，不影响其他项目的同名进程。构建结束后，在 `web` 目录重新执行 `npm run dev` 恢复开发服务。

也支持已有 `GOOS`/`GOARCH` 环境变量，命令行参数优先；指定目标时文件名包含系统和架构。`--all` 忽略这两个环境变量，不能与 `--os`/`--arch` 混用。脚本只生成二进制，不进行 macOS Developer ID 签名或公证。

也可手动构建：

```bash
cd web
npm ci
npm run build
cd ..
go build -tags frontend -o starhub .
```

默认 `go build ./...` 和 `go test ./...` 保持纯后端模式，不依赖 Node 或 `web/dist`。带 `frontend` 标签前必须先构建前端。发行包仅嵌入 `dist`，浏览器深链接可刷新；`/api`、`/v1` 的错误和方法检查仍由 Go API 处理。

### 前端开发与验证

先运行 `go run .`，另一个终端执行：

```bash
cd web
npm ci
npm run dev
```

访问 Vite 打印的地址；`/api` 代理到 `http://127.0.0.1:3000`，可通过 `STARHUB_API_URL` 更改目标。代理保留浏览器 Host，因此兼容同源写请求保护。开发时不设置 `STARHUB_COOKIE_SECURE=true`。

将 `web/.env.example` 复制为 `web/.env.local`，把 `STARHUB_API_URL` 设置为后端实际地址；例如使用 `config.example.yml` 时设为 `http://127.0.0.1:3008`。`/api` 和 `/v1` 共用该代理目标。终端环境变量优先于 `.env` 文件，修改配置后重启 Vite。本地代理开发时保持 `VITE_API_BASE_URL` 为空。PowerShell 启动命令及配置优先级详见 [DEV.md](DEV.md)。

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test:unit
npm run build
npx playwright install chromium
npm run test:e2e
```

浏览器测试启动独立 Go 路由、临时 SQLite 和本地模拟上游，占用 `127.0.0.1:39781`；不访问生产数据库或真实提供商。Windows 检测到本机 Chrome 时优先使用它，否则使用 Playwright Chromium。CI 还验证默认和 `frontend` 两种 Go 构建。

### 容器与 HTTPS

Docker Compose 和 PowerShell 部署说明见 [DOCKER_DEPLOYMENT.md](DOCKER_DEPLOYMENT.md)。
首次执行 `./init-deploy.ps1`，再执行 `./build-deploy.ps1`，即可构建包含前端的镜像、更新容器并等待健康检查。
默认地址为 `http://127.0.0.1:3008`；`-BuildOnly` 仅构建，`-WithResource` 加入同级 resource 的共享网络。
部署配置使用独立的 `.env.docker` 文件。

```bash
docker build -t starhub .
docker run --rm -p 3000:3000 -v starhub-data:/data -e STARHUB_ROOT_PASSWORD=change-this-password starhub
```

容器构建默认使用 Go 官方模块代理。若网络无法访问，可通过 `--build-arg GOPROXY=https://goproxy.cn,direct` 指定与本机 Go 环境一致的模块代理。

镜像通过多阶段构建包含控制台，以非 root 用户运行，SQLite 持久化到 `/data`。由反向代理终止 HTTPS 时，设置 `STARHUB_COOKIE_SECURE=true` 并保留原始 Host。管理写请求拒绝跨站来源，管理响应设置 `Cache-Control: no-store`；`/v1` 流式转发不应用管理端保护。会话只使用 HttpOnly Cookie，前端不将登录凭据写入浏览器存储。

### 管理接口兼容性说明

普通管理员可以查询用户，只有 root 可以修改用户。设置用户 `quota` 或令牌 `remain_quota`（包括开启不限额）时，提交读取时的 `expected_quota`：遗漏返回 400，余额已变化返回 409，整次修改不生效。创建令牌必须通过 `model_limits` 提交非空的可用模型 ID 列表。更新时省略该字段保留原授权，禁止清空。历史空列表不授权任何模型，后续新增模型需要单独授权。更新令牌的 `group`、`allow_ips`、`auto_groups` 或渠道的 `base_url` 时，省略表示不修改，空字符串表示清空。令牌创建的显式零额度会被保留。

控制台将 `quota` 展示为实扣、`unfunded_quota` 单独展示为未收费用，最小 1 quota 显示为 $0.000002；运行指标是进程快照，日趋势来自 UTC 消费聚合。

### 可选 YAML 启动配置

复制 [`config.example.yml`](config.example.yml) 为私有 `config.yml`，用 `./starhub --config /path/to/config.yml` 启动，或设置 `STARHUB_CONFIG=/path/to/config.yml`。不指定文件时保持原有默认值和环境变量行为。命令行参数优先于 `STARHUB_CONFIG`。文件必须声明 `version: 1`；未知字段、无效值或文件不存在时会报错并停止启动。相对路径的 `database.sqlite_path` 以 YAML 文件所在目录为基准。

文件包含 `server.port`、`database.sqlite_path`、`security.force_secure_cookie`，以及下表七项运行选项的 `initial_options`。root 初始密码仍通过 `STARHUB_ROOT_PASSWORD` 提供，不放进 YAML。环境变量覆盖对应的 YAML 启动值和初始值。只要 `security.force_secure_cookie: true`，即使 `STARHUB_COOKIE_SECURE=false` 或数据库中的选项为 false，Cookie 仍必须使用 Secure。端口、数据库路径和这个安全下限变更后需重启；`initial_options` 只填充数据库缺失的键，已有值通过 `PUT /api/option` 修改并按版本热重载。

Docker 部署可只读挂载该文件并传入 `--config /etc/starhub/config.yml`；文件中的 `database.sqlite_path` 应设为 `/data/starhub.db`，使 SQLite 保留在 `/data` 数据卷。镜像不再通过内置环境变量固定端口和数据库路径。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `STARHUB_PORT` | `3000` | HTTP 监听端口 |
| `STARHUB_DB` | `starhub.db` | SQLite 数据库文件路径 |
| `STARHUB_ROOT_PASSWORD` | `123456` | root 用户初始密码(**生产环境务必修改**) |
| `STARHUB_CHANNEL_TEST_INTERVAL` | `1800` | 渠道后台测活间隔(秒,`0` 关闭) |
| `STARHUB_TASK_POLL_INTERVAL` | `60` | 任务后台轮询间隔(秒,`0` 关闭) |
| `STARHUB_COOKIE_SECURE` | `false` | HTTPS 反向代理后设为 `true`；直接 TLS 请求自动设置 Secure Cookie |

`STARHUB_PORT`、`STARHUB_DB`、`STARHUB_ROOT_PASSWORD` 属于启动配置。修改端口或数据库路径需要重启；root 密码变量只在新数据库初始化时使用。测活、轮询和 Cookie 变量是新数据库首次初始化时的默认值；初始化后以数据库选项为准。若部署环境设置 `STARHUB_COOKIE_SECURE=true`，后台不能将其降低为不安全的 Cookie。

### 运行配置与热重载

下列选项可以通过 `PUT /api/option` 更新，无需重启。间隔单位为秒，`0` 表示关闭任务；IP 和用户限流必须大于 `0`，Token 和模型限流的 `0` 表示不限流。

| 选项键 | 默认值 | 用途 |
| --- | ---: | --- |
| `channel_test_interval` | `1800` | 渠道测活间隔 |
| `task_poll_interval` | `60` | 待完成任务轮询间隔 |
| `cookie_secure` | `false` | 反向代理终止 TLS 时使用 Secure Cookie |
| `ip_rate_limit` | `240` | 每 IP 每分钟请求数 |
| `user_rate_limit` | `120` | 每用户每分钟请求数 |
| `token_rate_limit` | `60` | 每 Token 每分钟请求数 |
| `model_rate_limit` | `200` | 每模型每分钟请求数 |

配置更新先校验并带版本号提交数据库，再应用到当前进程。共用数据库的其他进程每秒检查版本并重载。`GET /api/option/status` 返回数据库版本、当前进程已应用版本及近期在线进程的版本；`GET /api/option/history?limit=50` 查询变更；`POST /api/option/rollback` 使用 `{"version":1,"expected_version":2}` 恢复第 1 版变更前的值。`PUT /api/option` 可附带 `expected_version`，并发修改冲突返回 409。Webhook URL 历史值会脱敏，不能通过历史回滚。进行中的请求沿用受理时的计价快照。

### 首次登录

默认内置超级管理员账号:

- 用户名:`root`
- 密码:`123456`(或 `STARHUB_ROOT_PASSWORD` 设置的值)

## 使用指南

### 1. 登录管理后台 API

```bash
curl -X POST http://localhost:3000/api/user/login \
  -H "Content-Type: application/json" \
  -d '{"username":"root","password":"123456"}'
```

登录成功后:

- 响应体中返回 `session` 字段(有效期 7 天)
- 同时设置名为 `session` 的 HttpOnly Cookie

后续管理接口可通过 Cookie 携带会话,也可使用 `Authorization: Bearer <session>` 头(见 `middleware/session.go`)。

### 2. 创建上游渠道(管理员)

```bash
curl -X POST http://localhost:3000/api/channel \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <session>" \
  -d '{
    "name": "openai-main",
    "type": 1,
    "key": "sk-xxxx",
    "base_url": "https://api.openai.com",
    "models": "gpt-4o,gpt-4o-mini",
    "group": "default"
  }'
```

- `models` 为逗号分隔的模型列表
- `base_url` 不含 `/v1` 路径(由适配器拼接),留空使用各协议官方默认地址

支持的渠道类型:

| type | 协议 | 鉴权 / 路径风格 | key 形态 |
| --- | --- | --- | --- |
| `1` | OpenAI 兼容 | `Authorization: Bearer`,`/v1/chat/completions` 等标准路径 | API key(多 key 用换行分隔) |
| `14` | Anthropic Claude | `x-api-key` + `anthropic-version`,`/v1/messages` | API key |
| `15` | AWS Bedrock | SigV4 签名,`/model/{modelId}/invoke[-with-response-stream]` | `accessKeyId\|secretAccessKey\|region` |
| `25` | Google Gemini | `x-goog-api-key`,`/v1beta/models/{model}:generateContent`(渠道 base URL 以 `/v1` 或 `/v1beta` 结尾即可钉定 API 版本,其余默认 `v1beta`) | API key |
| `42` | Google Vertex AI | `Authorization: Bearer <access token>`,`{region}-aiplatform.googleapis.com/v1/projects/{project}/locations/{region}/publishers/google/models/{model}:generateContent` | 服务账号 JSON(可选 `region` 字段,默认 `us-central1`) |

任何入站协议可以路由到任何渠道类型:例如客户端用 Claude 格式(`/v1/messages`)请求 `gpt-4o-mini`,网关会做 DTO 互转后发给 OpenAI 渠道,再把响应转回 Claude 格式(含流式事件与错误封套的互转)。Gemini 原生请求(`/v1beta/models/{model}:generateContent`)同样互转到非 Gemini 渠道并以 Gemini 封套返回。协议相同时(如 Claude 入站 → Claude 渠道、Gemini 入站 → Gemini 渠道)走字节级透传。跨协议工具循环保持配对(functionResponse 携带函数名,Gemini 原生 call id 保留),**流式工具调用也经转换保真**(OpenAI 参数增量片段、Gemini/Claude 整段调用、Claude `tool_use` 块),URL 引用图片转换为 Gemini `fileData` part,OpenAI `reasoning_effort` / Claude thinking budget 会映射为 Gemini `thinkingConfig`(2.5 系列用 budget,Gemini 3/4 用 level)并可回转。**结构化输出契约同样互转**(OpenAI `response_format` ↔ Gemini `responseMimeType`/`responseSchema`,含 Schema 大小写方言互转);目标协议无法表达请求契约时**失败关闭**——跳过该渠道改走原生渠道,绝不静默丢约束(`safetySettings` 同理)。

非聊天模式同样按供应商转换(`channel.ModeConverter`):`/v1/embeddings` 由 Gemini 渠道以 `batchEmbedContents` 承接,`/v1/images/generations` 由 `imagen*` 模型以 Imagen `:predict` 承接(响应均回转为 OpenAI 线格式,计费不变)。原生 Gemini 准入还放行 `cachedContent` 引用(按上游 usageMetadata 以缓存读折扣结算)、`candidateCount`>1 与 http(s) 图片 `fileData` part。原生 Gemini 模型目录列出令牌可经原生端点到达的全部模型,含由转换渠道服务的模型。

### 3. 创建 API 令牌

```bash
curl -X POST http://localhost:3000/api/token \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <session>" \
  -d '{"name": "my-token"}'
```

响应中的 `key` 字段即为可用密钥(`sk-` 前缀,48 位随机字符)。默认配额 `500000`($1),可选字段:`remain_quota`、`unlimited_quota`、`expired_time`(Unix 时间戳)、`group`。

### 4. 调用中继接口

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer sk-xxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4o-mini",
    "stream": false,
    "messages": [{"role": "user", "content": "hello"}]
  }'
```

流式调用示例:

```bash
curl -N http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer sk-xxxx" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o-mini","stream":true,"messages":[{"role":"user","content":"hello"}]}'
```

Claude 格式入站示例(`/v1/messages` 可路由到任意类型渠道,响应保持 Claude 格式):

```bash
curl http://localhost:3000/v1/messages \
  -H "x-api-key: sk-xxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4o-mini",
    "max_tokens": 1024,
    "messages": [{"role": "user", "content": "hello"}]
  }'
```

视频任务示例(提交-轮询,终态自动结算):

```bash
curl -X POST http://localhost:3000/v1/video/generations \
  -H "Authorization: Bearer sk-xxxx" \
  -H "Content-Type: application/json" \
  -d '{"model":"sora-2","prompt":"a cat surfing","seconds":8,"n":2}'

curl http://localhost:3000/v1/video/generations/<id> \
  -H "Authorization: Bearer sk-xxxx"
```

### 5. 查询可用模型

```bash
curl http://localhost:3000/v1/models \
  -H "Authorization: Bearer sk-xxxx"
```

## 管理 API 一览

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| `POST` | `/api/user/login` | 公开 | 登录 |
| `POST` | `/api/user/logout` | 登录用户 | 登出 |
| `GET` | `/api/user/self` | 登录用户 | 当前用户信息 |
| `GET` / `PUT` | `/api/user` | 管理员 | 用户列表 / 更新用户 |
| `POST` / `GET` / `PUT` / `DELETE` | `/api/channel`(`/{id}`) | 管理员 | 渠道管理(支持 1/14/15/25 四类) |
| `POST` | `/api/channel/test/{id}` | 管理员 | 渠道测活(探针按渠道协议自动转换) |
| `POST` / `GET` / `PUT` / `DELETE` | `/api/token`(`/{id}`) | 登录用户 | 令牌管理 |
| `GET` / `PUT` | `/api/option` | 管理员 | 系统选项(含倍率配置) |
| `GET` | `/api/option/status` | 管理员 | 数据库与实例配置版本 |
| `GET` | `/api/option/history` | 管理员 | 配置变更历史 |
| `POST` | `/api/option/rollback` | 管理员 | 恢复历史选项值 |
| `GET` | `/api/log` | 登录用户 | 消费日志 |

## 中继 API 一览

| 方法 | 路径 | 入站格式 | 说明 |
| --- | --- | --- | --- |
| `POST` | `/v1/chat/completions` | OpenAI | 聊天补全(流式 / 非流式) |
| `POST` | `/v1/messages` | Claude | 聊天补全(流式 / 非流式),Claude SDK 可直接对接 |
| `POST` | `/v1/embeddings` | OpenAI | 向量嵌入 |
| `POST` | `/v1/rerank` | OpenAI | 重排(Cohere 兼容格式) |
| `POST` | `/v1/audio/speech` | OpenAI | 语音合成(音频透传) |
| `POST` | `/v1/audio/transcriptions` | multipart | 语音转文字(表单 + 文件,重试可重放) |
| `POST` | `/v1/audio/translations` | multipart | 语音翻译 |
| `POST` | `/v1/images/generations` | OpenAI | 文生图(按张计价,`stream` 支持 SSE) |
| `POST` | `/v1/images/edits` | multipart | 图生图(multipart 重放,`n` 与 JSON 路径同界) |
| `POST` | `/v1/video/generations` | OpenAI | 视频任务提交(Sora 风格) |
| `GET` | `/v1/video/generations/{id}` | - | 视频任务轮询(终态触发结算) |
| `GET` | `/v1/realtime?model=...` | WebSocket | Realtime 会话双向透传,`response.done` 的 usage 结算 |
| `GET` | `/v1/models` | - | 模型列表 |

中继鉴权支持 `Authorization: Bearer sk-...` 与 `x-api-key: sk-...` 两种头(Claude SDK 默认使用后者)。所有中继端点共享 `TokenAuth → UserRateLimit → Distribute → Relay` 链路与三段式计费。

## 计费说明

计费采用三段式资金安全模型(「预扣 → 结算 → 退款」):

```
请求前  PreConsumeQuota    按 tokenizer 估算的 prompt + max_tokens×n 的补全预算预扣
响应后  PostConsumeQuota   按上游真实 usage(含 cache / audio 细分)结算,多退少补
失败时  RefundPreConsumedQuota  全额退还预扣
```

- **预扣防并发透支**:预扣在单一写事务内完成「校验 + 扣减」(SQLite 串行化写入,等效 `lockForUpdate` 行锁),用户余额 1 元同时发 10 个请求不可能全部放行
- **结算原子落账**:差额调整、token / user / channel 的 used_quota 累计与消费日志在同一事务内提交,账目始终对得上
- **计价优先级**:表达式计价(`model_price_expr`) > 按次计价(`model_price`) > token 计价(倍率公式)
- 所有 float→int 换算走 `common/quota_math.go` 饱和截断(防溢出回绕成负数=送钱),被截断/钳制的请求在日志中留下 `quota_saturation` 审计标记

token 计价公式位于 `relay/pricing.go`:

```
有效输入  = 文本 + cached × cache_ratio + 输入音频 × audio_ratio
有效输出  = 文本 × completion_ratio + 输出音频 × audio_ratio
消耗配额  = (有效输入 + 有效输出) × model_ratio / 1,000,000 × 500,000 × group_ratio × other_ratio
```

即每 100 万 tokens 在 `ratio = 1` 时计费 $1(500000 配额)。`other_ratio` 由特殊乘数累乘(`relay.PriceData.AddOtherRatio`):图片的「尺寸 × 品质 × 张数」、视频任务的「秒数 × 张数」都挂在同一条链上,复用同一套钳制与审计。

可在 `PUT /api/option` 中热更新的选项:

| 选项键 | 形态 | 说明 |
| --- | --- | --- |
| `group_ratio` | `{"default":1}` | 分组倍率 |
| `model_ratio` | `{"gpt-4o":2.5}` | 模型 token 倍率(未命中回退 `1.0`) |
| `completion_ratio` | `{"gpt-4o":4}` | 补全倍率(未命中回退 `4.0`) |
| `model_price` | `{"model":0.01}` | 按次计价(USD/次,命中后忽略 token 数) |
| `model_price_expr` | `{"model":"<expr>"}` | 表达式计价(USD/次),支持阶梯价/动态价,语法与安全约束见 `pkg/billingexpr/expr.md` |
| `cache_ratio` | `0.5` | cached prompt token 折扣(OpenAI 口径 0.5) |
| `audio_ratio` | `40` | audio token 乘数 |

### 请求侧校验与计量

- 聊天:`n`(`1..10`)与 `max_tokens` / `max_completion_tokens` / Claude `max_tokens`(`0..100000`)在**请求验证阶段**拒绝越界(400),乘数上界决定了预扣额度不可能被恶意放大
- 图片:`n`(`1..128`)在 JSON 路径与 multipart 路径共享同一计费闸门(含 uint 回绕负值);全角 `×` 尺寸直接拒绝并提示用 `x`
- 任务:`seconds`(`1..60`)与 `n`(`1..10`)同上
- 流式请求自动注入 `stream_options.include_usage`;上游不返回 usage 时按本地累计的 SSE 内容估算,不漏计
- 上游 usage 的 `prompt_tokens_details.cached_tokens`、`completion_tokens_details.audio_tokens` 等细分参与结算,且细分值被钳制在总量之内(谎报的 usage 无法放大折扣)
- 请求失败、上游 4xx/5xx 错误时退还预扣配额

### 各端点的计费口径

| 端点 | 预扣 | 结算 |
| --- | --- | --- |
| chat / messages | prompt 估算 + max_tokens×n 预算 | 上游 usage(含 cache / audio 细分),缺省回退本地估算 |
| embeddings / rerank | 输入 token 估算 | 上游 usage 的输入 token |
| TTS | 按次价或输入 token 估算 | 音频响应无 usage,按输入计 |
| STT | 按次价或音频时长估算(文件字节数启发式) | verbose_json 的 duration(≈25 token/秒),否则维持估算 |
| images | 按次价 × 尺寸倍率 × 品质倍率 × n | 上游实际返回张数([1,128] 之外的恶意值回退请求值;流式按 completed 事件计数) |
| video 任务 | 按秒价 × seconds × n | 终态差额结算:成功按请求参数,取消半价,失败全额退款 |
| realtime | 按次价或保守 token 预算 | `response.done` 的 usage(含 audio 细分),缺省按会话文本估算 |

## 项目结构

```
starhub/
├── main.go                        # 入口:加载配置、初始化数据库、启动后台任务、监听服务
├── internal/router/               # 路由表与中间件链(控制台 → 管理安全 → 限流)
├── e2e/                           # P0-P7 端到端集成测试(mock 上游,按阶段分文件)
│   ├── e2e_test.go                # P0-P2 中继链路、故障切换/退款、计价与结算
│   ├── e2e_p3_test.go             # P3 协议矩阵 / 全端点 / 任务 / Realtime
│   ├── p3_performance_test.go     # P3 本地性能探针(需 STARHUB_P3_PROFILE=1)
│   └── e2e_p6_browser_test.go     # 供 Playwright 使用的隔离服务器 fixture
├── common/                        # 常量、上下文键、加解密、统一响应、配额饱和换算、multipart 解析
├── controller/                    # HTTP 处理器;relay.go 系列承载共享重试循环与各模式流程
├── middleware/                    # 鉴权(UserAuth/AdminAuth/TokenAuth)、会话、渠道路由(Distribute,支持 multipart)
├── model/                         # GORM 数据模型(user/token/channel/ability/log/option/task)与事务化配额操作
├── relay/
│   ├── dto/                       # 统一中间表示(IR)+ 各协议 wire DTO 与互转(openai/claude/gemini/bedrock/image/audio/task)
│   ├── channel/                   # ChatAdaptor / TaskAdaptor 接口与四个供应商包(openai/claude/gemini/aws)
│   ├── relay_adaptor.go           # 适配器注册 switch(新渠道在此接线)
│   ├── chat_writer.go             # IR → 客户端协议的响应/流式序列化(P3.2 矩阵的出站侧)
│   ├── pricing.go / quota.go      # 计价引擎与三段式配额(所有模式共用)
│   ├── image_pricing.go           # 按张计价(尺寸×品质×张数,含护栏)
│   ├── task_billing.go            # TaskPricing → 配额换算
│   ├── ws.go / realtime.go        # RFC 6455 帧编解码与 Realtime 会话中继
│   └── validate.go / estimate.go  # 请求侧校验与 token 估算
├── pkg/billingexpr/               # 计费表达式引擎(阶梯价/动态价,设计约束见 expr.md)
├── service/                       # 渠道测活、任务轮询(reaper)、禁用策略
├── setting/                       # 倍率与价格运行时配置(内存 + 数据库持久化)
└── doc/                           # 需求与架构参考文档
```

### 中继链路

```
Client ──TokenAuth(校验令牌/配额/分组)──▶ UserRateLimit ──▶ Distribute(解析并缓存
      请求体/模型/stream;multipart 缓存原始字节与 Content-Type)
      ──▶ Relay(选渠道 → 预扣费 → 重试循环:5xx/超时/网络错误按优先级阶梯切换渠道,
              不支持该模式的渠道跳过;4xx 错误封套按入站协议转换后透传终止;
              成功结算,全失败退款)──▶ 后台测活(自动禁用/恢复渠道)+ 任务 reaper(终态结算)
```

各中间件通过 request context 传递状态(`CtxUsingGroup` → `CtxRequestBody`/`CtxRequestModel`/`CtxRequestContentType`),渠道选择与重试由 `controller/relay.go` 的 `relayFlow` 完成(轨迹 `used_channels` 记录 `1->2->3`),见 `main.go` 中 `NewRouter` 的注释约定。

可重试请求在通用上游故障后耗尽发送次数或重试时限时，网关返回 HTTP 502。OpenAI 兼容响应在 `error.code` 中返回 `retry_budget_exhausted`，各协议的请求日志均记录该错误码。具有明确分类的上游错误，以及限流、服务不可用和超时响应，继续沿用原有状态码映射并带上可用的 `Retry-After`。

## 测试

```bash
go test ./...        # 全部测试(单元 + e2e)
go test -v ./...     # 详细输出
```

测试覆盖:加密与密钥校验(`common`)、配额结算与图片计价不变量(`relay`)、协议互转(`relay/dto`)、SigV4 官方文档向量与事件流解析(`relay/channel/aws`)、WebSocket 帧编解码(`relay/ws`)、倍率解析(`setting`)、数据层(`model`)、渠道健康规则(`service`)以及完整中继链路(`e2e/`,内置各协议 mock 上游:OpenAI / Claude / Gemini / Bedrock / 图片 / 任务 / Realtime)。

## License

本项目暂未声明开源协议,默认保留所有权利。
