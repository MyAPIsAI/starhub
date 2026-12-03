# Go 全量 31 项历史失败分析

## 原始分析（原样保存）

是的，这 31 项都对应 `*_test.go` 中的测试用例，但**不是 31 个测试文件，也不能直接等同于 31 个业务 Bug**。普通 `go build` 不会执行这些测试；不过，测试失败可能暴露真实代码问题，不能因为属于“历史失败”就忽略。

我核对了历史失败日志和当前实现，并在当前代码上抽样复跑了 16 项，仍能复现失败。按主要原因，可以将这 31 项分为以下几类：

| 类型 | 数量 | 分析结论 | 修复方向、复杂度 |
|---|---:|---|---|
| 断言或统计口径未跟随实现更新 | 13 | 多数倾向测试过时；异步计费相关还需拆开验证 | 更新断言、区分请求日志与计费记录；低至中 |
| 测试缺少数据库初始化 | 1 | 明确的测试依赖问题 | 初始化隔离数据库及相关配置；低 |
| 重试、亲和路由的模拟过程不完整 | 4 | 模拟回调没有记录“实际发送”等状态，与新实现不一致 | 完善模拟或使用真实本地 HTTP 测试服务；中 |
| 流式响应、探测响应缺少结束信息 | 4 | 测试响应不满足当前完整性校验 | 补齐正常响应，保留截断失败用例；低至中 |
| HTTP 错误码、故障转移行为与旧预期不同 | 7 | 部分属于合理行为调整，部分需要确认接口约定 | 统一错误映射与回退预期；中 |
| 路由价格限制、熔断与普通回退的边界不一致 | 2 | 需要重点核对实际业务规则 | 明确哪些限制允许回退绕过，再调整实现和测试；中至高 |

有几个具体问题值得展开。

**1. 多出的日志，并不直接证明重复扣费。**

例如 `TestBILL005ConcurrentPreConsume` 发起两个请求，前面的“一个成功、一个被拒绝”、上游调用次数及余额断言都已通过，最后因为日志有两行，而旧测试预期只有一行而失败。现在被拒绝的请求也会记录日志，因此这个断言需要区分“所有请求日志”和“成功计费日志”。见 [e2e_bill005_test.go:143](D:/Workspace/StarHub/e2e/e2e_bill005_test.go:143)。

当前日志实现也明确区分了请求观察记录与结算记录。见 [request_log.go:76](D:/Workspace/StarHub/model/request_log.go:76)。

类似地，异步任务可能存在提交记录和后续结算记录。相关测试应检查余额、资金流水、结算次数及关联关系，**不能只把日志数量从 1 改成 2，也不能仅凭两行日志判定重复扣费**。

**2. 有些确实只是旧测试断言。**

例如：

- 配置键数量仍硬编码为 28，当前实际为 30。应验证必需配置项、重复项及分发行为，而不是只修改数字。见 [price_test.go:35](D:/Workspace/StarHub/setting/price_test.go:35)。
- 取消请求仍按普通失败状态断言，而当前实现使用独立取消状态。
- 历史日志统计新增了历史请求数，旧的预期结构没有同步更新。

这些通常不需要修改生产逻辑。

**3. BytePlus 测试的崩溃，主要是测试没有初始化数据库。**

`TestBytePlusVideoConnectivityWithoutCapabilities` 直接调用探测逻辑；探测现已依赖数据库中的上游保护状态，因此触发空数据库指针。

应补齐测试初始化，不能为了让测试通过而关闭生产保护逻辑。见 [channel_video_test.go:13](D:/Workspace/StarHub/service/channel_video_test.go:13)。

另外，**panic 会中断该测试包后续执行**，因此“31 项失败”也不能证明已经覆盖了所有潜在失败。

**4. 流式测试响应不完整，当前代码将其识别为截断。**

OpenAI、Gemini 的部分模拟流没有正常结束原因；Claude 的早期 EOF 测试则仍只接受普通 EOF。Ark 探测的模拟聊天响应也缺少 `finish_reason`，而当前探测要求完整结果。见 [channel.go:234](D:/Workspace/StarHub/service/channel.go:234)。

正确方向是补齐“正常完成”的模拟响应，同时保留截断测试，验证异常能够被报告、已知用量能够被保留。不能直接吞掉 `unexpected EOF`。

**5. 错误码和路由回退，是更需要关注的实际行为问题。**

其中 4 项旧测试预期上游全失败后返回 `502`，当前返回了上游的 `500`。这是客户端能够观察到的行为差异，需要统一接口约定，再决定调整实现还是测试。见 [upstream.go:118](D:/Workspace/StarHub/controller/upstream.go:118)。

另外，上游密钥错误后返回 `502` 或切换到健康渠道，不应直接按旧测试要求改回 `401`：调用方密钥有效时，上游认证失败与调用方认证失败含义不同。

