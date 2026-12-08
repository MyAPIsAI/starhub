本文件是本轮新增的实现分析；上一条答复的原文单独保存在 [azure-openai-support-analysis-2026-12-08.md](azure-openai-support-analysis-2026-12-08.md)，没有把新增结论插入原文。本轮只写分析文档，不修改业务代码、不提交实现、不调用真实 Azure 服务。

**结论与支持范围**

可以实现。建议在 StarHub 新增 Azure 专用通道类型和适配器，接入现有 resource 导入、资源发布、转发及探测链路。source 的 `typeCode=3` 保持独立供应商身份，报文协议继续归为 OpenAI；供应商类型与报文格式分别处理。

首期目标是支持截图中的模式：Azure 资源根地址、API Key、部署名称、按通道保存的 API 版本，以及 Chat Completions 的普通响应和 SSE 流式响应。调用方仍请求 StarHub 的 `/v1/chat/completions`，StarHub 转为 Azure 部署路径；无需调用方了解上游 API Key 或 Azure 地址。

此处默认版本 `2025-04-01-preview` 来自 resource 的当前实现，不代表微软当前推荐版本，也不能保证所有区域、模型或参数都可用。已有 source 显式版本必须保留，不自动升级。微软也有新版 v1 API；本次方案首先对齐 resource 的带日期版本和部署路径模式，未来若接入 v1，应明确配置 API 模式，不能靠 BaseURL 猜测并静默切换。