两项路由测试则受“普通回退默认开启”影响。当前部分商业筛选条件可以被普通回退绕过，严格分组另有约束。需要明确价格上限、质量要求、局部熔断分别是硬限制还是允许降级的条件。见 [routing_fallback.go:44](D:/Workspace/StarHub/model/routing_fallback.go:44)。这部分不能仅修改测试预期后就视为解决。

建议修复时先处理明确的测试初始化和旧断言，再完善模拟响应与重试测试；涉及计费、错误码和路由边界的项目，应依据业务约定逐项验证。

本轮只做分析，没有修改代码、文档或提交；也没有重新执行完整 Go 测试集。

## 修复跟踪

本节记录后续实施，不改写上方原始分析。任务开始时分支为 main，工作区干净。

| 批次 | 范围 | 状态 |
|---|---|---|
| 1 | 测试初始化、配置键、历史指标、取消状态 | 已修复，4 项定向测试通过 |
| 2 | 流式及 Ark 探测响应完整性 | 已完成：4 项及 Claude 完整流回归通过 |
| 3 | 重试与亲和路由测试 | 已完成：真实 HTTP 发送与重试边界定向通过 |
| 4 | 请求日志与异步计费验证 | 已完成：10 项日志/计费定向测试通过，含唯一资金流水关联及双方余额 |
| 5 | 错误码和故障转移约定 | 已完成：错误码矩阵、认证保护、退款、指标与独立告警路径通过 |
| 6 | 路由限制与普通回退边界 | 已完成：严格策略与允许普通兜底的独立回归通过 |
| 7 | Go 全量构建、静态检查、测试 | 已完成：构建/静态检查/全量无缓存测试均通过，原 31 项全通过且无跳过 |

### 逐项状态

用户后续要求每修复 1 个问题单独提交。前 4 项已在 c88a217 验证提交，其余按以下条目分别记录。

| 测试 | 状态与结果 |
|---|---|
| TestPricingOptionDispatcher | 已完成：验证必要键及唯一性，定向通过 |
| TestBytePlusVideoConnectivityWithoutCapabilities | 已完成：初始化隔离数据库，定向通过 |
| TestMetricsPersistedUsage | 已完成：历史请求数断言，定向通过 |
| Test6xxClientCancellation | 已完成：独立取消状态，定向通过 |
| TestClaudeStreamRetainsKnownInputAtEarlyEOF | 已完成：修复生产转换器忽略 message_start 用量，保留 unexpected EOF；含完整流的快照回归通过 |
| TestArkCapabilityProbes | 已完成：正常聊天探测模拟补齐 finish_reason，定向通过 |
| TestP3ClaudeInboundToOpenAIChannel | 已完成：OpenAI 模拟补齐完成原因和独立用量尾帧，定向通过 |
| TestP3OpenAIInToGeminiChannel | 已完成：Gemini 模拟流补齐 STOP，定向通过 |
| TestRelayFlowRuleAffinitySkipRetry | 已完成：本地 HTTP 服务经过真实准入、发送和错误分类，验证绑定失败只发送一次；定向通过 |
| TestAffinitySkipRetryRequiresActualHit | 已完成：未命中绑定时使用真实 HTTP 失败后成功，验证 off/prefer 均可重试；定向通过 |
| TestCommercialRetryBudgetAndUncertainBoundary | 已完成：真实 HTTP 503 按配置预算尝试，发送后断连的副作用请求只执行一次；定向通过 |
| TestSmartRetryChecksEveryCandidate | 已完成：兼容性筛选后实际发送再验证全阶段排除，含筛选错误回归通过 |
| TestBILL005ConcurrentPreConsume | 已完成：并发成功/拒绝日志分别验证，拒绝零扣费零上游发送，成功金额与余额一致；定向通过 |
| TestBILL007RechargeThenConsume | 已完成：充值前拒绝记录零扣费，充值后成功记录及余额/用量精确核对；定向通过 |
| TestP2ConcurrentPreConsumeNoOverdraft | 已完成：2 成功/2 拒绝分别校验，成功纳美元金额及双方余额一致；定向通过 |
| TestNativeProtocolsUseRegisteredAuthRateAndBillingChain | 已完成：原生协议成功结算与限流拒绝分开验证，拒绝零发送/零扣费；全部协议子用例通过 |
| TestGroupAccountPolicyControlsRealRelayAndPublicCatalog | 已完成：4 种协议的分组拒绝均有记录且零扣费/零发送，权限撤销与恢复测试通过 |
| TestGroupConfigurationRoutesKeepUnrelatedPricesAndApplyExplicitDisable | 已完成：禁用分组的拒绝记录保留，确认零扣费/零发送并保留配置审计断言；定向通过 |
| TestIndependentTokenHTTPReservesHighestClassAndRefundsFreeTariffs | 已完成：拒绝与成功记录分离，免费调用仍验证退款、历史账单和账户/令牌用量；定向通过 |
| TestP3TaskLifecycle | 已完成：提交观察与结算分别校验，资金消费流水仅一条且关联同一预扣/账单，预扣已完成；重复轮询测试通过 |
| TestVideoSubmitKeepsCapturedPricesWhileUpstreamAccepts | 已完成：捕获价格的 80000 扣费与唯一消费流水/已完成预扣一致，非仅修改日志数量；定向通过 |
| TestNativeResponseLifecycleActualRouterRetainsOriginalAccount | 已完成：逐一验证上游生命周期次数、唯一消费流水、取消状态、实际用量、账户与令牌精确余额；定向通过 |
| TestBILL002FullFailureRefund | 已完成：生产终止映射将供应商 500 转为网关 502，完整退款/失败日志/零使用量测试通过 |
| TestP5Observability | 已完成：补齐合法结束标记；验证生产凭证保护与旧渠道禁用告警为独立路径，指标及 webhook 通过 |
| TestFailedRelayModelAttribution | 已完成：同一错误映射修复后，OpenAI/Claude 重试耗尽、请求模型归属、退款全部子用例通过 |
| TestP1RelayFailoverRefundAndTrace | 已完成：受控错误分类断言替代旧原始错误文本，退款/轨迹/400 不重试均通过 |
| TestP1BackgroundChannelTestRecovers | 已完成：验证供应商认证失败为 502 且凭证独立隔离；显式构造旧自动禁用状态测试后台恢复，手动禁用保持；定向通过 |
| TestP1MultiKeyChannelKeyIsolation | 已完成：坏凭证独立保护、配置状态不变、后续好凭证可用且只扣成功费用，管理响应不暴露密钥；定向通过 |
| TestP0EndToEndRelayFlow | 已完成：隔离认证失败与健康回退场景；验证凭证保护、含拒绝的用户/全局统计、手动探测证据持久化且不改健康；完整端到端通过 |
| TestScoredRoutingConstraintsSurviveStaleSnapshot | 已完成：明确 RequireScored 硬约束，验证新旧快照均不绕过价格/质量，保留普通兜底允许降级的独立回归；定向通过 |
| TestLocalCircuitHalfOpenAndLateSuccessFence | 已完成：严格分组下熔断禁止回退，迟到成功不关闭熔断，半开租约及退避恢复均通过 |

### 错误映射约定

沿用已有端到端约定：供应商内部 500 在最终失败时返回网关 502，供应商 401/403 继续转换为 502；429、503、504 及 Retry-After 保留。新增状态码矩阵测试，避免将客户参数错误或上游冷却提示误改为通用错误。错误详情继续使用受控分类，不恢复供应商原始错误文本。

### 路由边界约定

现有分组策略通过 RequireScored 区分硬约束与可降级的商业筛选。严格分组禁止普通渠道兜底，因此价格、质量和本地熔断均不能被最终回退绕过；旧的非严格策略允许普通兜底绕过商业筛选，但仍受手动禁用、目录拒绝、授权与供应商限流等边界约束。本次使旧测试显式选择其原本要求的严格策略，不改变普通兜底的既有产品行为。

## 最终验证（2026-12-03）

代码验证版本：`d3891aee3516a6f1edb304f786976e46531f3ae6`。此后仅补充验证文档与统计文件。

| 检查 | 结果 |
|---|---|
| `go build ./...` | 通过，退出码 0 |
| `go vet ./...` | 通过，退出码 0 |
| `go test -json ./... -count=1` | 通过，退出码 0；30 个测试包通过，10 个包无测试文件 |
| 顶层测试 | 1602 项通过，0 项失败，4 项按既有条件跳过 |
| 原始 31 项历史失败 | 全部执行并通过，相关子用例无跳过，剩余失败 0 |

全量测试运行时间：2026-12-03 10:32:45 至 10:39:51（UTC+08:00）。除顶层 4 项外，网络数据库测试也按既有条件跳过部分 MySQL/PostgreSQL 子用例；共 30 条测试/子用例跳过事件。原因分别为未提供一次性数据库 DSN、仅供 Playwright 使用的服务夹具，以及未显式启用性能专项。此次没有将这些环境测试改成通过，也没有隐藏失败。

验证明细：[go-historical-failures-repair-verification.json](go-historical-failures-repair-verification.json)。完整本地日志：`tmp/go-historical-failures-repair-go-test.jsonl`（保留在本地，未纳入版本库）。

生产代码实际修复两处：Claude 转换流向调用方传递初始已知用量；供应商最终 500 映射为网关 502。其余修改补齐测试依赖、合法模拟响应和现行契约断言，并强化拒绝请求零扣费、异步消费流水唯一性、精确余额及路由严格约束的验证。未关闭保护、吞掉截断错误或删除失败用例。