微软文档确认带日期版本模式使用部署路径、`api-version` 查询参数及 API Key 的 `api-key` 请求头，见 [REST 版本与鉴权说明](https://learn.microsoft.com/en-us/azure/foundry/openai/reference-preview?view=foundry-classic)。新版接口见 [Azure OpenAI Chat REST 参考](https://learn.microsoft.com/en-us/rest/api/microsoft-foundry/azureopenai/chat)。这些链接用于核对协议，不构成已进行真实服务验证的证据。

**1. 配置模型、保存与兼容**

- 在 `relay/channel/adapter.go` 新增 `ChannelTypeAzure = 3`；在 `relay/relay_adaptor.go` 注册适配器、名称及支持类型。
- 在 `model.Channel` 新增 `APIVersion`，建议 JSON 字段为 `api_version`，数据库列为 `api_version`；resource 导入合同的 `apiVersion` 在导入边界显式转换。使用有默认空值的增量迁移，确保旧 SQLite 数据可读取。
- Azure 新建时必须填写 BaseURL、API Key 和部署名。版本为空时，按与 resource 一致的默认规则规范化并保存；后续请求读取保存值，避免代码默认值升级使已有通道悄悄变更。
- 版本采用长度上限及明确格式校验，禁止换行、查询参数拼接或任意字符串注入；不要把少数已知版本写死为永久枚举。格式合法不代表上游实际支持，实际可用性由探测确认。
- 修改 `controller/channel.go` 的创建、更新、响应和审计路径。更新使用可区分“字段未提供”和“显式提供空值”的字段类型，避免旧客户端编辑名称时清空版本。非 Azure 通道不接受有效的 Azure 专用配置；从 Azure 切换通道类型时明确清理该配置。
- API 版本是连接配置。`UpdateChannel` 比较连接字段时也应比较它，按现有规则清除旧协议探测/观察并撤销依赖旧连接的资源发布；导入路径同样处理。适用时要求重新发布，不能让新版本自动继承旧连接的成功证据。

代码依据：[Channel 定义及更新](../model/channel.go)、[通道 API](../controller/channel.go)、[适配器注册](../relay/relay_adaptor.go)。

**2. 将每个通道的版本传入适配器**

现有 `GetChatAdaptor(channelType)` 只接收类型，`ChatURL(baseURL, apiKey, model, stream)` 没有版本参数。直接增加字段但不调整这条链路，实际请求仍然不知道该用哪个版本。

建议在 `relay/channel` 定义轻量连接选项，例如 `ConnectionOptions{APIVersion string}`，由 relay 提供带选项的解析入口。Azure 返回按当前通道配置创建的适配器实例，其他供应商沿用原行为。relay 层不导入 `model.Channel`，避免包依赖环；配置由调用方显式传入。禁止将版本保存在全局可变适配器中，否则两个通道并发调用可能互相串版本。

需要核对所有实际创建适配器的入口：`controller/relay.go` 的聊天转发、`controller/relay_gemini.go` 的跨协议转发、`middleware/smart_requirements.go` 的能力筛选、`service/channel.go` 的管理探测、`service/resource_observation.go` 的资源观测、`service/upstream.go` 的恢复探测，以及非聊天接口的拒绝路径。可保留旧解析入口用于不需要连接配置的静态判断，但真实 Azure 网络请求不能走丢失版本的入口。

因现有 `ChatURL` 返回值没有 error，建议在配置校验及带选项的解析入口提前拒绝无效 Azure 配置，再构造 URL；不要用空地址或 OpenAI 默认地址掩盖错误。

**3. Azure 转发适配器**

新增 `relay/channel/azure`，可组合复用 OpenAI 的报文转换、响应解析及用量统计，但必须显式覆盖 URL、鉴权、非聊天能力和实时能力，避免嵌入 OpenAI 适配器后意外继承其全部端点。

| 项目 | 建议行为 |
|---|---|
| 原生入站格式 | `dto.InboundOpenAI` |
| 聊天地址 | `{base}/openai/deployments/{deployment}/chat/completions?api-version={version}` |
| 鉴权 | 设置 `api-key`，不发送普通 OpenAI 的 Bearer API Key |
| 上游部署 | 使用已解析的 `UpstreamModel` / `RuntimeModel`，不能用公共模型别名拼接路径 |
| 普通响应 | 复用并验证 OpenAI 响应与 usage 解析 |
| SSE 流式响应 | 验证内容、工具调用、最终 usage、结束帧和中断处理 |
| 首期其他模式 | `ModeURL`、模型相关非聊天 URL、`RealtimeURL` 明确返回 `ErrUnsupportedMode`；不注册异步视频任务能力 |

URL 使用结构化解析、部署名单路径段转义及 `url.Values` 设置版本。BaseURL 规范应与 resource 对齐，统一处理尾部 `/` 和可接受的 `/openai` 后缀；对完整请求路径、已有查询参数、用户信息及 fragment 明确拒绝或按共同规则规范化，不盲目重复拼接。不要强制仅接受微软公共域名而破坏已明确允许的代理或私有端点；也不要改变项目已有地址访问控制。

复用 `PreparePassthroughBody` 前需要核对选定版本是否支持当前的 `stream_options.include_usage` 行为。旧版或特殊模型可能不接受某些请求参数，不能因为资源类型是 Azure 就假定任意 OpenAI 参数都兼容；也不能遇到 400 后静默删除未知参数重试。已有流式 usage 计费及中断结算逻辑应保持一致，不完整响应不能标记为成功。

部署名称可以与模型名称不同，例如调用方模型 `gpt-4o` 对应部署 `prod-east-chat`。资源导入已经保存 `CanonicalModel` 与 `UpstreamModel`，方案应复用这层映射，并检查路径、转换报文和探测是否都使用同一个部署名。授权、价格及对外模型标识继续按现有公开模型规则处理，不能因部署名改变而绕过模型授权或更改计费对象。

**4. resource 导入、指纹与资源发布**

- `model/resource_entry_contract.go` 增加 `3 -> ChannelTypeAzure`。只对 Azure 开放并校验 `APIVersion`；`organization`、`proxy`、非空头/参数覆盖等当前不支持选项继续按原规则拒绝，避免扩大为不完整的通用配置支持。
- 构造本地 Channel 时保存版本，现有通道更新时也复制版本；只修改新建构造逻辑会导致再次同步仍使用旧值。
- `resourceNativeProtocol` 将 Azure 归为 `OpenAI`；source 本身的 `catalogProfile.family()` 也将 Azure 归为 OpenAI。这样 `endpointTypes=["openai"]` 可映射聊天能力，无需把整个资源协议枚举扩为 Azure。
- 初期只允许已实现的聊天能力。source 若声明 `openai-response`、`embeddings`、图像等，保持明确拒绝，直到相应适配器及验收完成；不能直接复制 OpenAI 的全部能力分支。
- 将版本加入 source 所有的连接指纹，覆盖本地漂移检查、重复导入、重新同步及归档后的恢复。`InputDigest` 当前已经对完整输入计算，因此包含版本；但 `entryChannelFingerprint` 目前没有版本，仍需补齐。
- 本地 `ChannelEndpointGeneration` 及 `UpstreamEndpointGeneration` 均需将 Azure 的有效版本计入连接身份，防止旧探测回写、新连接沿用旧保护状态。source 的 `endpointGeneration` 继续按导入合同处理，另核对其版本变更是否引起代际变化；不要混淆 source 与本地生成的两类身份。
- 现有原子导入、源所有权、凭据加密、禁用暂存、显式发布和失败保留旧配置的行为继续适用。通道版本变更触发撤销及重新发布，重复导入不重复开放资源。

特别的升级风险：直接给所有通道的指纹输入追加一个空字符串字段，会改变已有非 Azure 的摘要，可能让已导入通道全部被误判为本地修改，或让路由保护信息过期。建议只在 Azure 类型加入新的版本化指纹分支，保持旧类型原有摘要字节；也可设计显式迁移，但不能不迁移就全局替换摘要算法。已有非 Azure 导入状态需有升级回归用例。

代码依据：[导入合同及能力转换](../model/resource_entry_contract.go)、[导入指纹与更新](../model/resource_entry_import.go)、[协议归类](../model/resource_gateway_advanced.go)、[本地连接代际](../model/resource_platform_catalog.go)、[上游保护身份](../model/upstream.go)。

**5. 探测与管理界面**

`service/channel.go` 当前在手动指定 `protocol == "OpenAI"` 时强制将类型换为普通 OpenAI。Azure 虽然是 OpenAI 报文协议，也必须保留 Azure 的部署 URL、API 版本和 `api-key` 鉴权。应采用类似现有 Vertex 在 Gemini 协议探测中保留自身传输方式的处理，并验证自动/手动探测结果一致。

前端 `web/src/lib/channel-types.ts` 增加 Azure 类型、聊天能力标识及正确名称；API 输入、响应类型和编辑表单补充版本。BaseURL 提示填写资源根地址，模型输入提示填写部署名称；编辑导入通道时遵守现有 source 所有权和修改冲突规则，不能让界面修改绕过导入保护。

首期不开放 Azure 自动获取模型列表。resource 的 Azure profile 没有 `ModelsPath`，其模型拉取接口会明确要求手动添加；StarHub 也应隐藏或禁用自动发现入口并提供清楚提示，不能复用 `/v1/models` 并把失败解释为密钥错误。无需为手动部署录入增加管理平面凭据。

公共模型价格或身份补全不能把任意 Azure 部署名直接当作标准 OpenAI 模型名称。使用已有明确映射或保持待匹配，避免生成错误的模型身份与价格。

**6. 建议的实施顺序与验收**

| 顺序 | 任务 | 验收重点 |
|---|---|---|
| 1 | 增加 Azure 类型、版本配置、迁移与校验 | 旧数据库可启动；旧客户端更新不清空版本；非 Azure 配置不受影响 |
| 2 | 增加按通道连接选项解析及 Azure 聊天适配器 | 两个不同版本通道并发不串配置；部署 URL、请求头、普通及流式响应正确 |
| 3 | 接入导入、模型映射、指纹及代际保护 | 含 Azure 的导出可原子导入；重复同步、版本变更、本地漂移、旧摘要兼容正确 |
| 4 | 接入能力筛选、探测、观测、恢复及发布 | OpenAI 协议探测保留 Azure 传输；旧版本探测不可回写；未发布不接流量 |
| 5 | 补充管理表单、类型与部署提示 | 新建/编辑/展示保存一致；无错误的自动模型发现入口 |
| 6 | 端到端回归、风险复核与使用说明 | 导入→暂存→发布→调用→版本变更→重新发布完整闭环 |

关键自动化用例建议使用 `httptest.Server` 与隔离 SQLite，覆盖：混合普通 OpenAI/Azure 导入、单个不支持配置导致全批回滚、默认及显式版本、特殊部署名、尾部路径规范化、401/403/404/429、200 错误体、流式错误帧/中断/usage、公开别名到部署映射、跨协议转换、多密钥、失败后已有配置保留，以及未实现端点在筛选阶段被拒绝。验证授权与计费仍使用公开模型口径。

完成实现后运行项目要求的 `go build ./...`、`go vet ./...`、`go test ./...`，并按前端现有脚本执行类型/构建、针对性测试及实际界面核验。真实 Azure 验收仍需有效资源地址、部署、对应版本及凭据；本轮未执行这些验证。

**7. 后续能力边界及风险**

- 首期支持的是截图中的 API Key + 日期版本 + 部署路径聊天模式。Microsoft Entra ID 的令牌获取和续期、新版 v1、Responses、Embeddings、图像、音频、Realtime 及异步任务，分别需要对应协议与权限验证后开放，不能借普通 OpenAI 的继承关系自动宣称支持。
- 若后续支持模型相关非聊天模式，可利用已有 `ModeConverter.ModeURLForModel` 构建部署路径，但必须实现并验证匹配的请求、响应及用量处理；只增加 URL 不等于端点支持完成。
- 默认版本与实际模型/区域可用性需要真实探测。版本升级应是可审查的配置变更。
- 已经配置了不支持的代理、参数覆盖或限额的 Azure 资源，仍可能使整个导入失败；这是现有完整校验的结果。验收和文档必须明确可导入的精确配置范围。
- 跨通道串版本、部署名与公开模型混用、版本变更未撤销旧发布、摘要算法升级误伤存量通道，以及 SSE usage 丢失引起结算偏差，是本方案最需要测试的风险。

以上是待实施方案，不表示这些能力已经存在。本轮新增两份 Markdown 文档，业务代码保持原状。

**8. 上一条答复原文（2026-12-08，独立追加）**

已保存两份新文档：

- [上一条分析原文](D:/Workspace/StarHub/tmp/azure-openai-support-analysis-2026-12-08.md)：完整原样保存。
- [Azure OpenAI 实现方案](D:/Workspace/StarHub/tmp/azure-openai-implementation-plan-2026-12-08.md)：包含代码改动位置、实施顺序、验收与风险。

**可以支持，建议新增 Azure 专用通道适配器，复用现有 OpenAI 报文处理。** 实现需要完成以下环节：

1. **配置保存**：新增 Azure 类型 `3`、通道级 API 版本及数据库迁移。
2. **转发适配**：构造部署路径、携带 `api-version`、使用 `api-key`，支持普通及流式聊天响应。协议依据已对照[微软文档](https://learn.microsoft.com/en-us/azure/foundry/openai/reference-preview?view=foundry-classic)。
3. **资源导入**：开放 Azure 类型和版本字段，保留公开模型到部署名的映射。
4. **状态保护**：版本变化必须影响连接指纹、探测有效性和资源发布；同时兼容已有通道的摘要。
5. **探测与界面**：OpenAI 协议探测保留 Azure 的地址与鉴权，增加版本表单和部署名提示。
6. **验证闭环**：覆盖导入、暂存、发布、调用及版本变更后的重新发布。

主要风险是并发通道串版本、部署名与公开模型混用、旧探测结果继续生效，以及误继承尚未实现的 OpenAI 端点。建议首期完整支持聊天，其他能力逐项验证后开放。

本次仅新增文档，未修改业务代码或调用真实 Azure 服务。

**9. 本轮实施记录**

本轮按用户要求开始实现，上文分析及历史答复保持原样。

- [x] T1：配置模型、规范化、迁移及旧状态兼容。
- [x] T2：Azure 聊天适配器及各请求入口的通道配置传递。
- [x] T3：资源导入、协议归类、探测及发布闭环。
- [x] T4：管理界面、版本输入及部署提示。
- [x] T5：完整回归、审查及使用文档。

T1 验证：Azure 配置持久化、旧探测拒绝、非 Azure 摘要兼容及地址/版本校验专项通过。

T2 验证：Azure 双版本并发隔离、鉴权、端点能力拒绝、普通及 SSE 用量、流中断和错误响应测试通过；现有兼容供应商专项通过。

T3 验证：资源导入、API 版本编辑兼容、指纹漂移与原子回滚专项通过。真实 HTTP 路由使用隔离数据库与模拟 Azure 上游，覆盖暂存拒绝、显式发布后调用、部署别名、OpenAI 协议探测、重复同步、版本变更撤销和重新发布、归档拒绝。审查发现并修复资源授权 SQL 的通道类型白名单及管理响应缺少版本字段的问题。

T4 验证：前端全量 1210 项通过、4 项既有跳过，生产构建通过。浏览器覆盖 Azure 新建、刷新、编辑、版本修改保存和手动部署录入；四供应商、中英阿语、浅色桌面与深色 320px、键盘、滚动及无障碍检查通过。已查看新版中文桌面与阿语手机截图，修复 API 版本在 RTL 界面中的显示方向。证据位于 `web/test-results/channel-providers/`，日志位于 `tmp/azure-openai-browser.log`、`tmp/azure-openai-web-test.log` 和 `tmp/azure-openai-web-build.log`。

T5 已完成：Go 普通构建、含前端构建、vet、最后静态源码全量测试均通过。完整命令为 `go test ./... -timeout 20m -p 4`，结果见 `tmp/azure-openai-go-test-complete.log`。旧表迁移、多供应商混合导入、公开别名、SSE 实际路由与用量、307 禁止转发及探测失败状态专项通过。审查发现的两个既有测试夹具问题已修复，时间桶测试额外连续三轮通过。实现说明见 [Azure OpenAI](../docs/azure-openai.md)，详细修复与风险见 [最终审查](azure-openai-implementation-review-2026-12-08.md)。

本轮逐项本地提交：文档保存 `9601d65`；T1 `79fde68`；T2 `d273ebc`；T3 `957347b`；T4 `ccf1e3a`；T5 的实现、测试、审查和最终记录在本节所属提交中。未推送、部署或重启既有服务，未使用真实 Azure 凭据进行联网验收。
