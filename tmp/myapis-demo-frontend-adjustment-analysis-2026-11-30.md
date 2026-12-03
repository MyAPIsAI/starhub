# MyAPIs Demo 前端调整分析

记录日期：2026-11-30。

## 一、上一轮分析原文

以下内容原样保存上一轮分析；其中“本次仅分析，没有修改文件”指上一轮分析时的状态。

可以调整，但**如果要覆盖 Demo 的完整页面和交互，这是一次前端结构调整，部分功能还需要补充后端接口，不能只替换 CSS。**

我已在浏览器中查看 [MyAPIs-Demo.html](/D:/Workspace/MyAPIs-Demo.html) 的首页、工作台、密钥、调试台、用量、账单及管理页面，并对照当前代码。本次仅分析，没有修改文件。

**一、主要需要更改的前端部分**

| 范围 | Demo 与当前实现的差异 | 建议改动 | 复杂度 |
|---|---|---|---|
| 品牌与基础样式 | Demo 使用 M 标识、`by Shine AI`、紫蓝强调色，以及不同的卡片、边框和排版 | 调整品牌组件、主题变量和基础控件，统一深浅主题 | 低～中 |
| 首页 | 新的英文主标题、模型连线动效、三步工作流预览、协议示例和页脚 | 重组首页内容与动画；模型、价格和服务状态接现有真实数据 | 中 |
| 工作台框架 | 导航分为工作空间、资源、平台管理；顶部增加面包屑、余额和充值入口 | 拆分工作台布局，重组侧栏和顶部栏 | 中 |
| 密钥管理 | 当前以列表为主；Demo 使用大卡片，突出周期额度、最后使用、查看用量和调试 | 重做列表展示、筛选及创建表单布局，复用现有密钥操作逻辑 | 中 |
| 调试台 | 当前调试入口整合在接入中心；Demo 是独立聊天页面 | 增加独立入口、消息区、参数区、请求代码和响应详情；流式交互另行补齐 | 中～高 |
| 用量与明细 | 当前报表、调用记录、导出分散；Demo 合并成三个标签页 | 建立共用页面与筛选状态，复用调用详情和导出能力 | 中～高 |
| 余额与充值 | Demo 将金额选择、余额走势、资金汇总、流水和订单集中展示 | 重排账单页面，复用真实钱包、订单和账本接口 | 中；补齐图表数据则更高 |
| 模型广场 | Demo 展示更多价格对照、状态、用途筛选及对比入口 | 调整卡片与筛选布局，复用已有模型目录和价格组件 | 中 |
| 文档与账号中心 | 文档采用文章路径；账号中心调整标签页和信息组织 | 调整路由与布局，沿用现有认证、安全操作接口 | 低～中 |
| 平台管理 | Demo 按经营、模型与资源、运维、系统组织菜单 | 重组当前管理后台入口及页面容器，保留现有权限和管理功能 | 中～高 |

主要涉及这些源码入口：

- 品牌与主题：[brand.tsx](/D:/Workspace/StarHub/web/src/components/brand.tsx)、[theme.css](/D:/Workspace/StarHub/web/src/tokens/theme.css)、[product-shell.tsx](/D:/Workspace/StarHub/web/src/components/product-shell.tsx)。
- 首页：[brand-home.tsx](/D:/Workspace/StarHub/web/src/pages/brand-home.tsx)、[home-portal.tsx](/D:/Workspace/StarHub/web/src/components/home-portal.tsx)。
- 工作台与路由：[console-preview.tsx](/D:/Workspace/StarHub/web/src/pages/console-preview.tsx)、[main.tsx](/D:/Workspace/StarHub/web/src/main.tsx)。
- 业务页面：`features/key-list.tsx`、`create-key.tsx`、`native-key-form.tsx`、`request-playground.tsx`、`request-history.tsx`、`billing-center.tsx`、`service-quality.tsx`。
- 管理后台：[admin/index.tsx](/D:/Workspace/StarHub/web/src/pages/admin/index.tsx)。

其中，`console-preview.tsx` 同时承担布局、导航和多个业务页面。建议先拆分页面容器，再迁移视觉，减少不同模块互相影响。

**二、路由需要兼容处理**

Demo 使用 `#/…`，当前项目使用正常路径的 `BrowserRouter`。可以保留当前路由方式，同时采用 Demo 的页面结构，无须为了外观切换为 Hash 路由。

| 当前入口 | Demo 对应入口 | 建议 |
|---|---|---|
| `/console/connect?test=1` | `/console/playground` | 增加独立调试页面，兼容旧接入链接 |
| `/console/requests` | `/console/usage/logs` | 合并导航，保留旧地址跳转及筛选参数 |
| `/console/exports` | `/console/usage/exports` | 并入用量页面 |
| `/console/service-quality` | `/console/quality` | 可改显示名称，地址变化时保留兼容 |
| `/console/settings` | `/console/account` | 兼容账号中心旧链接及登录返回地址 |
| `/admin?tab=…` | `/console/system/…` | 统一管理布局，逐项映射原有功能 |
| `/docs?article=…` | `/docs/:slug` | 支持文章路径并兼容原链接 |

尤其当前 `/console/playground` 会主动跳转到接入中心。恢复独立调试页时，需要一起调整这个跳转，以及密钥、模型详情里的“调试”链接。

**三、已确认不能仅靠前端补齐的地方**

1. **密钥“最后使用时间”**

   当前 [key-adapter.ts](/D:/Workspace/StarHub/web/src/lib/api/key-adapter.ts:168) 将 `lastUsedAt` 固定为 `null`，密钥接口没有提供对应字段。

   如果要展示 Demo 的“刚刚、几分钟前”，应由后端批量返回每把密钥的最后调用时间。需要明确失败、拒绝请求是否计入；不能用前端最近一页调用记录推断全部密钥。

   **复杂度：低～中。**

2. **调试台的流式聊天**

   当前 [request-contract.ts](/D:/Workspace/StarHub/web/src/lib/request-contract.ts:162) 设置 `stream: false`，调试页面通过 `res.json()` 一次读取结果。现有请求主要由系统提示和当前输入组成。

   要实现 Demo 的聊天体验，需要增加消息历史、逐段响应解析、停止生成、切换密钥时的会话隔离，以及不同协议的结束和错误处理。后端已有相关转发基础，但调试通路仍需逐协议验证。

   **复杂度：中～高。** 仅重新布局现有单次调试功能则简单得多。

3. **用量报表的完整筛选和统计维度**

   当前用量接口主要提供按日、模型、密钥聚合。Demo 还包含小时粒度、自定义日期、分组、厂商、调用类型及不同单位的用量统计。

   完整实现需要扩展后端聚合接口，并让图表、汇总、明细与导出采用一致筛选条件。不能下载一页明细后在前端计算全量统计。

   **复杂度：中～高。**

4. **服务质量的统计口径**

   当前 [service-quality.ts](/D:/Workspace/StarHub/web/src/lib/api/service-quality.ts) 返回按模型统计的成功率、平均总耗时和总耗时 P95。

   Demo 展示的是“服务分组 × 实际模型”，还有按输入长度分桶的**首词延迟 P95**、自动切换成功数和达标判定。这些并不是同一组指标。

   若完整实现，需要补充或整理请求级采集、历史分组信息和聚合接口。现有渠道级首词指标也不能直接替代用户、模型、分组维度的统计。

   **复杂度：高，是本次范围中较大的功能增量。**

5. **经营看板与逐日对账**

   Demo 包含活跃账号、新注册账号、付费账号、消费排名，以及按账号逐日对账。

   当前管理指标和财务汇总接口提供了一部分基础数据，但不足以直接支撑上述全部组合。需要按页面增加聚合查询；对账还要明确订单、钱包、调用扣费、预留及退款之间的关系。

   **复杂度：经营统计中～高，对账高。**

**四、迁移时最容易出现的风险**

- **把演示业务逻辑带入真实系统。** 这个 HTML 包含本地模拟账号、余额、价格和角色切换。应提取界面设计，复用当前 `lib/api`、会话恢复和权限校验。
- **丢失最近修复的行为。** 密钥配置版本校验、旧密钥不自动扩权、表达式错误展示、冻结计费详情，以及探测“未执行”状态，都要在新页面保留。
- **金额与时间口径变化。** Demo 多处固定迪拜时区；当前周期额度有服务端时区信息，部分统计按 UTC 聚合。不能只改日期标签。金额继续使用精确纳美元数据，避免浮点计算。
- **迁移后功能入口消失。** 当前已有任务插件、上游保护、路由诊断、原生协议探测等功能，Demo 的菜单不一定全部覆盖，需要建立完整的入口映射。
- **复制不成立的产品文案。** Demo 的支付、服务目标、价格和可用性说明是演示口径；正式页面必须根据实际接口能力呈现。接口失败或尚无数据应显示明确状态。
- **多语言与响应式退化。** 当前语言策略还包含韩语，需要保留现有支持，并验证阿拉伯文方向、手机布局、键盘操作和弹窗焦点。

**五、建议实施顺序**

1. 品牌、主题变量和基础控件。
2. 公共导航、首页、页脚。
3. 工作台布局与路由兼容。
4. 密钥卡片及创建、编辑界面。
5. 模型广场、文档和账号中心。
6. 合并用量、明细、导出页面，调整账单布局。
7. 独立调试台，再增加流式聊天。
8. 整理管理后台，最后补充统计、质量和对账接口。

**如果目标是“采用 Demo 的视觉和页面组织，保留当前业务能力”，整体复杂度中等，主要是前端工作；如果要求 Demo 所有指标和交互都由真实数据驱动，则复杂度较高，需要前后端共同调整。**

## 二、网关配置的位置与内容组织分析

本节为本轮新增分析，未实施代码修改。以下路径与任务名称是建议，不代表已经存在的新页面。

### 1. 建议放在“平台管理 → 运维 → 网关配置”

网关配置控制请求进入、渠道选择、重试和故障保护，属于运行策略。放在 Demo 的“运维”分组，与上游运行状态、配置同步、事件管理相邻，比放在客户工作空间或账号中心更容易理解。菜单可采用以下结构：

```text
平台管理
├─ 经营
│  ├─ 运营看板
│  ├─ 账号管理
│  └─ 账务对账
├─ 模型与资源
│  ├─ 标准模型与价格
│  ├─ 服务分组
│  ├─ 渠道与资源投放
│  └─ 任务插件
├─ 运维
│  ├─ 网关配置
│  ├─ 上游运行状态
│  ├─ 配置同步
│  └─ 事件管理
└─ 系统
   ├─ 地区档案及现有平台设置
   └─ 审计日志
```

这只是信息架构示意。现有短信、安全、兑换码、路由亲和等功能也要逐项映射，不能因为 Demo 菜单未展示就移除。普通用户仅看到客户工作空间；管理菜单按当前服务端角色展示，不引入 Demo 的本地角色切换。

建议主地址为 `/console/system/gateway`，以 `?tab=limits`、`?tab=traffic`、`?tab=protection`、`?tab=history` 表示标签页。旧地址 `/console/gateway-settings` 保留跳转，处理已识别的查询参数和锚点；非法标签回到默认页。应使用明确的嵌套路由或完整路径匹配，不能沿用当前工作台仅截取第一段路径的分派方式，否则多个 `/console/system/...` 页面会被视为同一页面。

### 2. 网关配置内部划分

| 标签页 | 现有能力与源码 | 调整建议 |
|---|---|---|
| 请求限流 | `features/gateway-settings.tsx`；IP、用户、密钥、模型四层限流 | 抽出独立表单，继续说明各副本分别计数、保存不清空本分钟计数、不同字段的零值含义 |
| 渠道流量分配 | `features/channel-traffic.tsx`；按分组和模型设置渠道权重、优先级 | 保留配置版本与渠道版本双重校验；从渠道详情提供带分组、模型筛选的快捷入口 |
| 重试与上游保护 | `features/upstream-protection.tsx` 中的策略编辑 | 保留尝试次数、重试预算、状态码规则、熔断、冷却和探测参数；按用途分组，避免一屏堆积字段 |
| 变更记录 | 各配置接口已有 history，审计另有接口 | 先按配置类别展示已有历史；各来源字段和保留条数不同，不能直接伪装成完整统一审计 |

每个配置表单独立保存，继续使用各自版本与错误状态。当前限流、渠道流量和保护策略分属不同接口，不宜增加一个看似原子的“保存全部”按钮；如果未来确实需要整体提交，须另做后端事务和版本设计。

切换标签页、侧栏或旧路由跳转时，需要处理未保存草稿。当前限流表单有 `beforeunload` 保护，但它不足以覆盖 React 内部导航。拆页时应明确采用保留草稿或离开确认，并保证取消导航后草稿与焦点还在；账号切换时则清除旧账号草稿。

### 3. 状态监控和同步如何放置

- “上游运行状态”使用独立运维入口，展示当前保护状态、冷却、探测及事件；网关策略页提供跳转。既有 `UpstreamHealth`、`UpstreamEvents` 可按当前能力复用，人工解除和主动探测仍受现有权限约束。
- “配置同步”是限流、价格、渠道等多个模块共用的能力，应保留一个统一入口。网关页顶部展示与当前配置有关的保存和加载状态，点开进入同步详情，避免维护两套不同实现。
- 不混淆“配置已入库”“处理请求的进程已加载”“所有副本已同步”。当前同步组件明确重载只作用于处理该请求的进程，迁移时必须保留这个口径。
- 渠道启停、密钥、基础地址、协议探测、模型映射及资源投放继续放在渠道页面。网关页面调整全局或跨渠道策略，并通过链接关联具体资源。
- 渠道权重分配与智能选模是不同能力。迁移菜单时保留各自语义、授权边界和入口，不能因为都与“路由”有关而合并为同一种配置。

### 4. 权限边界与复杂度

当前 `GatewaySettings` 仅允许 `ROLE_ROOT` 进入。后端 `controller/gateway_options.go`、`controller/channel_traffic.go`、`controller/upstream.go` 对相关策略读取、修改以及人工探测、解除操作也有超级管理员校验，不能只看路由外层 `AdminAuth` 就认为普通管理员可操作。

上游健康与事件读取、配置同步具有不同于策略编辑的现有权限范围。建议继续按现有接口分别控制入口和动作，不因页面归到同一个“运维”分组而统一放宽或收紧。用户、财务、管理员、超级管理员四种角色都需要验证直达地址和按钮权限。

仅迁移入口、复用原组件：复杂度低～中。进一步拆分标签、统一布局、处理草稿及权限：复杂度中。此次导航迁移通常不需要修改 Go 网关策略和数据库；统一审计、跨接口整体保存等属于独立功能增量，不纳入纯迁移任务。

## 三、任务划分建议

### 1. 拆分原则与交付边界

先完成“界面和导航迁移，保留现有真实业务能力”，再完成“Demo 新指标及交互的真实数据支持”。两个阶段分别验收；第一阶段完成不能表述为 Demo 全功能已经实现。

每个小任务形成独立、可验证的提交，包含对应文档状态更新。建议状态使用：待实施 → 进行中 → 待验证 → 已完成；已完成记录提交号、验证结果与遗留边界。当前表内均为待实施，不表示本轮开始修复。

一个任务尽量只调整一个页面容器、一个组件、一个路由兼容点或一个接口能力。复杂功能按数据契约、服务端实现、前端接入分别拆分；涉及接口时旧消费者保持兼容，消费者未接入前不能把整个功能标为完成。先做容易且无依赖的任务，但不为了按难度排序而跳过必要前置条件。

### 2. 第一阶段：布局与现有能力迁移

| 编号 | 小任务 | 主要验收条件 | 依赖 | 复杂度 | 状态 |
|---|---|---|---|---|---|
| A01 | 建立当前功能、旧 URL、权限及新入口对照表 | 每个现有功能都有归属，标明数据缺口及旧链接参数 | 无 | 低 | 已完成 |
| A02 | 调整品牌标识、署名、页签图标 | 公共页及工作台品牌一致；不替换真实 API 域名 | A01 | 低 | 已完成 |
| A03 | 调整主题变量和基础控件 | 深浅主题、焦点、禁用及错误状态可辨；检查受影响页面 | A02 | 中 | 已完成 |
| A04 | 调整公共导航和页脚 | 登录状态、登录返回地址及移动端导航仍正确 | A03 | 低～中 | 已完成 |
| A05 | 调整首页静态区块和响应式布局 | 真实数据与示意内容区分明确；所有按钮有正确去向 | A04 | 中 | 已完成 |
| A06 | 增加首页模型连线及工作流动效 | 暂停和减少动态效果设置有效，窄屏可用 | A05 | 中 | 已完成 |
| A07 | 提取共用工作台与管理布局 | 会话和查询缓存归属不变，原页面仍可使用 | A01、A03 | 中 | 已完成 |
| A08 | 增加明确的嵌套页面路由及兼容基础 | 刷新、前进后退和登录返回正确；迁移规则按页面逐个接入 | A07 | 中 | 已完成 |
| A09 | 增加“运维 → 网关配置”并兼容旧地址 | 超级管理员可访问，其他角色不越权；先复用原整页 | A08 | 低～中 | 已完成 |
| A10 | 抽出请求限流标签页 | 原范围校验、版本冲突、计数口径和加载状态保留 | A09 | 中 | 已完成 |
| A11 | 抽出渠道流量分配标签页 | 模型/分组定位、双版本校验及本地/商业模式约束保留 | A10 | 中 | 已完成 |
| A12 | 抽出上游保护策略标签页 | 既有规则与错误处理保留，探测“未执行”语义不退化 | A10 | 中 | 已完成 |
| A13 | 连接运行状态、配置同步及分类变更记录 | 复用原能力与权限，不伪造全局同步或完整历史 | A11、A12 | 中 | 已完成 |
| A14 | 完成网关页内部导航草稿保护 | 标签、侧栏、后退及账号切换的草稿行为明确且验证通过 | A10～A13 | 中 | 已完成 |
| A15 | 将密钥列表改为卡片 | 金额、周期预留、状态、解锁及操作范围保持正确 | A03、A07 | 中 | 已完成 |
| A16 | 调整密钥创建和编辑表单 | 动态授权候选、配置版本冲突、旧密钥不自动扩权保留 | A15 | 中 | 已完成 |
| A17 | 调整模型广场卡片与筛选布局 | 保留真实目录、价格来源和表达式错误显示 | A04 | 中 | 已完成 |
| A18 | 调整文档导航并兼容文章路径 | 原文章链接、协议标识、代码复制均可用 | A08 | 低～中 | 已完成 |
| A19 | 调整账号中心与旧地址兼容 | 改密、绑定、设备和注销等现有安全操作不退化 | A08 | 中 | 已完成 |
| A20 | 合并用量、调用明细和导出的页面框架 | 现有筛选、分页、调用详情、导出及旧 URL 参数保留 | A08 | 中 | 已完成 |
| A21 | 调整账单与充值布局 | 权威余额、订单状态、资金来源、精确金额和未知状态保留 | A07 | 中 | 已完成 |
| A22 | 建立独立调试页并兼容接入链接 | 现有非流式真实调用、授权解锁、参数与结果仍正确 | A08、A16 | 中 | 已完成 |
| A23 | 迁移管理后台菜单和既有子页 | 每次只迁移一页或一个旧入口；任务插件等现有能力不丢失 | A08、A01对照表 | 中 | 已完成 |
| A24 | 第一阶段整体验收 | 各角色、旧链接、响应式、主题、语言和关键业务流程通过 | A02～A23 | 中 | 已完成 |

A23 是任务组，正式实施时应按账号管理、标准模型、服务分组、渠道投放、插件、地区与其他设置、事件、审计、财务等实际页面分别建子任务并逐个提交，不能整组做成一次大提交。A05、A17、A21 等若同时涉及多个独立页面，也按区块或页面拆分；语言和窄屏验证随每个视觉任务进行，不拖到 A24 才检查。

### 3. 第二阶段：Demo 新能力的数据与交互支持

| 编号 | 任务组及建议拆分 | 前置条件 | 复杂度 | 状态 |
|---|---|---|---|---|
| B01 | 最后使用时间：定义哪些请求计入 → 批量查询/API → 卡片展示与排序 | A15 | 低～中 | 已完成 |
| B02 | 调试对话历史：明确上下文发送规则 → 按账号/密钥隔离会话 → 清空和切换行为 | A22 | 中 | 已完成 |
| B03 | 流式调试：先单个协议 → 增量解析 → 停止与异常终态 → 其他协议逐项接入 | B02 | 高 | 已完成 |
| B04 | 用量增强：确定时区、维度与单位 → 分批补聚合接口 → 图表 → 对齐明细和导出 | A20 | 中～高 | 已完成 |
| B05 | 服务质量：确定成功率分母与分桶 → 完善请求级采集 → 分组/模型聚合 → 目标判定及详情 | 先确定历史数据处理方案 | 高 | 已完成 |
| B06 | 经营看板：定义活跃、新增、付费口径 → 汇总接口 → 排名接口 → 展示 | A23对应页面；复用B04适用的数据定义 | 中～高 | 已完成 |
| B07 | 余额历史及对账：确定权威账本和截止时间 → 逐日查询 → 差异明细 → 页面与导出 | A21、A23财务页面；明确与B04时间口径的关系 | 高 | 已完成 |
| B08 | 完整业务验收 | B01～B07已拆分完成；无数据项不得以样例数填充 | 高 | 已完成 |

B01～B07 都是任务组，箭头间的步骤可继续拆成独立小任务；每个协议、每个聚合维度均可单独交付。历史记录若没有首词时间、当时分组等证据，应返回未知或标明覆盖范围，不能使用当前配置回填出“真实历史”。

第二阶段不意味着重新实现网关结算。应优先复用已有真实调用、冻结账单和幂等恢复机制；只有确认数据采集或接口缺失时才扩展服务端。新增采集字段还要检查异常退出与恢复日志合并路径，避免在最近修复的结算过程中丢失这些字段。

### 4. 推荐起步顺序与验证要求

建议先做 A01、A02，再按依赖推进 A03、A04、A07、A08、A09。网关配置可以在平台框架就绪后尽早迁入，不必等待复杂的经营报表与服务质量改造。A09 先复用整页，A10～A14 再逐项拆分，使每一步都可验证。

纯布局和文案调整以类型检查、构建和实际浏览器验收为主；权限、金额、状态迁移、接口变更补充有行为意义的测试。网关迁移应覆盖未授权直达、版本冲突、保存失败、保存成功但未加载、草稿离开和探测跳过等场景。改动 Go 代码时执行项目要求的 `go build ./...`、`go vet ./...`、`go test ./...`，并与已知失败基线对比，不能把既有失败描述为全部通过。

本轮只新增本 Markdown 文档，未修改应用代码、执行配置变更或创建本地提交。

## 四、上一轮回复原文追加：网关配置位置与任务划分

已将上一条分析**原样保存**到新文档，并单独追加本轮的网关配置及任务划分分析：

[MyAPIs Demo 前端调整分析](/D:/Workspace/StarHub/tmp/myapis-demo-frontend-adjustment-analysis-2026-11-30.md)

**网关配置建议放在「平台管理 → 运维 → 网关配置」**，主地址建议为 `/console/system/gateway`，保留旧地址兼容跳转。

页面分为四个标签：

| 标签 | 内容 |
|---|---|
| 请求限流 | IP、用户、密钥、模型四层限制 |
| 渠道流量分配 | 按分组、模型设置渠道权重和优先级 |
| 重试与上游保护 | 重试预算、熔断、冷却和探测策略 |
| 变更记录 | 按配置类别展示已有历史 |

“上游运行状态”和“配置同步”放在运维下作为独立入口，网关页面提供快捷链接。各表单独立保存，保留现有超级管理员权限、版本冲突校验及草稿保护；保存成功与进程加载成功要分别呈现。

**任务建议分两个阶段：**

- **第一阶段：界面与导航迁移。** 文档已列出 A01～A24，覆盖品牌、布局、路由、网关配置和各业务页面，整体复杂度中等。
- **第二阶段：补齐真实数据与交互。** 文档列出 B01～B08，覆盖最后使用时间、聊天与流式调试、统计、服务质量和对账，复杂度中到高。每组继续按接口、页面或协议拆成小任务。

建议先建立功能与旧链接对照表，再做品牌、共用布局和路由。网关配置先整体迁入，随后逐个拆分标签页，便于每一步独立验证和提交。

本轮只新增分析文档，未修改应用代码或提交代码。


## 五、实施记录

本轮实施起点：49bb083。上文原文是历史分析记录；本节及任务表状态记录实际实施进度。用户已授权逐项实现、验证并提交到本地。文档原位于忽略目录，本轮强制加入版本管理，随每个任务一起提交。旧交接中的演示定位与现有代码不符，以当前真实接口为准；本轮视觉按用户指定 Demo 调整。

### A01：功能、权限与入口映射（已完成）

| 现有地址或入口 | 新主入口 | 权限及迁移要求 |
|---|---|---|
| /、/preview/home | / | 公共；保留登录弹窗返回位置 |
| /login、/register、/forgot-password | 原地址 | 公共；服务器会话、注册政策与返回 URL 保留 |
| /models、/models/:id | 原地址 | 公共；保留搜索、筛选、模型 ID 与真实价格 |
| /status | 原地址 | 公共；真实状态与历史 |
| /docs?article=… | /docs/:slug | 公共；article 对应表、其他查询参数及锚点保留 |
| /legal/:doc、/design-system | 原地址 | 公共；地区法律版本与设计参考 |
| /console、/preview/console | /console | 已登录；预览旧地址兼容 |
| /console/keys | 原地址 | 当前账号；创建、编辑、解锁、重置与删除 |
| /console/connect | 原地址 | 当前账号；保留快速接入；test=1 的旧调试入口兼容 |
| /console/playground | 原地址，独立页面 | 当前账号；保留 key/model/protocol 查询参数与临时授权 |
| /console/usage | 原地址 | 当前账号统计 |
| /console/requests | /console/usage/logs | 保留 query/status/range/from/until/page/trace 等已有查询状态 |
| /console/exports | /console/usage/exports | 保留任务状态、文件下载和账号隔离 |
| /console/service-quality、/service-quality | /console/quality | 当前账号；管理员现有查询范围不扩大 |
| /console/billing、/console/billing/recharge | 原地址 | 当前账号；账本、订单、资金来源及返回 state 保留 |
| /console/settings | /console/account | 当前账号；安全、短信绑定、注销和设备 |
| /console/smart-routing、/smart-routing | /console/smart-routing | 原授权边界；亲和规则与诊断保留 |
| /console/models | /models | 原链接实际指向公共目录，保持兼容 |
| /console/model-pricing | /console/system/models | 管理员；标准模型、价格与标识迁移 |
| /console/service-groups | /console/system/groups | 管理员；可见范围、分组目标及价格倍率 |
| /console/channels | /console/system/channels | 管理员；当前工作台渠道管理能力完整保留 |
| /console/gateway-settings | /console/system/gateway | 超级管理员；限流、流量、保护策略 |
| /admin?tab=customers | /console/system/accounts | 管理员；用户查询及变更，不泄露客户密钥 |
| /admin?tab=analytics | /console/system | 管理员；运营指标 |
| /admin?tab=models | /console/system/catalog | 管理员；原后台模型目录管理 |
| /admin?tab=pricing | /console/system/pricing | 管理员；原后台资源定价能力 |
| /admin?tab=channels | /console/system/platform-channels | 管理员；原后台渠道入口，与工作台渠道页分开保留 |
| /admin?tab=groups | /console/system/admin-groups | 管理员；复用现有后台分组页 |
| /admin?tab=publication | /console/system/publication | 管理员；资源映射、投放及审核 |
| /admin?tab=configuration | /console/system/configuration | 管理员；地区、同步、短信等现有设置；动作权限不变 |
| /admin?tab=incidents | /console/system/incidents | 管理员；事件管理 |
| /admin?tab=audit | /console/system/audit | 管理员；审计查询 |
| /admin?tab=redemption | /console/system/redemption | 管理员；兑换码 |
| /admin?tab=plugins | /console/system/plugins | 管理员；任务插件和插件渠道 |
| /admin?tab=finance | /console/system/finance | 管理员；后台财务组件 |
| /finance | /finance | 财务、管理员、超级管理员；保留独立财务访问 |
| 渠道中的上游健康、保护事件 | /console/system/upstream | 管理员可读；探测、人工解除仍限超级管理员 |
| 各模块配置同步详情 | /console/system/sync | 管理员；当前进程加载与集群心跳分别呈现 |

所有兼容跳转保留现有搜索参数、锚点及 location.state；专用参数在转换后移除，防止新旧状态互相覆盖。未知管理页返回明确的未找到状态或默认安全页，不落到任意管理操作。

数据缺口按 B01～B07 单独实施：最后使用、对话历史、流式解析、多维用量、质量采集、经营排名和对账。缺少数据时保留未知状态，不引入 Demo 的账号、资金或样例指标。

验证：核对 main.tsx、console-preview.tsx 的导航及分支、admin/index.tsx 的 14 个有效 tab、system-access.ts 与网关后端权限；未改运行代码。提交主题：Document frontend migration routes and authorization boundaries。

### A02：品牌组件（已完成）

统一 M 标识、MyAPIs 署名和 favicon，保留真实服务地址。类型检查通过；四语 × 桌面浅色/窄屏深色浏览器 8 组通过，并检查中文截图。新增 migration-browser.mjs 作为本轮视觉验收入口，接口使用隔离夹具。A01 提交：60d4c99；本项提交主题：Align shared branding with the MyAPIs reference。

### A03：主题与基础控件（已完成）

统一紫蓝主色、浅深背景与基础圆角；清除公共页、工作台重复主色定义，避免覆盖统一主题。首页和设计系统四语各两种尺寸/主题共 16 页检查通过，查看阿语窄屏深色截图；基础按钮继续使用语义主题和原焦点/禁用行为。A02 提交：74fe04b。本项提交主题：Unify reference colors across public and console themes。

### A04：公共导航与页脚（已完成）

公共导航收敛为模型、文档、状态，品牌返回首页；保留服务器登录状态与控制台入口。新增共用三列页脚，所有公共路由复用；仅链接实际支持的法律文件，未复制不存在的退款/Cookie 页面。类型检查、四语首页与组件页 16 页浏览器检查通过。A03 提交：dfd7fe7。本项提交主题：Share reference navigation and footer across public pages。

### A05：首页内容（已完成）

重组品牌标题、三步工作流、代码区、真实模型推荐及行动入口。移除旧样例余额/统计与静态演示报价，模型来自 plaza 接口并使用既有价格显示组件；失败、加载和空状态明确。示例地址来自当前站点，密钥保持环境变量。类型检查及四语桌面/窄屏浏览器通过，包含步骤切换、代码换行、页脚和截图检查。A04 提交：ecd4b47。本项提交主题：Rebuild the reference homepage around real catalog data。

### A06：首页动效（已完成）

为桌面模型连线增加紫蓝线束，窄屏保持清晰简图；工作流切换使用短淡入并遵循减少动态效果设置。保留原有暂停、焦点/悬停及页面可见性控制。类型检查与四语浏览器通过，额外验证可运行动效下暂停及模型切换，查看暂停截图。A05 提交：6f7010c。本项提交主题：Add accessible model ribbons and workflow transitions。

### A07：共用工作台布局（已完成）

提取共享品牌、侧栏、移动导航、搜索、偏好及账号入口，客户页面显示真实钱包余额，未知时显示占位。客户与后台保留原会话归属、权限和查询逻辑。移动导航支持焦点约束、Escape 退出和焦点恢复。类型检查及四种角色 × 桌面/阿语窄屏共 8 组浏览器检查通过，并查看截图。A06 提交：8376b1e。本项提交主题：Share the workspace shell across customer and admin pages。

### A08：明确路由与兼容基础（已完成）

工作台改为完整路径映射，区分用量、明细和导出；未知子路径明确显示不存在。新增统一兼容跳转，保留查询、锚点和 location.state，预览及顶级旧入口已接入。类型检查及路由单元测试通过，浏览器覆盖预览跳转与嵌套路径。后续条目按页启用新入口。本项提交主题：Resolve workspace pages by full paths and preserve legacy navigation。

### A09：运维网关入口（已完成）

网关以 /console/system/gateway 为主入口，原地址携带参数、锚点原样跳转。平台管理菜单显示运维网关入口；沿用原整页及 Root 权限，普通管理员不显示编辑入口。类型检查及四角色新旧地址访问验证通过。本项提交主题：Move gateway settings into the operations workspace。

### A10：请求限流独立页签（已完成）

提取 GatewayLimits，建立 URL 驱动的页签框架。限流保留四层校验、独立版本、409 冲突草稿及加载状态；其他策略复用原组件独立展示。暂保留挂载以避免切换丢草稿，后续增加离开保护。类型检查和三语桌面/窄屏浏览器通过，验证切换、保护策略保存及刷新。本项提交主题：Extract request limits into a gateway section。

### A11：渠道流量页签（已完成）

渠道流量首次访问才读取，访问后保留独立草稿，限流加载失败不阻断渠道表单。复用模型/分组、优先级、权重、商业模式说明和双版本校验。三语浏览器验证真实请求载荷的版本与权重，保存后其他配置不变；类型检查通过。本项提交主题：Retain independent channel traffic drafts across gateway sections。

### A12：重试与保护策略页签（已完成）

保护策略及限流按首次访问加载，之后保持草稿。保留重试预算、状态码、熔断、冷却及探测参数，独立版本保存。增加响应读取校验，损坏 JSON/无效配置进入读取错误，历史原值不再在渲染时解析而导致整页崩溃。三语浏览器验证保存、刷新、损坏响应错误状态；类型检查通过。本项提交主题：Isolate upstream policy loading and validate configuration snapshots。

### A13：运维状态与分类历史（已完成）

新增上游状态和配置同步独立地址，管理员可查看，探测/解除沿用 Root 限制。网关新增分类历史页签，按限流、渠道流量、保护分别读取接口保留记录，明确不是完整审计；提供运维快捷链接。类型检查、三语历史切换及四角色访问检查通过。测试选择器随独立页面多个同步模块调整。本项提交主题：Add operations pages and categorized gateway history。

### A14：站内离开草稿保护（已完成）

采用 React Router 数据路由以支持导航阻止。网关三类表单登记独立脏状态：切换页签保留已访问表单，离开网关时统一确认，取消继续编辑、确认再执行原导航；原 beforeunload 继续保护刷新。三语浏览器覆盖菜单跳转取消/确认、后退取消/确认、跨页签草稿保留和刷新事件，31 项路由/认证测试及四角色工作台检查通过。类型检查通过。本项提交主题：Protect gateway drafts during client-side navigation。

### A18：文档文章路径（已完成）

新增 /docs/:slug，以 URL 作为文章选择来源，消除双向状态同步；原 article 查询兼容跳转并保留其他参数、锚点和返回 state，claudeCode 映射 claude-code。搜索、原代码复制和文章内容保留。四语浏览器验证旧链接、刷新、后退、未知字段和窄屏布局；类型检查通过。本项提交主题：Route documentation articles by slug with legacy link compatibility。

### A19：账号中心分区与兼容（已完成）

账号中心采用个人资料、账号安全、登录设备三个 URL 页签；现有资料、安全表单、设备操作、历史和注销入口完整保留，切换不卸载表单。旧 settings 地址及个人入口转向 account，参数与返回状态保留。类型检查、四语旧地址/页签切换及窄屏检查通过，查看真实读取失败状态截图；安全操作逻辑不变。本项提交主题：Organize account settings into profile security and device sections。

### A20：用量与记录统一框架（已完成）

用量分析、调用明细、数据导出共用页面页签，收敛侧栏入口；请求和导出旧地址兼容跳转并保留查询、锚点和返回状态。页签继续携带现有查询条件，各业务组件和下载逻辑沿用；服务质量地址兼容 quality。类型检查和四语浏览器验证旧参数及页签导航通过。本项提交主题：Unify usage logs and exports under one workspace navigation。

### A15：密钥卡片（已完成）

密钥列表改为自适应卡片，新增名称/标识/分组搜索、状态筛选和用量/调试入口。沿用精确周期额度、状态、验证查看/复制、更多操作和原授权逻辑；最后使用暂显示未记录，待 B01 提供真实字段。类型检查及四语桌面/窄屏共 8 组浏览器通过，覆盖预留计入总额度、筛选、停用限制及密码验证弹窗，已查看截图。本项提交主题：Present API keys as searchable cards with preserved security actions。

### A16：创建与编辑密钥表单（已完成）

共用原生表单按基本设置、模型授权、消费周期、来源限制分组，桌面双列、窄屏单列；保持服务端选项修订、模型显式授权、历史策略保留、精确金额及操作收据机制。类型检查和四语 8 组卡片/创建/编辑浏览器通过，验证周期地区控件及编辑原总额度，已查看表单截图。本项提交主题：Group native key forms for clearer authorization and spending controls。

### A22：独立调试台（已完成）

恢复 playground 独立页面及固定导航，接入中心测试动作转到独立页；旧 connect?test=1 保留密钥/模型/协议/锚点及返回 state。复用现有真实非流式调用、会话解锁、代码导出及结果。隔离数据库和本地上游集成验收通过，覆盖错误密码不计费、真实成功计费、网络结果未知、刷新、账号切换及迟到响应隔离，三语双主题 320px 无障碍通过；四语旧地址检查和类型检查通过。本项提交主题：Restore a standalone playground and migrate connection test links。

### A17：模型广场筛选与卡片（已完成）

广场增加服务端用途、可用状态和排序筛选，使用真实分页而非只读取固定上限；查询与详情返回条件保留。卡片突出当前分组可用性，报价继续复用现有后端价格组件和表达式错误逻辑，修正上下文演示文案。类型检查及四语桌面/窄屏 8 组通过，验证筛选请求参数、筛选重置页码和分页，已查看截图。本项提交主题：Add server-backed catalog filters pagination and availability cards。

### A21-01：账单布局（已完成）

余额、资金汇总及兑换入口采用独立卡片，强调真实 API 余额；继续明确区分支付模拟订单、实际账本及预扣金额。四语桌面/窄屏 8 组通过，验证权威钱包金额和接口失效后的未知占位，已查看截图。本项提交主题：Restyle billing summaries around the authoritative wallet。

### A21：账单与充值布局完成（已完成）

A21-01 已独立提交账单布局；本步调整充值金额卡、步骤导航及确认摘要，保留模拟支付标识、真实钱包金额、订单确认和返回逻辑。四语桌面/窄屏 8 组检查覆盖选择金额、返回账单及未知余额，已查看截图。未改变支付或结算状态机。本项提交主题：Align recharge amount selection and summary with the workspace theme。

### A23-01：经营看板与管理导航基础（已完成）

后台共用分组侧栏，按经营、模型资源、运维系统组织，保留所有未迁移页面入口。经营看板迁入 /console/system，旧 tab=analytics 自动兼容；后台选择由 URL 驱动，消除原双向 effect 同步。四角色桌面/窄屏通过，验证权限、旧参数、刷新及唯一选中项；类型检查和路由测试通过。A23 仍按页继续。本项提交主题：Migrate analytics into grouped administration navigation。

### A23-02：账号管理（已完成）

账号管理迁入 /console/system/accounts，默认 /admin 与旧 customers 参数兼容，查询参数和锚点保留；原用户查询、角色与资金操作组件未改。桌面与阿语窄屏访问、刷新及导航选中检查通过并查看截图。本项提交主题：Migrate account administration to its workspace route。

### A23-03：模型目录管理（已完成）

后台模型元数据页迁入 /console/system/catalog；与工作台标准模型定价页保持独立。保留目录编辑组件及已访问目录挂载策略。桌面与阿语窄屏旧地址、刷新、选中状态检查通过并查看截图。本项提交主题：Migrate model metadata administration to the workspace。

### A23-04：资源定价（已完成）

后台资源定价迁入 /console/system/pricing，旧 pricing 和 resources 默认入口兼容；计价配置、表达式校验和精确金额组件保留。桌面与阿语窄屏访问及刷新检查通过并查看截图。本项提交主题：Migrate resource pricing administration to its workspace route。

### A23-05：平台渠道管理（已完成）

后台渠道页迁入 /console/system/platform-channels，与工作台渠道管理区分保留。旧 channels 及 resources#channels 的参数映射由同一函数处理，原渠道创建动作消费逻辑保留。桌面与阿语窄屏访问及刷新检查通过并查看截图。本项提交主题：Migrate platform channel administration without merging channel surfaces。

### A23-06：后台服务分组（已完成）

后台分组页迁入 /console/system/admin-groups，保留现有可见性、倍率和目录配置能力及旧地址。桌面与阿语窄屏旧入口、刷新及选中状态通过并查看截图。本项提交主题：Migrate administration service groups to a dedicated route。

### A23-07：资源投放（已完成）

资源发布、映射与投放页迁入 /console/system/publication，沿用原服务端库存、投放和审核能力。桌面与阿语窄屏旧地址、刷新和导航选中检查通过并查看截图。本项提交主题：Migrate resource publication into the management workspace。

### A23-08：任务插件（已完成）

任务插件迁入 /console/system/plugins，保留任务插件开关、插件渠道和协议配置入口。桌面与阿语窄屏访问、刷新及唯一选中项通过并查看截图。本项提交主题：Migrate task plugins while preserving existing management capabilities。

### A23-09：地区与平台设置（已完成）

平台设置迁入 /console/system/configuration，保留地区、短信及同步等既有配置组件；resources#regions 旧入口继续映射。桌面与阿语窄屏访问、刷新及选中状态通过并查看截图。本项提交主题：Migrate platform configuration and region settings to the workspace。

### A23-10：事件管理（已完成）

事件管理迁入 /console/system/incidents，保留事件列表、创建及公告关联能力。桌面与阿语窄屏旧入口、刷新和选中状态检查通过并查看截图。本项提交主题：Migrate incident management to the operations workspace。

### A23-11：审计日志（已完成）

审计页迁入 /console/system/audit，保留原审计查询与权限。桌面与阿语窄屏旧入口、刷新和选中状态检查通过并查看截图。本项提交主题：Migrate audit logs into system administration。

### A23-12：兑换码管理（已完成）

兑换码迁入 /console/system/redemption，保留原创建、禁用、删除等服务端操作。桌面与阿语窄屏旧入口、刷新和选中状态检查通过并查看截图。本项提交主题：Migrate redemption management into the system workspace。

### A23-13：后台财务（已完成）

后台财务迁入 /console/system/finance；保留独立 /finance 及财务角色访问边界，后台财务仍需管理员。桌面与阿语窄屏旧入口、刷新和选中状态通过并查看截图。本项提交主题：Migrate admin finance while retaining the finance role portal。

### A23-14：工作台标准模型与价格（已完成）

标准模型定价页迁入 /console/system/models，旧 model-pricing 保留参数兼容；原模型标识迁移与价格组件不变。类型检查及桌面/阿语窄屏旧入口、刷新、选中状态通过并查看截图。本项提交主题：Move workspace standard model pricing into administration。

### A23-15：工作台服务分组（已完成）

工作台服务分组迁入 /console/system/groups，旧 service-groups 兼容，保留分组权限、倍率、服务目标和目录设置组件。桌面与阿语窄屏访问、刷新和选中状态通过并查看截图。本项提交主题：Move workspace service groups into management routes。

### A23-16：工作台渠道管理（已完成）

工作台渠道页迁入 /console/system/channels，旧 channels 兼容并保留参数；沿用供应商资源、发布绑定、故障恢复和目录操作。桌面及阿语窄屏访问、刷新和选中状态通过，已查看截图。本项提交主题：Move workspace channels into management routes。

### A23：管理页面迁移完成（已完成）

A23-01 至 A23-16 已逐页验证并独立提交，覆盖后台及工作台全部管理入口；第一阶段整体验收继续在 A24 记录。

### A24-01：模型广场旧地址兼容（已完成）

补齐 /console/models（含末尾斜杠）到 /models 的兼容跳转，保留查询和锚点。四语浏览器路由回归通过。本项提交主题：Preserve legacy console model catalog links。

### A24-02：渠道流量快捷入口（已完成）

资源详情按实际投放模型和分组提供 Root 配置入口；流量页接收筛选参数，不将失效的明确选择静默替换为其他模型或分组，非法选择不可保存。类型检查及三语桌面/窄屏网关浏览器回归通过，验证带参数选择、版本保护、保存、刷新、草稿与离开确认。本项提交主题：Link resource placements to scoped gateway traffic settings。

### A24-03：上游保护字段分组（已完成）

按兜底重试、熔断冷却、恢复探测和状态码拆分表单区块，保存策略与校验规则保持一致。类型检查及三语桌面/窄屏网关完整回归通过，并查看布局截图。本项提交主题：Group upstream protection controls by operational purpose。

### A24：第一阶段整体验收（已完成）

已完成 A24-01～03 遗漏修复；构建和类型检查通过，四角色双尺寸工作台回归、公共页四语双尺寸、三语网关草稿/保存/历史、四语文档与旧路由回归通过。完整单元首轮 87 文件通过，另 2 文件因旧缓存和内嵌调试台假设失败；更新为实际分页及独立调试台后定向 42 项通过（合计覆盖 1023 项通过、4 项跳过）。前序各页面资金、密钥、真实调试调用验收已分别记录。构建仍有大包提示。第二阶段继续处理真实数据缺口及统计未知状态。本项提交主题：Update regression fixtures for migrated catalog and playground。

### B01-01：最后使用时间接口（已完成）

定义为带请求标识且归属同一账号/密钥的已记录请求，成功、失败和取消均计入；优先准入时间，历史缺失时用完成时间，无标识记录不推断。每批最多 200 个密钥聚合查询，返回可空 last_used_at；查询失败显式报错，展示字段不参与管理修订。定向测试覆盖跨账号污染、历史未知、探测排除、取消及修订稳定；go build 和 go vet 通过，全量 go test 正在运行，结果后续记录。本项提交主题：Expose batch-derived last request times for owned keys。

### B01：密钥最后使用展示与排序（已完成）

B01-01 已提交批量日志接口；本步接入可空时间，非法时间保持未知，增加最近使用优先排序且未知置后。类型检查、适配器 12 项测试和四语双尺寸密钥浏览器通过，覆盖真实时间显示、排序、未知、搜索及原安全表单动作；已查看阿语窄屏截图。本项提交主题：Display and sort keys by recorded last use。

### B02：调试对话历史（已完成）

历史按账号、密钥、模型和协议隔离存于当前浏览器会话，仅保存完整成功的文本问答；保留最近 10 轮并限制总字符，超限移除整轮，不拼接半条历史。默认不发送，显式勾选才将展示历史与当前系统提示一起计费发送；切换范围重置开关，清空同时重置路由会话标识。类型检查和边界单元通过，四语浏览器验证实际请求体、刷新、密钥切换、清空和账号隔离，并查看截图。本项提交主题：Add isolated opt-in conversation context to the playground。

### B03-01：OpenAI 流式解析基础（已完成）

新增增量 SSE 解析，支持拆分 UTF-8、CRLF、多行 data 和末尾终止帧；以明确终止事件判断完成，早断、错误事件及非法 JSON 报错，缺失用量保持未知，截断响应不进入完整上下文。设置事件与展示大小上限。4 项针对性单元及类型检查通过。本项提交主题：Parse incremental OpenAI streams with explicit terminal evidence。

### B03-02：OpenAI 流式接入及停止（已完成）

调试台增加 OpenAI 流式开关与停止接收，实时显示片段；早断、上游错误和用户停止保留已接收文本，不添加成功历史，不自动重试或假定退款，用量缺失显示未知。导出同步包含 stream 与 curl -N。类型检查、协议与解析 17 项测试通过（2 项既有跳过），四语真实 HTTP 分段浏览器验证成功、早断、错误和停止，已查看截图。本项提交主题：Enable cancellable OpenAI streaming in the playground。另：B01 后端全量回归结束，31 个顶层失败与既有基线一致，无新增失败，比较记录见 tmp/migration-go-test-comparison.json。

### B03-03：Anthropic 流式调试（已完成）

接入 message_start、文本 delta、累计用量和 message_stop；缺终止事件不算成功，max_tokens/tool_use 等非完整文本终态不加入上下文。复用停止与会话保护。类型检查、5 项解析测试及四语 HTTP 分段成功/早断/错误/停止回归通过，已查看截图。本项提交主题：Support Anthropic streaming with verified message completion。

### B03-04：Responses 流式调试（已完成）

接入 output_text.delta 与 completed/incomplete/failed/cancelled 终态；只有事件类型和 response.status 同时为完成才作为完整成功，保留实际用量并处理矛盾终态。类型检查、6 项解析测试及四语 HTTP 分段成功/早断/错误/停止回归通过。本项提交主题：Support Responses streams with matching terminal status。

### B03-05：Gemini 原生流式调试（已完成）

调试及导出使用 streamGenerateContent?alt=sse，解析原生文本、终止原因与后续用量帧，过滤 thought 文本；等待 EOF 且具有明确 STOP 才形成完整上下文，截断/拦截保持不完整。同步收紧非流式 Gemini 历史完整性判断。类型检查、20 项协议/解析单元通过（2 项既有跳过），四语 HTTP 分段成功/早断/错误/停止通过。本项提交主题：Support native Gemini streams and late usage frames。

### B03：四协议流式完成验收（已完成）

B03-01～05 已分别提交解析及各协议接入；新增隔离数据库与本地上游端到端检查，四协议均通过真实会话解锁、转发、完整历史及权威扣费日志。Responses 按实际请求路径识别（现有原始协议字段为 OpenAI），等待异步落账后验证。原密码错误、真实异常、刷新、账号切换、迟到响应、三语双主题 320px 无障碍检查也通过。本项提交主题：Verify all playground streaming protocols through the real gateway。

### B04-01：冻结请求统计维度（已完成）

新增请求时分组、调用类型与流式模式，分组在实际上游尝试发出时捕获，旧记录维持未知，不用当前配置回填。观察记录与结算记录合并时保留这些事实；正反顺序及并发合并测试通过，go build 和 go vet 通过。本项提交主题：Capture request-time dimensions for usage reporting。

### B04-02：多维用量汇总接口与统一筛选（已完成）

新增当前账号专用 usage-report，按 UTC 完成时间闭开区间（最长 31 天）统计小时、日、模型、密钥、历史分组、厂商、调用类型及流式模式。服务端遍历完整匹配记录，以任意精度整数累计金额和词元，未知维度保留空值；汇总 CSV 与 JSON 复用查询。请求明细复用相同筛选器，管理员可显式 scope=mine 对齐个人报表。测试覆盖账号隔离、边界、纳美元、取消请求、CSV 公式防护和非法输入，build/vet 通过。本项提交主题：Add exact multidimensional usage reports and shared log filters。

### B04-03：多维报表与明细对齐（已完成）

前端接入 8 个统计维度、自定义 UTC 日期及请求/输入词元/输出词元/USD 图表单位；完整整数显示词元、9 位金额，接口异常或非法数据显式失败。汇总 CSV 与明细携带相同时间、维度筛选及个人账号范围，明细显示确切 UTC 窗口；保留旧明细日期规则，仅报表入口使用显式窗口。类型检查和用量 15 项单元通过，四语双尺寸验证精确大整数、筛选、图表、导出参数与实际明细请求，已查看桌面/阿语截图。本项提交主题：Connect multidimensional usage reports to matching request filters。

### B04：用量筛选导出闭环（已完成）

B04-01～03 已分别完成采集、聚合及页面；本步让报表和明细直接导出相同筛选的完整请求记录，超过 100000 条明确拒绝，不截断伪装完整。CSV 保留精确金额及历史分组、厂商、调用类型和模式，沿用公式防护及标题翻译；汇总复用既有文本防护。前端显示精确 UTC 起止，避免日期控件掩盖小时边界。导出/筛选定向 Go 测试、build/vet、类型检查和四语双尺寸浏览器通过。本项提交主题：Export request details with the report filters and historical dimensions。

### B05-01：请求级首词采集（已完成）

从已有真实内容观测保存绝对首内容时间，再换算为从请求进入到首内容的耗时，覆盖准入及重试时间；仅流式且观测有效才填值，响应头、非流式、旧记录及不可观测状态保持空值。观察/结算任意顺序合并保留该字段。首内容与未知边界测试、并发合并测试、build/vet 通过。本项提交主题：Persist request-level first content timing without header fallbacks。

### B06-01：经营统计口径与接口（已完成）

按明确 UTC 窗口统计有请求记录的活跃账号、新注册账号、发生实际扣费的消费账号及精确金额排名；批量读取名称，金额采用任意精度累加。模拟支付无法证明付费人数，接口保持未知。权限、边界及纳美元精度测试和 build/vet 通过。本项提交主题：Add explicit business activity and consumption reporting。

### B06：经营看板真实数据展示（已完成）

B06-01 接口已独立提交；本步新增 UTC 窗口、活跃/新增/消费账号与精确消费排名，真实付费人数保持未知并解释模拟支付边界。原启用账号卡片更正名称，账号和渠道读取失败不再显示零。类型检查及四语双尺寸浏览器通过，覆盖刷新失败隐藏旧值，并查看阿语窄屏截图。本项提交主题：Display account activity with explicit business definitions。

### B05-02：质量统计口径与聚合（已完成）

按冻结分组和实际模型聚合；成功率分母只含有观测证据且实际尝试上游的请求，取消计入未成功，历史和准入未发送单列。成功流式首词按输入词元 0–1024、1025–8192、8193–32768、32769+、未知分桶，P95 用最近秩法。多次实际尝试后成功单列；当前发布的成功率及总耗时目标分别判定，至少 20 个有效样本，绝不将总耗时目标套到首词指标。范围最多 31 天及 100000 条，超限显式要求缩小范围。精确分组/实际模型明细筛选独立于旧请求模型筛选。口径、边界、账号隔离和目标测试通过。本项提交主题：Aggregate observed quality by historical group and actual model。

### B05-03：Gemini 原生首内容观测（已完成）

四协议真实转发验收发现 Gemini 原生分段尚未触发首内容观测，现按原始事件字节读取并在转发前识别真实文本或工具内容；心跳、用量和无内容终态不伪造首词。原始响应字节、终态及扣费测试通过；四协议浏览器均验证实际首内容时间、历史分组、流式模式及权威扣费。本项提交主题：Observe native Gemini stream content before forwarding。

### B05：质量分组分桶与目标详情（已完成）

B05-01～03 已完成采集、聚合及原生协议实测；本步接入个人质量页面，展示冻结分组×实际模型、成功率分母、重试成功、历史未知、未发送覆盖，以及首词输入长度分桶。可展开查看有效样本和当前发布目标版本；旧总耗时目标仅用于总耗时，未发布首词目标明确显示。明细携带完全相同窗口和精确历史分组/实际模型（包括空值），旧质量趋势和管理查看能力保留。类型检查、四语双尺寸交互与筛选请求验证通过，并查看阿语截图。本项提交主题：Display observed quality breakdown and matching request details。

### B07-01：只读余额历史及对账接口（已完成）

复用纳美元账本，按 UTC 入账截止还原每日可用、预留和累计消费及变动，初始化之前保持未知；当天截止读取时刻，不预测未来余额。只读校验当前账本与钱包投影，时钟倒退隐藏无法确定的历史余额。业务日对账沿用原始时区及修订、核算序号和差异，查询不建钱包、不重算、不产生账务。财务/管理员只读权限复用既有策略，JSON 明细最多 1000 条并标记截断，CSV 导出全部匹配条目（超过 100000 明确拒绝）。测试覆盖截止边界、纳美元、未知历史、投影差异、时序异常、只读、权限及 CSV 防护；build/vet 通过。本项提交主题：Expose read-only historical balances and saved reconciliation evidence。

### B07：逐日余额及对账页面（已完成）

接入按账号的 UTC 逐日余额、三项余额变化、当前校验状态、原始业务日对账修订与差异详情。首次账本之前保持未知，当天显示实际读取截止；迟到结算与已保存修订边界明确，未生成对账记录不显示为匹配。可展开账本明细并导出同一账号和窗口，页面截断有说明。类型检查和四语双尺寸浏览器通过，覆盖精确纳美元、差异详情、导出参数、失败隐藏旧数据及手机滚动；已查看阿语截图。本项提交主题：Show daily canonical balances and reconciliation revisions。

### B08-01：调试历史回归断言（已完成）

更新草稿隔离测试，只约束草稿存储键，不把合法会话历史读取视为错误；账号隔离与旧版本草稿不回读断言继续保留。补齐 Gemini 未指定拦截原因的合法完整响应判断。全量前端单元 91 文件、1034 项通过，4 项既有跳过。本项提交主题：Align playground draft tests with scoped conversation storage。

### B08-02：历史金额证据校验（已完成）

最终检查补充校验账本所有金额字段的规范纳美元格式，损坏的余额快照直接报错，不进入 CSV。旧版对账未保存纳美元证据时隐藏默认零值，校验失败不显示已匹配。金额导出损坏测试、历史查询测试、类型检查及四语双尺寸财务浏览器通过。本项提交主题：Reject malformed historical amounts and preserve unknown reconciliation evidence。

### B08-03：管理列表读取失败状态（已完成）

用户、审计及兑换码读取失败时隐藏缓存记录，用户数量未知不显示零，审计与兑换码增加失败和重试状态。类型检查、三页桌面/阿语窄屏回归，以及从成功缓存切换到服务失败的浏览器检查通过。本项提交主题：Hide stale administration records after failed reads。

### B08-04：报表明细筛选可见性（已完成）

将显式时间窗口、精确实际模型及空历史分组纳入筛选状态，保证可清空，不把筛选无结果当作账号从未调用；空历史分组在范围说明中显示未知。新增真实数据库检查，证明实际模型筛选不混入仅请求名称相同的记录，明细和 CSV 范围一致。类型检查、Go 筛选测试和四语双尺寸用量/质量浏览器通过。本项提交主题：Keep report detail filters visible and exactly scoped。

### B08-05：余额读取截止与时序（已完成）

把读取截止固定在数据库读快照建立后，窗口明细不包含读取时刻之后的记录；遇到未来入账时间或倒退时序标记不可验证，隐藏无法确定的余额。新增未来时间边界检查，历史/权限/导出测试及最终 build/vet 通过。本项提交主题：Freeze historical finance cutoffs at the read snapshot。

### B08-06：新增统计与流式模块格式整理（已完成）

按仓库 Prettier 配置整理本轮新增的经营、质量、财务、用量及流式会话模块，使后续维护和审查可读。完整前端单元再次 91 文件、1034 项通过（4 项既有跳过），生产构建通过，保留既有大包提示。本项提交主题：Format reporting and streaming modules for maintenance。

### B08：完整业务验收（已完成）

A01～A24、B01～B07 全部实施完成。最后一轮前端完整单元 91 文件、1034 项通过，4 项既有跳过；类型检查与生产构建通过（仍有大包提示）。Go build/vet 通过；全量 go test ./... 有 31 个顶层失败，与实施前基线一致，无新增失败，比较记录为 tmp/migration-final-go-test-comparison.json。全量运行后的金额/截止边界小修已补充定向 Go 测试并通过。最终浏览器覆盖四角色工作台、网关草稿/保存/历史/深链接、四语旧路由、密钥、模型广场、账单；新增用量、质量、经营与财务分别四语双尺寸通过，管理缓存失败回归通过，四协议真实转发/首内容/扣费与原会话隔离检查通过。各页视觉截图已按小任务查看，历史未知、模拟支付和未发布目标继续显式保留。本轮不把既有 31 项失败描述为测试全绿；详细运行日志保存在 tmp，交接已更新并归档旧版。本项提交主题：Record completed frontend migration and final verification evidence。

## 六、本轮本地提交索引

以下按实施顺序列出本轮规划、实现、修复及验证提交；每项详细状态和证据见第五节。最终验收与交接记录随本节所在提交保存。

| 提交 | 内容 |
|---|---|
| `60d4c99` | Document frontend migration routes and authorization boundaries |
| `74fe04b` | Align shared branding with the MyAPIs reference |
| `dfd7fe7` | Unify reference colors across public and console themes |
| `ecd4b47` | Share reference navigation and footer across public pages |
| `6f7010c` | Rebuild the reference homepage around real catalog data |
| `8376b1e` | Add accessible model ribbons and workflow transitions |
| `3d624ef` | Share the workspace shell across customer and admin pages |
| `cfc8185` | Resolve workspace pages by full paths and preserve legacy navigation |
| `43f1b29` | Move gateway settings into the operations workspace |
| `9e8fbd4` | Extract request limits into a gateway section |
| `6e95e8c` | Retain independent channel traffic drafts across gateway sections |
| `670e647` | Isolate upstream policy loading and validate configuration snapshots |
| `ac99a2a` | Add operations pages and categorized gateway history |
| `19a5b48` | Protect gateway drafts during client-side navigation |
| `2bc51b2` | Route documentation articles by slug with legacy link compatibility |
| `58e7deb` | Organize account settings into profile security and device sections |
| `2bb69d8` | Unify usage logs and exports under one workspace navigation |
| `e39505e` | Present API keys as searchable cards with preserved security actions |
| `ad25cb4` | Group native key forms for clearer authorization and spending controls |
| `6ee5927` | Restore a standalone playground and migrate connection test links |
| `b634d9d` | Add server-backed catalog filters pagination and availability cards |
| `0819b73` | Restyle billing summaries around the authoritative wallet |
| `c95d8d2` | Align recharge amount selection and summary with the workspace theme |
| `4da7704` | Migrate analytics into grouped administration navigation |
| `0e9588d` | Migrate account administration to its workspace route |
| `17d6e50` | Migrate model metadata administration to the workspace |
| `7d674f2` | Migrate resource pricing administration to its workspace route |
| `286ea93` | Migrate platform channel administration without merging channel surfaces |
| `6dacd36` | Migrate administration service groups to a dedicated route |
| `069eb49` | Migrate resource publication into the management workspace |
| `1acc25a` | Migrate task plugins while preserving existing management capabilities |
| `f2a745f` | Migrate platform configuration and region settings to the workspace |
| `cb399fb` | Migrate incident management to the operations workspace |
| `982ad85` | Migrate audit logs into system administration |
| `8429e88` | Migrate redemption management into the system workspace |
| `43ea6fb` | Migrate admin finance while retaining the finance role portal |
| `979c469` | Move workspace standard model pricing into administration |
| `7039356` | Move workspace service groups into management routes |
| `760691f` | Move workspace channels into management routes |
| `388dafd` | Preserve legacy console model catalog links |
| `fc1b647` | Link resource placements to scoped gateway traffic settings |
| `7aa9494` | Group upstream protection controls by operational purpose |
| `87d44bb` | Update regression fixtures for migrated catalog and playground |
| `2f05a1a` | Expose batch-derived last request times for owned keys |
| `6e70699` | Display and sort keys by recorded last use |
| `6383682` | Add isolated opt-in conversation context to the playground |
| `ac3fbc6` | Parse incremental OpenAI streams with explicit terminal evidence |
| `c15cb6f` | Enable cancellable OpenAI streaming in the playground |
| `6be99ab` | Support Anthropic streaming with verified message completion |
| `309b63c` | Support Responses streams with matching terminal status |
| `5f8e574` | Support native Gemini streams and late usage frames |
| `7e0bbf5` | Verify all playground streaming protocols through the real gateway |
| `8d0dd90` | Capture request-time dimensions for usage reporting |
| `f33fe13` | Add exact multidimensional usage reports and shared log filters |
| `0432a69` | Connect multidimensional usage reports to matching request filters |
| `84be6d4` | Export request details with the report filters and historical dimensions |
| `7f8352a` | Persist request-level first content timing without header fallbacks |
| `8394d6c` | Add explicit business activity and consumption reporting |
| `9596199` | Display account activity with explicit business definitions |
| `913519a` | Aggregate observed quality by historical group and actual model |
| `7f24eea` | Observe native Gemini stream content before forwarding |
| `f43444c` | Display observed quality breakdown and matching request details |
| `145f79d` | Expose read-only historical balances and saved reconciliation evidence |
| `b670351` | Show daily canonical balances and reconciliation revisions |
| `80c8f29` | Align playground draft tests with scoped conversation storage |
| `e7f830e` | Reject malformed historical amounts and preserve unknown reconciliation evidence |
| `dd9f823` | Hide stale administration records after failed reads |
| `5300385` | Keep report detail filters visible and exactly scoped |
| `1f9726b` | Freeze historical finance cutoffs at the read snapshot |
| `c32b243` | Format reporting and streaming modules for maintenance |

## 七、左侧栏对齐分析（2026-12-01，原样补充）

可以对齐。对照 [ww1.png](/D:/Workspace/StarHub/ww1.png)、[ww2.png](/D:/Workspace/StarHub/ww2.png)、参考 HTML 和当前代码，**主要差异是导航结构、分组交互和布局尺寸**。本轮未修改代码。

1. **首先统一侧栏结构**

Demo 在进入“平台管理”后，仍保留工作空间和资源入口，并在下面展示管理分组。当前则切换为另一套管理菜单，顶部只留下“客户工作台”返回链接。

原因在于当前分别维护了：

- [客户工作台菜单](/D:/Workspace/StarHub/web/src/pages/console-preview.tsx:683)。
- [管理菜单](/D:/Workspace/StarHub/web/src/components/management-navigation.tsx:8)。

建议提取共用导航组件，让客户页、管理页使用同一份菜单配置，按当前路由和真实权限决定展示内容。结构对齐为：

```text
工作空间
  工作台概览
  API Key（密钥）
  调试台
  用量与明细
  服务质量
  余额与充值
  账号中心

资源
  模型广场
  开发文档
  服务状态

平台管理
  平台管理入口〔管理员〕
  经营
    运营看板
    账号管理
    账务对账
  模型与资源
    标准模型与价格
    服务分组
    渠道与投放
  运维
    同步与路由状态
    事件公告
  系统
    地区档案
    审计日志
```

当前“模型广场”混在工作台菜单中，“接入中心”占用工作空间入口，侧栏缺少固定的“开发文档、服务状态”。这些都需要重新归位；接入中心已有功能可以保留在文档或接入相关页面中。

2. **管理菜单需要收敛，但不能直接删掉当前能力**

| Demo 项目 | 当前情况 | 建议 |
|---|---|---|
| 标准模型与价格 | 同时存在标准模型、模型目录、资源定价入口 | 标准模型与价格作为主入口，其他能力放入明确的次级导航 |
| 服务分组 | 同时存在“后台分组”和“服务分组” | 先确认功能重叠程度，统一入口后保留必要操作 |
| 渠道与投放 | 分散为渠道管理、平台渠道、资源投放 | 提供统一入口，通过页内导航进入不同管理功能 |
| 同步与路由状态 | 配置同步、上游运行状态分别展示 | 可放在同一入口下，以标签区分 |
| 地区档案 | 当前藏在“平台设置”中，与配置同步同页 | 提供独立导航定位；需要新增页面路由或明确的页面分区 |
| Demo 未包含的功能 | 网关配置、任务插件、兑换码等 | 放入合适的扩展分组，保持可发现性；网关配置继续限 Root |

**菜单合并与业务页面合并应分步进行。** 第一轮可以先调整入口、名称和层级，继续复用当前页面及接口，避免一次改动同时影响渠道、计价和分组业务。

3. **补齐折叠和选中行为**

两张图是同一侧栏在不同滚动位置的表现；ww2 展示了下面的管理分组，并非另一套菜单。

Demo 已有这些交互，当前尚未完整实现：

- 工作空间在管理页面中可以折叠。
- “经营、模型与资源、运维、系统”分别可以展开、收起。
- 进入页面时自动展开当前页面所属分组。
- 桌面可以把整个侧栏收成图标栏，参考代码宽度为 **60px**。
- “平台管理”入口和当前子页面同时具有视觉选中态。

建议将“侧栏收起状态”和“分组展开状态”分开维护。切换页面后应保证当前项可见，同时避免每次跳转都重置用户手动展开的其他分组。

选中判断应基于规范化后的实际路由；“平台管理”使用父级高亮，具体页面保留唯一的当前页语义，避免多个入口都被当成当前页面。

4. **尺寸和样式也有明确差异**

我用与标注图相同的 **1920×911** 视口检查了当前页面：

| 项目 | Demo / 标注图 | 当前实现 |
|---|---|---|
| 展开侧栏宽度 | 224px | 大屏规则下为240px |
| 菜单分组 | 紧凑标题、箭头、可折叠 | 静态标题，多处较大的分隔间距 |
| 菜单高度 | 工作空间约40px，管理子项约36px | 此视口下实际42px |
| 管理图标 | 各功能使用对应图标 | 大量项目共用同一个网格图标 |
| 选中项 | 淡紫底、细描边、紫色竖线 | 已有淡紫底，但描边和竖线位置不同 |
| 滚动 | 中间导航区独立滚动 | 桌面已实现，需在新结构中继续保留 |

需要特别修正当前选中竖线：它在 [样式中](/D:/Workspace/StarHub/web/src/components/console-redesign.css:151) 使用 `inset-inline-start: -17px`，而导航容器隐藏横向溢出，存在被裁掉的问题。应将竖线定位到菜单项内部。

布局建议集中到 [workspace-layout.css](/D:/Workspace/StarHub/web/src/components/workspace-layout.css)，统一展开宽度、收起宽度、品牌区高度、菜单密度和正文偏移，避免继续叠加多套断点规则。品牌区、账号区保持固定，只有中间导航滚动。

5. **对齐时需要保留的边界**

- Demo 的管理员角色来自本地演示状态；实际菜单继续依据当前服务端会话权限，不能照搬角色切换。
- 财务角色现有 `/finance` 入口需要保留，不能因统一管理菜单而获得其他管理权限。
- “服务状态”的颜色点可复用现有状态接口；读取失败显示未知，不能固定显示正常或异常。
- 折叠不能卸载正在编辑的业务页面，网关草稿和离开确认应继续生效。
- 保留手机抽屉的焦点限制、Escape 关闭，以及阿拉伯文方向和四语言支持。

建议按小任务实施：**统一菜单配置 → 对齐工作空间和资源入口 → 重组管理分组 → 增加分组折叠 → 对齐尺寸与选中态 → 增加桌面图标栏 → 验证权限、旧路由和多语言窄屏。**

整体复杂度为**中等**，主要集中在前端导航和布局。若进一步把重复的管理页面合并成完整功能页，复杂度会提高，适合另拆任务。

## 八、左侧栏对齐实施记录（2026-12-01）

第七节保留分析原文；本节单独记录实际变更、验证及本地提交。

| 编号 | 小任务 | 状态 |
|---|---|---|
| S01 | 共用工作空间、资源与管理导航配置 | 已完成 |
| S02 | 收敛管理入口，保留次级功能及地区独立入口 | 已完成 |
| S03 | 分组折叠、当前项展开及导航滚动 | 已完成 |
| S04 | 对齐尺寸、图标、选中态与滚动区域 | 已完成 |
| S05 | 桌面图标栏、偏好保存及手机抽屉兼容 | 已完成 |
| S06 | 四角色、四语言、双主题、旧路由与草稿回归 | 已完成 |

### S01：共用工作空间与资源导航（已完成）

客户页和管理页接入同一配置，保留工作空间、资源、平台管理完整层级；资源含模型广场、文档和真实状态接口，失败状态未知。管理入口按真实会话角色过滤，Root 网关及财务专用入口保留。补充独立地区路由，复用原地区组件；其余原管理路径保持兼容并映射主菜单选中态。类型检查、7 项路由/权限配置单元及四角色双尺寸工作台回归通过。本项提交主题：Unify workspace resources and administration navigation。

### S02：管理入口与次级功能（已完成）

标准模型、分组、渠道、同步和地区主入口保留参考层级；原模型目录、资源定价、后台分组、平台渠道、投放、上游状态及旧平台设置通过页内次级导航访问。独立地区页只挂载地区组件；原设置页继续兼容。十二个相关地址的次级选中态、唯一侧栏当前项及地区独立组件浏览器检查通过；路由权限单元通过。本项提交主题：Expose related management pages through section navigation。

### S03：分组折叠与导航内部滚动（已完成）

管理页工作空间可折叠；经营、模型资源、运维、系统及扩展分组独立开合，切换路由只补展开当前所属组，不清空其他手动状态。分组状态保存在会话内存，页面刷新按当前路由展开；导航仅调整自身 scrollTop，不滚动正文。类型检查及浏览器验证折叠、跨页面保留、深链接刷新和当前项可见通过。本项提交主题：Add independent navigation group folds and scoped scrolling。

### S04：参考侧栏尺寸与选中态（已完成）

展开宽度固定 224px，品牌和顶部区域 64px；工作空间菜单 40px、资源和管理子项 36px，按功能使用独立图标。移除分组大分隔线，统一紧凑间距；选中态加入淡紫描边及菜单内部竖线。品牌和账号固定，中间独立滚动且保留滚动条空间；1024px 以下使用完整抽屉。类型检查、折叠回归通过；已查看中文 1920px 与阿语深色 390px 截图，确认主体分组层级和内部滚动。本项提交主题：Align sidebar dimensions density and active indicators。

### S05：桌面图标栏与抽屉兼容（已完成）

增加 60px 桌面图标栏和 224px 展开栏，偏好仅保存布尔展示值，图标具备标题与可访问名称。切换后焦点转到对应展开/收起按钮，不卸载业务页面；手机和平板使用 280px 完整抽屉，保持焦点限制、Escape、正文 inert 和滚动锁，放大回桌面自动清理遮罩。英文大屏/窄屏回归、图标栏无障碍扫描、刷新持久化和窗口缩放检查通过；三语网关回归验证折叠前后 DOM 与未保存输入保持，保存、历史及离开确认正常。已查看图标栏截图。本项提交主题：Add persistent desktop sidebar collapse with responsive focus handling。

### S06-01：侧栏模块可读性与键盘检查（已完成）

按仓库 Prettier 配置整理新增导航、偏好、布局和验收脚本；补充展开/收起按钮焦点及抽屉 Tab/Shift+Tab 循环检查。类型检查通过，最终角色和语言矩阵继续在 S06 汇总。本项提交主题：Format shared sidebar modules and strengthen keyboard checks。

### S06-02：暗色头像对比度及财务图标名称（已完成）

补验发现深色主题头像采用浅紫背景时白字对比度不足，已改用主题的 on-brand 前景值；财务角色专用入口补充图标模式下的名称和提示。阿语深色抽屉无障碍、Root 阿语/韩语双尺寸复验通过；财务图标专用名称及收起侧栏无障碍专项也通过。本项提交主题：Preserve accessible sidebar names and dark theme contrast。

### S06-03：旧路由脚本独立端口（已完成）

旧路由脚本的 port=0 实际回退到 Vite 固定端口，遇占用后改为先申请空闲端口再启动自有服务；未终止任何外部进程。四语文档、账号、用量及旧入口路由回归通过，分组折叠回归再次通过。本项提交主题：Isolate route regression checks on an available port。

### S06：侧栏完整验收与交接（已完成）

S01～S05 及 S06-01～03 已逐项完成并提交。修复后完整重跑四角色（1/5/10/100）×四语（中/英/阿/韩）×双尺寸（1920 浅色、390 深色），32 组全部通过；覆盖菜单层级、Root/财务边界、刷新持久化、60/224px 切换、800px 抽屉与桌面恢复、内部滚动、选中竖线、状态未知、焦点回归及循环。折叠图标栏、财务专用入口及阿语深色抽屉无障碍扫描通过。旧工作台八组、旧路由四语、网关三语草稿/保存/历史/离开确认通过。全量前端 92 文件、1041 项通过、4 项既有跳过；类型检查、生产构建、Go build/vet 和新增模块格式检查通过，构建保留既有大包提示。已查看中文上下段、韩语窄屏、阿语深色及图标栏截图。程序核对第七节与首个文档提交内容完全一致，原分析未被改写。证据索引：tmp/sidebar-alignment-verification-2026-12-01.json；交接已同步。本项提交主题：Complete sidebar alignment verification and handoff。

### 本轮侧栏本地提交索引

| 提交 | 内容 |
|---|---|
| `c83143b` | Record sidebar alignment analysis and implementation tasks |
| `3b5905f` | Unify workspace resources and administration navigation |
| `3cf20b9` | Expose related management pages through section navigation |
| `6a7a878` | Add independent navigation group folds and scoped scrolling |
| `95440bc` | Align sidebar dimensions density and active indicators |
| `dd56229` | Add persistent desktop sidebar collapse with responsive focus handling |
| `3a16185` | Format shared sidebar modules and strengthen keyboard checks |
| `c7834ff` | Preserve accessible sidebar names and dark theme contrast |
| `b3c9121` | Isolate route regression checks on an available port |

最终验收与交接随本索引所在提交保存；本轮仅本地提交，未推送。


## 九、注册输入提示与错误反馈修复（2026-12-01）

依据本轮 `rr3.png`、`rr4.png` 与当前 `controller/user.go`、注册弹窗代码核实，原密码占位提示“至少 6 位”与服务端的 8–64 个 UTF-8 字节、至少一个英文字母及一个数字、拒绝常见弱密码的规则不一致。截图中的 `Admin123` 属于大小写不敏感的弱密码拒绝名单，满足长度及字母数字组合也会被拒绝，原服务端错误未说明这一点。原用户名提示和输入限制为 3–64 位，实际后端为 2–24 位。注册错误处理直接回显后端英文，且放在表单顶部，输入框缺少对应错误状态；这导致中文页面出现英文提示，也无法准确说明应修改哪个字段。

| 任务 | 内容 | 状态 |
|---|---|---|
| R01 | 对齐注册规则、输入提示、字段错误及修正后的反馈，并完成回归 | 已完成 |

### R01：注册提示与字段校验（已完成）

- 用户名占位说明、常驻提示及限制对齐 2–24 位英文字母、数字、下划线、短横线、点号；提交时与后端一样去掉首尾空白。
- 密码常驻提示与占位说明对齐 8–64 个 UTF-8 字节、英文字母和数字；单独说明常见弱密码不能使用。前端按 UTF-8 字节数校验，不使用浏览器的字符数下限误拒绝包含中文但字节数合格的密码。后端验证规则保持不变。
- 短密码、无英文字母或数字、弱密码、确认密码不一致及用户名错误显示在对应输入框下；中、英、阿、韩提供字段文案。错误通过 `aria-invalid`、`aria-describedby` 关联字段，提交失败后定位首个错误字段。修改对应输入后清除该字段旧提示，修改新密码同时清除确认密码旧提示。
- 注册页使用统一字段校验避免浏览器原生提示语言和规则不一致；无效输入不发送注册请求。已知服务端校验与用户名占用错误也映射为字段提示；其他注册失败显示本地化提示并保留输入，不直接展示后端内部错误。提交期间禁止编辑注册字段，服务端返回后等待表单恢复可编辑再聚焦，修复繁忙状态下焦点定位可能失败的时序问题。
- 地区协议变更的 409 与用户名占用分开处理，重新加载注册规则并要求重新确认协议；提交前检查发现规则变化时显示对应提示，避免错误归因于用户名或被通用提示覆盖。注册成功仍跳转登录，不自动建立会话。

验证：新增 28 项注册规则测试；前端完整单元测试 93 文件、1069 项通过、4 项既有跳过。`npm run test:browser:registration` 在中/英/阿/韩 × 1440 浅色/390 深色共 8 组验证短密码、弱密码、密码不一致、无效用户名、服务端密码错误、用户名占用、地区规则变更、一般服务端失败、输入保留、修正后成功注册和返回登录，包含焦点及弹窗无障碍检查；接口使用浏览器隔离桩，不操作现有用户数据库。已实际查看中文桌面及中/阿手机截图，证据在 `web/test-results/registration-validation/`。Go 的 `TestRegister*` 测试通过；Go build/vet 通过，本轮未改 Go 逻辑，未重跑存在既有失败的完整 Go 测试。类型检查、生产构建及含前端构建检查通过，保留既有大包提示。

运行边界：3008 端口当前仍运行 `tmp/starhub-channel-model-fix.exe` 的既有进程，其前端资源为构建时内嵌；本轮修改源码并重新生成 `web/dist`，没有终止或重启该服务。要在 3008 页面看到修改，需要使用更新后的含前端程序重启服务。本项提交主题：Fix registration hints and localized field validation。


## 十、工作台概览布局对齐 hh1（2026-12-01）

本轮依据上级目录 `MyAPIs-Demo.html`、目标截图 `hh1.png` 和现状截图 `hh2.png` 核对：旧页面首排为请求总量、累计消费、成功率、有效密钥，余额位于右侧，缺少账号问候和接入链路栏；趋势图的汇总、切换按钮和侧栏内容组织也与模板不同。按用户本轮要求实施布局调整，同时继续使用当前后端的账号、钱包、用量和质量数据。

| 任务 | 内容 | 状态 |
|---|---|---|
| O01 | 对齐工作台概览的标题、接入栏、四张指标卡、趋势及右侧区域，完成验证和本地提交 | 已完成 |

### O01：工作台概览布局（已完成）

- 标题改为账号问候，显示已确认会话中的用户名、当前日期与 UTC 统计时区；右侧提供调试台和创建密钥。内容宽度、顶部留白、卡片边框与间距参考 hh1 调整。
- 新增“你的应用 → MyAPIs（统一网关）→ 多模型服务”接入栏，展示当前站点的实际 `/v1` 基础地址，支持复制和打开快速接入。顶部搜索移到面包屑后方，面包屑采用分隔线，顶栏参照模板滚动时固定。
- 首排依次为紫色可用余额卡、本月消耗、今日调用、近 7 天最终成功率。充值和流水按钮放回余额卡；可用天数按此前 7 个完整 UTC 自然日日均消耗估算，不把今天的部分消耗作为完整日。无消耗或余额尚未确认时不给出假估计。
- 下方采用四列网格：左侧趋势图占三列，右侧依次显示需要关注的密钥及服务质量；下一行保留最近调用和模型费用分布。7/30 天和费用/调用切换集中放在趋势标题右侧，删除原来没有延迟数据的切换项。趋势展示当前账号全部密钥的 UTC 日期汇总，图例与说明明确这一统计口径。
- 用量取现有 `/api/user/usage-report`：从当月第一天与最近 30 天起点中较早者读到明日零点，总窗口不超过 31 天；本月、今日和趋势分别按正确时间范围汇总。模型费用分布使用相同所选周期的实际模型维度，金额汇总保留纳美元整数，只有绘图坐标及进度条比例转换为显示数值。
- 成功率及达标单元取当前账号 `/api/user/quality-report` 的 7/30 天窗口，遵循后端对有效请求、历史未知和未发送请求的区分；取消仍属于未成功。样本为空显示无有效样本，未配置或样本不足的单元不冒充达标。密钥关注区基于已验证归属的真实密钥，覆盖额度 ≥ 90%、已用尽及已过期，读取失败不会显示“所有密钥正常”。
- 最近调用显示真实完成时间、实际模型、密钥、结果和费用，详情链接携带 `log_<id>` 引用；表格在窄屏可滚动且可用键盘聚焦。创建密钥继续使用原有表单及后端校验，充值继续使用原有流程，不改变账户余额或权限。移除概览原来的演示数据页脚、静态健康条及固定迪拜区域说明。
- 新增独立概览组件与样式，清理旧概览专用查询、图表和重复状态；桌面四卡一排及 3:1 主次列，较窄尺寸两卡排列，手机单列。四语字段、阿语方向、深浅色均检查。

验证：新增 6 项统计边界测试，涵盖月初/月末/闰日、不超过 31 天的读取范围、此前完整 7 日、纳美元精度、真实空数据、质量样本和响应范围校验。完整前端单元 94 文件、1075 项通过、4 项既有跳过。`npm run test:browser:overview` 在中/英/阿/韩 × 1920 浅色/390 深色共 8 组检查四卡和主次列几何关系、真实数据映射、费用/调用及周期切换、创建表单、链接、窄屏、空数据、用量和质量读取失败、重试及无障碍；使用隔离接口桩，不操作现有数据库。共用侧栏另跑普通用户/Root × 中文/阿语 × 桌面/手机共 8 组通过。已实际查看中文首屏、中文下半屏及阿语深色手机截图，证据位于 `web/test-results/console-overview/`；日志位于 `tmp/console-overview-*.log`。生产构建、类型检查、Go build/vet 及含前端构建检查通过；构建保留既有大包提示。本轮未改 Go 逻辑，未重跑存在既有失败的完整 Go 测试。

运行边界与第九节一致：当前 3008 的旧内嵌程序未重启，需使用更新后的含前端构建重启，才能在该服务中看到新页面。本项提交主题：Align console overview layout with the MyAPIs reference。


## 十一、最近调用与页尾布局对齐 hh4（2026-12-01）

本轮对照上级目录 `MyAPIs-Demo.html`、现状 `hh3.png` 和目标 `hh4.png`，确认红框差异为：当前最近调用只有五列、最多五条，缺少历史分组、模型图标和结果徽标，表格内边距及列宽与模板不同；右侧模型费用分布未与表格等高；底部缺少四张快捷入口卡。模板对应表格为六列、最多七条，底部为可用密钥、用量报表、开发文档及基础地址卡，主内容底部留白为 80px。

| 任务 | 内容 | 状态 |
|---|---|---|
| O02 | 对齐最近调用六列表格、等高费用卡及四个页尾入口，并验证记录归属和交互 | 已完成 |

### O02：最近调用与页尾布局（已完成）

- 最近调用改为最多七条、时间/模型/密钥/分组/结果/费用六列。表头和数据行铺满卡片，标题保留独立内边距，行高 56px，时间列与其他列宽参照模板调整。模型使用共用厂商图标、可识别的显示名称和原始模型标识提示；自动标记仅在记录明确包含智能路由请求与实际执行模型时显示，不将普通别名误认为自动选模型。
- 分组直接读取后端记录的 `request_group`，不以账号当前分组或密钥当前配置补写历史。标准四档使用紧凑徽标，自定义组保留原始名称，缺失分组显示未知。成功使用绿色徽标，失败显示服务端错误码，取消与未知状态分别展示，避免未知状态被当成成功。
- 整行支持点击进入相同记录的详情，模型名称保留原生链接以支持键盘及新标签页。继续使用精确纳美元费用格式，包括极小正费用的“小于”显示；时间按 UTC 显示并固定数字方向，阿语窄屏也能正确阅读。窄屏表格可横向滚动并支持键盘方向键。
- 模型费用分布卡在桌面与最近调用表格等高，移除原来占据底部的“查看全部模型”链接，空数据按模板展示“暂无数据”；模型分布增加同样的厂商图标。小屏按正常内容高度排列。
- 底部新增四张等宽快捷卡：可用密钥、用量报表、开发文档、Base URL（基础地址）。前三项使用原生链接进入现有页面，基础地址卡支持键盘复制当前站点的真实 `/v1` 地址。可用数来自当前已确认的密钥，排除禁用、过期及额度已用尽的密钥；读取失败或加载期间不显示虚假的零。桌面四列、较窄尺寸两列、手机单列，底部留白对齐模板的 80px。
- 多语言补验中发现英文窄屏的长面包屑可能挤压主题按钮，已允许左侧标题区域收缩并为右侧偏好控件保留宽度；中、英、阿、韩双尺寸回归重新通过。
- 检查最近调用接口时确认：`/api/log` 对管理员默认返回全部账号记录。概览现改为 `page_size=7&scope=mine`，并为该范围使用独立缓存键；前端对返回记录的 `user_id` 逐条核对，出现其他账号或归属未确认的响应时显示读取失败。原未指定范围的管理员日志读取保持原行为。本轮只调整前端调用和增加后端回归测试，未修改后端鉴权业务逻辑。

验证：新增三项当前账号日志范围测试及三项表格展示测试，覆盖 Root 的范围参数、缓存隔离、跨账号响应拒绝、七条上限、六列、历史分组缺失、智能路由标记、取消和未知结果、错误码转义及极小费用。完整前端 96 文件、1081 项通过、4 项既有跳过，类型检查及生产构建通过，保留既有大包提示。`npm run test:browser:overview` 的中/英/阿/韩 × 桌面浅色/手机深色共八组通过，包含等高卡片、四卡同排、真实分组/错误码、行点击和返回、横向键盘滚动、基础地址键盘复制、错误/空状态、跨账号响应不展示及无障碍检查。已实际查看新版桌面下半屏、中文手机页尾和阿语手机表格，截图位于 `web/test-results/console-overview/`，本轮日志为 `tmp/console-overview-hh4-*.log`。`go test ./controller -run '^TestListLogs' -count=1` 通过，新增真实接口测试验证 Root 的 mine 范围只返回自己的日志、默认管理范围仍可读取全部；Go build、含前端构建和 vet 通过。未重跑有既有失败的完整 Go 测试。

运行边界与前两节一致：已重新生成前端资源，未重启 3008 的既有内嵌程序；该服务需更新程序后重启生效。本项提交主题：Align recent calls and console shortcuts with the reference。


## 十二、访问密钥列表布局对齐 aa2（2026-12-01）

本轮对照上级目录 `MyAPIs-Demo.html`、现状 `aa1.png` 与目标 `aa2.png` 的红框：旧密钥列表为两列大卡片，单卡独占多行展示分组、额度和底部操作，筛选栏为排序、宽搜索框、状态；模板为通栏紧凑卡片，名称与状态同行，分组和展开入口位于左侧，用量、重置周期和调试入口集中在右侧，工具栏为搜索、分组、状态及数量。按用户要求完成页面布局调整，继续使用当前账号的真实密钥、分组、额度和服务端管理接口。

| 任务 | 内容 | 状态 |
|---|---|---|
| K01 | 对齐密钥页标题、筛选栏及通栏卡片，并回归密钥管理、密码验证和账号隔离 | 已完成 |

### K01：访问密钥列表布局（已完成）

- 内容最大宽度改为 1524px，桌面内边距为 32px；标题说明及创建按钮位置参照模板调整。搜索框改为带图标的紧凑宽度，新增真实分组筛选，保留状态筛选。右侧显示实际密钥数及 200 把上限；已核实此上限来自后端 `model.MaxTokensPerUser`，不是照抄 Demo 样例数量。原排序功能移至数量旁的排序入口，可继续选择默认或最近使用优先。
- 列表改为单列通栏卡片，桌面收起时高度约 175px、卡片间距 12px。左侧显示密钥图标、名称、同行状态、掩码和复制按钮，下方为紧凑分组徽标、“更多信息”及最后使用日期；右侧为本周期用量、额度、重置周期和额度进度，下方为查看用量及调试按钮，右上角为更多操作菜单。分组名称来自当前配置或原始分组标识，不使用模板中的样例组替换实际分组。
- “更多信息”可用键盘展开或收起，展示实际授权范围类型、累计用量、有效期、来源地址白名单条数，并提供完整详情入口。编辑、接入配置、查看或隐藏完整密钥、密钥详情、停用或启用、重置和删除均保留在更多菜单中，继续调用原有处理流程及确认弹窗；菜单支持方向键、Escape、外点关闭和焦点返回，方向键跳过禁用项。
- 列表默认显示掩码，复制与查看完整密钥继续经过服务端密码解锁及账号归属校验；复制成功不会自动展开明文，验证到期后自动隐藏，再次操作重新验证。已过期密钥单独显示过期状态，不再同时标成普通停用；状态筛选及调试、接入按钮也按当前到期时间判断，避免列表刷新间隔内已经过期的密钥仍可点击这些入口。
- 金额、额度上限、预留金额与比例继续复用原来的精确纳美元转换及 `keyQuotaSummary`，没有更改结算或额度判断口径。无限额密钥不显示虚假的进度条；累计金额未知时显示未知占位，最后使用缺失时显示从未使用，日期使用 UTC。读取失败和账号归属不匹配时不展示旧密钥或虚假数量。
- 手机端将身份区域铺满卡片可用宽度，菜单固定在卡片角落，用量区放到下一行，避免掩码被操作列挤成多行。调整过期徽标对比度及阿语方向，数量中的比例保持从左到右。保留当前语言回退规则，不修改后端授权、管理修订或会话边界。

验证：完整前端单元测试 96 文件、1081 项通过、4 项既有跳过；类型检查及最终生产构建通过，保留既有大包提示。更新 `web/tests/key-cards-browser.mjs` 并增加 `npm run test:browser:key-cards` 入口，中/英/阿/韩语言环境 × 1920 浅色/390 深色共 8 组通过，检查通栏卡片尺寸与位置、搜索、分组和状态组合、清除筛选、排序、详情展开、菜单键盘及焦点、编辑取消、查看用量、删除/重置取消、接入和调试跳转、创建表单、错误密码、验证复制、明文隐藏及验证到期重新锁定。菜单停用/启用还核对当前账号、密钥、管理修订和分组选项修订，并验证确认回执后列表状态更新；所有接口使用隔离桩，不操作现有用户数据库。另检查加载失败、其他账号响应、空列表、无横向溢出和页面严重/致命无障碍问题。已实际查看中文桌面、中文深色手机和阿语深色手机截图，证据在 `web/test-results/key-cards/`，日志为 `tmp/keys-aa2-*.log`。`go build -tags frontend ./...` 与 `go vet ./...` 通过，本轮未修改 Go 代码，未重跑有既有失败的完整 Go 测试。

运行边界：重新确认 3008 仍由 `tmp/starhub-channel-model-fix.exe` 的既有进程提供，前端资源为构建时内嵌；本轮已重新生成 `web/dist`，没有终止或重启该服务，需更新程序后重启才能在 3008 看到新页面。工作区同时出现的 Go 文件改动属于其他工作，本轮保持原样并排除在提交之外。本项提交主题：Align API key list with the MyAPIs reference。


## 十三、调试台三栏布局对齐 tt2（2026-12-01）

本轮对照上级目录 `MyAPIs-Demo.html`、现状 `tt1.png` 与目标 `tt2.png` 的红框，确认原页面是请求配置和验证结果两张卡片，提示说明、输入框、历史、参数与代码纵向堆叠；模板为左侧参数、中间对话与底部输入、右侧响应详情/请求代码三栏。按用户要求调整布局，保留当前真实网关调用与会话安全流程。依据用户补充要求，在 `main` 分支完成本轮更改与本地提交。

| 任务 | 内容 | 状态 |
|---|---|---|
| P01 | 对齐调试台三栏、对话与底部输入、详情页签及窄屏，并回归四协议调用和历史隔离 | 已完成 |

### P01：调试台布局与交互（已完成）

- 移除原有重复页标题和两张大卡片，桌面使用视口内的三栏工作区：左侧 272px、右侧 300px、中间自适应，顶部直接接在工作台顶栏下方，主内容最大宽度为 1524px。参数、对话、详情区域分别滚动，输入区固定在中间栏底部。中等宽度改为参数/对话两栏及下方详情，手机端将配置折叠到明确的配置按钮下，详情放到对话后方，避免水平溢出。
- 左侧按密钥、分组、请求协议、能力要求、模型、可选系统提示、温度、最大输出词元与流式开关组织。温度改为范围滑块，流式开关改为紧凑样式；高级模型标识、工具链与历史上下文保留。密码解锁表单仍在所选密钥配置中，真实调用说明和返回接入中心入口保留在可展开说明中。继续使用后端已授权模型，不以 Demo 模型替换实际模型，也不因选择能力自动扩大授权。
- 中间显示当前模型与厂商图标、清空按钮、对话内容及空状态四张示例卡。点击示例只填写草稿并聚焦，不自动发送；新会话默认空输入，已有草稿继续按当前账号恢复。底部输入框随内容增高，Enter 发送、Shift+Enter 换行，输入法组合输入时不发送。发送仍需有效密钥及服务端解锁，进行中禁用配置与输入，保留明确的停止接收按钮，避免修改配置导致返回内容写入另一会话。
- 成功完整对话在中间按用户/助手展示；进行中的文本、未完整结束的文本和错误保留在当前请求区域。已有“是否携带历史”仍默认不勾选，历史按账号、密钥、模型、协议隔离，仅最近 10 轮完整成功记录进入可选上下文，上限仍为 512000 字符。刷新可恢复，URL 明确指定的模型与协议优先于草稿；切换或读取其他账号时不使用原账号的历史。清空入口保留，并可从对话顶栏直接操作。
- 右侧以响应详情和请求代码两个页签切换，支持键盘方向键、Home、End。响应详情保留实际请求模型、执行模型、词元、耗时、失败提示及调用日志入口；请求代码继续按当前网关地址和真实协议构造，复制命令使用环境变量 `MYAPIS_API_KEY`，不包含账号密码或真实密钥。实际费用继续查看服务端调用日志，不把接口返回成功当作结算完成。
- 输入区上方显示当前账号已核验的真实可用余额和扣除预留后的密钥剩余额度，金额继续使用精确纳美元口径；读取未确认时显示未知，不使用 Demo 的余额或费用数值。当前未提供相应网关预留估算接口，因此展示实际计费说明，未照搬模板的静态预估费用。最大输出仍沿用原来的 512 默认值及 16384 输入上限，流式默认值也保持原行为，不因视觉对齐改变默认请求规模。

验证：最终完整前端单元测试 96 文件、1081 项通过、4 项既有跳过；类型检查和生产构建通过，保留既有大包提示。新增 `npm run test:browser:playground-layout`，中/英/阿/韩语言环境 × 1920 浅色/390 深色共 8 组通过，覆盖三栏尺寸和方向、独立滚动、底部输入区、窄屏、示例填入与聚焦、Enter/Shift+Enter、错误与正确密码、四协议非流式请求、历史携带及刷新/密钥隔离、页签键盘切换、代码复制、错误请求不写入成功历史、清空、加载失败、空密钥和跨账号响应拒绝，以及严重/致命无障碍问题。已实际查看最新中文桌面、中文深色手机及阿语深色手机截图，证据在 `web/test-results/playground-layout/`。

原有流式测试更新配置展开入口与独立测试端口，OpenAI、Anthropic、Responses、Gemini × 四种语言环境共 16 组通过，分别验证完整结束、提前结束、流内错误和主动停止，保留已接收文本，未完整响应不进入上下文；主动停止时同时确认配置、协议及输入不能被修改。原有历史会话专项四种语言共 4 组通过，覆盖历史携带、刷新默认关闭携带、密钥切换恢复、清空及账号切换隔离。所有浏览器请求使用隔离桩，不操作现有用户数据库或真实上游。日志为 `tmp/playground-tt2-*.log`，流式及历史截图分别在 `web/test-results/playground-stream/` 与 `web/test-results/playground-conversation/`。`go build -tags frontend ./...` 和 `go vet ./...` 通过；本轮未修改 Go 代码，未重跑有既有失败的完整 Go 测试。

分支与运行边界：`main` 原先比当前工作分支少密钥页提交 `c8f04a0`，已在确认祖先关系后快进至该提交并切换到 `main`，切换前后核验全部 23 个工作文件内容一致。工作区其他 Go 与 README 改动保持原样，不纳入本轮提交。前端资源已重新生成，3008 仍为 `tmp/starhub-channel-model-fix.exe` 的既有内嵌程序，需更新程序后重启才能看到新版页面；未终止该服务。本项提交主题：Align playground workspace with the MyAPIs reference。


## 十四、用量与明细报表布局对齐 uu2（2026-12-01）

本轮对照上级目录 `MyAPIs-Demo.html`、现状 `uu1.png` 与目标 `uu2.png` 的红框。原页面将次级页签、长统计说明、十个大表单项、单行汇总及原始表格纵向排列；目标为用量标题与导出入口、下划线页签、紧凑筛选、四列指标、趋势图、两列费用分布及明细汇总。按用户要求在 `main` 分支调整页面结构，继续使用当前账号的真实接口，不引入 Demo 样例调用或金额。

| 任务 | 内容 | 状态 |
|---|---|---|
| U01 | 对齐用量页标题、筛选、四项指标、趋势及费用分布、明细汇总，并验证筛选、导出和窄屏 | 已完成 |

### U01：用量报表布局与数据组织（已完成）

- 内容最大宽度改为 1524px，桌面内边距为 32px，底部留白为 80px。标题改为“用量”，右侧保留导出报表；报表页的次级导航移至标题下方，改为下划线页签，避免原来的导航和标题顺序与模板相反。调用明细及导出记录入口保留，原地址继续可用。
- 顶部使用今天、近 7 天、近 30 天、本月与自定义快捷周期，默认仍为近 7 个 UTC 自然日。自定义保留开始包含、结束不包含和最长 31 天的规则，不把 Demo 的 UTC+4 时区套用到真实统计。密钥、模型、厂商、调用类型及历史分组改为紧凑筛选；流式模式、结果、搜索及输入/输出图表单位放在“更多”中。类型与模式标识按实际 Go 日志枚举提供，URL 中已有筛选继续保留。
- 汇总改为同一卡片的费用、调用次数、平台服务成功率及词元用量四列。费用继续为纳美元整数，未收取金额单列；词元用 BigInt 求和和格式化。成功率读取同范围质量接口，口径是有观测且实际尝试上游的请求，取消计入未成功；未发送请求和历史未知不作为有效样本，不照抄 Demo 的排除规则。未获得数据时显示加载、未知或失败，不使用零值假装读取成功。
- 新增按天/按小时趋势及费用、调用、词元切换，超过 7 天只提供按天，避免过多小时桶。时间序列只在接口成功后补齐缺失桶，悬停与可展开图表数据保留精确金额和大整数词元；曲线坐标仅用于可视化。极小金额刻度用科学计数法避免手机端裁切。新增按密钥与实际模型的费用卡，按精确金额排序，展示前八项；密钥名称来自当前账号已核实的密钥，删除或读取不到名称的历史密钥显示原 ID，不使用其他账号名称填补。
- 明细汇总保留原有八种维度，桌面提供常用维度切换和完整选择器，手机保留紧凑选择器。展示调用数、完整成功占比、输入/输出词元、实际费用及费用占比，失败/取消和未收取金额继续可见。空范围提供重置筛选入口，读取失败及响应范围不匹配时不展示旧数据或虚假空数据。
- 图表、费用分布、汇总与导出均使用相同日期及筛选。模型费用卡按实际执行模型精确筛选；明细行通过 `actual_model` / `exact_group` 精确下钻，包含历史缺失值，避免将其扩大为全部记录；不支持精确筛选的未知厂商/密钥值不生成误导链接。日期与小时下钻取原窗口的交集。当前精确模型与历史分组筛选显示可清除提示，URL 的 `scope` 固定为 mine，保留管理员访问时的账号隔离。
- 继续提供同范围明细、汇总 CSV 和调用明细 CSV，未收取金额及精确字段由原服务端导出。请求按会话身份、日期、筛选与维度分开缓存，相同维度在当前页面去重，短期缓存 30 秒；未修改后端报表或结算逻辑。手机改为两列指标、单列费用卡，表格在卡片内横向滚动；兼容深色与阿语从右向左布局。

验证：完整前端单元测试 97 文件、1089 项通过、4 项既有跳过，含新增 8 项数据边界测试，覆盖响应范围与统计口径拒绝、大整数精度、31 天限制、时间桶补齐、原筛选与 mine 归属传递、精确历史分组/模型及部分日窗口下钻。生产构建通过，保留既有大包提示。更新 `web/tests/usage-report-browser.mjs` 并提供 `npm run test:browser:usage`，中/英/阿/韩 × 1920 浅色/390 深色共 8 组通过，检查标题/页签顺序、桌面指标与费用卡位置、键盘选择实际模型、精确筛选可见性、分组维度切换、大整数图表数据、同范围 CSV 和明细链接、流式筛选、空范围与 30 天重置、错误范围响应拒绝、失败重试、无效日期不发请求、页面无横向溢出及严重/致命无障碍问题。全部接口使用独立浏览器上下文中的隔离桩，不修改真实用户数据。已查看中文桌面空状态、中文深色手机及阿语深色手机截图，证据在 `web/test-results/usage-report/`，日志为 `tmp/usage-uu2-*.log`。`go build -tags frontend ./...` 和 `go vet ./...` 通过；本轮只调整前端，未重跑有既有失败的全量 Go 测试。

运行边界：3008 仍由 `tmp/starhub-channel-model-fix.exe` 既有进程提供，资源为构建时内嵌。已重新生成 `web/dist`，没有重启既有服务；需更新并重启程序才能在 3008 看到新页面。本项本地提交主题：Align usage dashboard with the MyAPIs reference。


## 十五、余额与充值页面对齐 Demo（2026-12-01）

用户本轮指定 `/console/billing` 余额与充值页面，参考上级目录 `MyAPIs-Demo.html`。本地同名 `uu1.png` / `uu2.png` 仍是上一轮用量页面截图，因此按本轮明确指定的余额页和 Demo 中对应页面实施，不将用量页布局套用到充值页。Demo 对应结构为深色余额卡与右侧充值面板、下方余额走势与本月资金，再到流水/订单页签。保留当前真实 API 资金与模拟支付的边界。

| 任务 | 内容 | 状态 |
|---|---|---|
| BILL01 | 对齐余额卡、充值面板、走势与月度资金、流水/订单布局，保留真实余额、模拟支付及导出 | 已完成 |

### BILL01：余额与充值页面布局（已完成）

- 内容最大宽度为 1524px，桌面 32px 内边距、80px 底部留白，标题改为模板的紧凑层级，右侧提供真实账本导出与充值说明。顶部为 5:7 两列：左侧深色 API 余额卡包含可用余额、资金状态、此前七个完整 UTC 自然日估算天数及月度摘要；右侧为充值面板。手机改为单列，金额过长时保留缩小显示与局部滚动能力。
- 充值面板提供 $50 / $100 / $500 / $1,000 预设、自定义输入、支付方式、模拟后演示钱包余额与继续按钮，金额复用现有 $10–$10,000、最多两位小数的精确校验。右侧预览读取当前账号的演示钱包，不把模拟金额加到真实 API 余额。点击继续只将规范化金额带入原有完整确认页，不创建订单、不自动支付；进入确认页后仍需用户提交，原订单详情及恢复流程保留。
- 保留兑换码入口，收纳在充值面板内的可展开区。修正原先通过“失败 / failed / فشل”等文案子串判断提示颜色的方式，改为明确成功/失败状态，并提供 status/alert 语义，避免其他错误文本被标成成功；原有服务端兑换与钱包刷新流程保持。
- 新增真实 API 可用余额的 30 天走势与本月资金卡。通过原有当前账号 `/api/ledger/v2` 读取最多 1000 条，校验账号、头部序号、可用/预扣/消费快照及连续记账时间，再按 UTC 计算。只有已覆盖整个所需窗口或从开户起完整读取时才发布汇总；覆盖不足、快照变化、时间或序号异常时显示未确认，不把分页总额当作完整月度总额，也不将开户前未知历史填成零。数据缓存按会话、账本修订与 UTC 日期隔离，余额修订后重新读取。
- 月度资金分别显示实际入账、已结算消费和调整扣减，排除开户迁入、预扣与释放对资金收入的干扰。余额走势为已记账可用余额，不把预扣当成最终消费；今日标注截至当前。七日估算只使用此前七个完整自然日的实际结算，缺少证据或无消费时不估算。金额求和、比例和估算使用 BigInt，曲线坐标仅用于可视化，悬停与每日余额保留九位精度。
- 记录默认展示真实账本流水，改为紧凑表格，可展开记账依据并保留预扣、结算、余额、资金来源、调用及预扣编号。模拟充值订单及旧资金记录保留在独立页签，原 `tab=orders`、`tab=ledger` 和 trace 链接兼容，日期、搜索、筛选、分页与 CSV 继续可用。真实账本导出仍通过原有受账号保护的导出接口，显式查看其他账号账本时禁用当前账号导出，管理员的原授权查询能力保留。
- 继续保留订单状态轮询、未完成订单入口、说明弹窗、线下付款说明、相关调用链接和服务端钱包权威来源；没有改变扣费、充值确认或授权逻辑，也没有将 Demo 中静态银行卡、余额或支付供应商信息填入真实账号。新增的真实余额和资金使用 UTC，旧模拟记录仍保留原来的迪拜时间标注。

验证：完整前端单元测试 98 文件、1095 项通过、4 项既有跳过，含新增 6 项余额历史测试，覆盖 UTC 月界、开户余额与实际入账分离、预扣不当作消费、七日估算、账本覆盖不足、窗口前锚点、大整数精度及跨账号/快照/时间/序号拒绝。生产构建通过，保留既有大包提示。新增 `npm run test:browser:billing-layout`，中/英/阿/韩 × 1920 浅色/390 深色共 8 组通过，检查两列位置、窄屏无横向溢出、键盘选择金额、无效金额与预览、带入确认页且不自动创建订单、确认后创建待支付订单、原模拟订单/资金记录切换、账本详情、账号保护导出及下载、兑换失败 alert、说明弹窗、部分历史与异常快照不发布金额、钱包错误及其他账号钱包拒绝，以及严重/致命无障碍问题。全部接口使用独立浏览器上下文中的隔离桩，不提交真实订单或兑换码。已实际查看中文桌面、中文及阿语深色手机截图，证据在 `web/test-results/billing-layout/`，日志为 `tmp/billing-alignment-*.log`。`go build -tags frontend ./...` 与 `go vet ./...` 最终通过；本轮未修改 Go 代码，未重跑有既有失败的全量 Go 测试。

运行边界：3008 仍由原 `tmp/starhub-channel-model-fix.exe` 进程提供，前端为构建时内嵌资源。已重新生成 `web/dist`，没有重启既有服务，需更新并重启程序后生效。工作区其他 Gemini / Vertex 等 Go 改动由其他工作进行，本轮保留并排除在提交之外。本项本地提交主题：Align billing workspace with the MyAPIs reference。


## 十六、余额与充值底部分页对齐 bb4（2026-12-01）

用户指定对照上级目录 `MyAPIs-Demo.html`，将 `/console/billing` 中 `bb3.png` 红框内的底部区域对齐 `bb4.png`。本轮聚焦表格分页和下方说明，不将 Demo 的样例条数或按天按密钥汇总口径套入真实账本。

| 任务 | 内容 | 状态 |
|---|---|---|
| BILL02 | 真实账本分页改为左侧记录范围、右侧箭头与页码；底部卡片改为单行说明，保留说明入口及真实资金口径 | 已完成 |

- 紧凑真实账本的分页改为左侧“第 x–y 条，共 n 条”、右侧无边框上一页/页码/下一页；范围和总页数读取实际接口数据，保留现有每页 10 条。末页按实际返回数量显示，空记录为 0–0、1 / 1，两侧翻页均禁用；请求期间禁用翻页。非紧凑账本继续使用原有文字按钮。
- 模拟订单和旧资金流水页签的现有分页也统一为紧凑箭头样式，原筛选、分页和导出逻辑保持。数字范围与页码隔离文字方向，阿语翻页箭头镜像；窄屏仅表格内部横向滚动，分页不依赖表格宽度。
- 删除表格下方整排“大额充值与线下付款”和收据说明卡片，改为一行真实 API 账本说明及调用明细链接；保留页面原有底部留白。账本仍逐笔记录预扣、释放与结算，没有宣称按天按密钥汇总。查看其他账号账本时，调用明细入口指向管理员请求页面。
- 线下付款与退款说明保留在页头“充值说明”弹窗内，以独立按钮进入原说明内容；收据与记录说明仍在同一帮助弹窗内。没有新增真实支付、汇款或退款操作，没有改变余额、订单确认、权限或计费。

验证：前端完整单元 98 文件、1095 项通过、4 项既有跳过；生产构建通过，保留既有大包提示。扩展 `npm run test:browser:billing-layout`，除既有账务回归外，覆盖多页记录、末页范围与禁用状态、键盘翻页、空记录、左右布局、帮助入口、调用链接及跨账号入口。中/英/阿/韩 × 1920 浅色/390 深色共 8 组最终回归全部通过，结果与截图见 `tmp/billing-footer-browser.log` 和 `web/test-results/billing-layout/footer-*.png`；单元及构建日志为 `tmp/billing-footer-unit.log`、`tmp/billing-footer-build.log`。已查看中文桌面、中文深色手机及阿语深色手机的本轮截图。`go build -tags frontend ./...` 与 `go vet ./...` 最终通过。本轮未修改 Go 逻辑，未重跑全量 Go 测试；工作区并行 Gemini 变更不属于本次页面调整。

运行边界：3008 仍由 `tmp/starhub-channel-model-fix.exe` 原进程提供，未重启；已重新生成 `web/dist`，内嵌资源需更新程序并重启才能在该端口生效。本轮只提交相关前端与交接文档，工作区并行 Gemini 修改保留。


## 十七、账号资料页结构与高度对齐 aa4（2026-12-01）

用户指定 `/console/account?tab=profile`，对照上级目录 `MyAPIs-Demo.html` 和 `aa3.png` / `aa4.png` 红框，要求对齐高度。原页面仅有窄版标题、独立页签和四字段卡片，与参考图的账号头部、逐行资料及右侧摘要结构不同。本轮按参考结构组织页面，并以真实账号接口数据填充。

| 任务 | 内容 | 状态 |
|---|---|---|
| AC01 | 对齐账号头部、逐行资料、右侧安全摘要与历史，调整桌面高度及手机布局，保留真实账号操作 | 已完成 |

- 页面与已对齐的工作台内容保持 1524px 最大宽度、桌面 32px 内边距和 80px 底部留白；账号头部增加 112px 背景、重叠头像、当前账号名、真实状态与角色、用户标识、注册时间和登录安全入口，页签收纳在头部底边。
- 资料区改为七行：用户标识、用户名、手机号、资料邮箱、身份、状态、注册时间。桌面标签列为 140px，资料卡最小高度 580px，与参考图的资料区比例接近；右侧为 360px 摘要列，两列顶部对齐。最小高度不限制真实内容增高，不裁剪错误提示或多语言文本。手机改为单列，标签列为 80px，取消资料卡最小高度，右侧内容顺序放到下方。
- 右侧提供登录密码、手机号、资料邮箱的安全设置入口，以及实际活跃会话数量与设备入口，下方展示当前账号最近安全历史。仅复用已验证的会话、资料和安全历史接口，手机号复用原安全页相同会话范围的查询缓存，并校验返回账号；资料邮箱保持脱敏。未实现的邮箱登录、手机号换绑及完整安全完成度不使用 Demo 数据替代，不展示演示的“3/3”或其他虚构指标。
- 原安全表单和设备管理保留单一实例，页签继续保留查询参数、密码校验、注销与退出入口及错误恢复逻辑；最近安全历史移入共用侧栏，不重复渲染 ID 或历史条目。数据读取失败时隐藏旧值并显示未确认，跨账号手机号不展示。数字、联系方式与阿语布局分别处理方向，翻页以外的侧栏导航箭头也随 RTL 镜像。

验证：完整前端单元 98 文件、1095 项通过、4 项既有跳过，生产构建通过，保留既有大包提示。新增 `npm run test:browser:account-layout`，中/英/阿/韩 × 1920 浅色/390 深色共 8 组浏览器回归覆盖桌面资料卡高度、左右列顶部对齐、手机自然展开、无整页横向溢出、七字段真实资料、标识复制与键盘操作、安全表单开启/取消、设备入口、页签参数保留、资料/历史读取失败、跨账号手机号拒绝、会话失败与空历史，以及严重/致命无障碍问题。接口全部使用隔离桩，未修改真实资料、密码、手机号或设备。已查看本轮中文桌面、中文深色手机和阿语深色手机截图；日志为 `tmp/account-profile-layout-{unit,build,browser}.log`，截图为 `web/test-results/account-layout/`。`go build -tags frontend ./...` 与 `go vet ./...` 通过，本轮未修改 Go 逻辑、未重跑全量 Go 测试。

运行边界：3008 仍使用 `tmp/starhub-channel-model-fix.exe` 原内嵌资源进程，未重启。前端资源已重新构建，需要更新并重启该程序才能在该端口生效。并行 Gemini / README 等修改保留，不纳入本次前端提交。

## 十八、账号页高度与注销页签对齐 aa5～aa8（2026-12-01）

用户指定账号中心，对照上级目录 `MyAPIs-Demo.html`、`aa5.png` / `aa6.png` / `aa7.png` 的红框，要求对齐高度，并移除 aa7 黄框中的注销区域，按 aa8 展示独立注销页面。本轮在 main 上实现；本节补充第十七节，桌面资料卡不再只保持 580px 最小高度，而是与安全、设备页一起按右侧栏高度展开。

| 任务 | 内容 | 状态 |
|---|---|---|
| AC02 | 对齐资料、安全、设备页桌面卡片底部，移除安全页注销区域，增加独立注销页签及真实条件预览 | 已完成 |

- 工作区使用同一网格行，当前资料、安全或设备卡片填满左列，与右侧安全摘要及历史列的底部对齐；设备操作保留在卡片底部。真实内容增多时自然增高，不固定裁剪。1100px 以下恢复自然单列布局，手机不强行拉高卡片。
- 删除安全页底部的注销说明与申请按钮及其旧样式，账号头部新增“注销账号”页签，地址为 `/console/account?tab=close`。页签继续保留已有查询参数，窄屏单行横向滚动，键盘导航与阿语方向保持可用；其他三个页签保留原组件实例和表单行为。
- 新增独立注销条件预览卡，按 aa8 使用警示标题、余额行和条件提示，右侧继续复用真实安全摘要及历史。注销卡保持内容自然高度，不拉伸为整列。页面读取受当前账号约束的原 `/api/user/deactivation-state`，钱包金额与 API 可用/预扣分别显示，保持纳美元精度；不套用 Demo 的余额、联系方式、安全完成度或模拟注销行为。
- 余额、在途预扣、未完成订单、最后一个有效 Root 等阻止原因使用原服务端状态。条件不支持、跨账号或读取失败时禁止继续；读取失败隐藏旧金额。满足条件时“继续注销”只打开原确认窗口，仍由原流程处理小额余额确认、修订校验、幂等操作及收据恢复，不新增注销写接口，不自动提交。

验证：完整前端单元 98 文件、1095 项通过、4 项既有跳过；生产构建通过，保留既有大包提示。中/英/阿/韩 × 1920 浅色/390 深色的账号布局及无障碍回归覆盖三个页签的桌面底部对齐、注销卡自然高度、窄屏无横向溢出、键盘切换、查询参数保留、余额阻止、跨账号及不支持状态拒绝、小额 1 纳美元展示与原确认窗口、未勾选清零确认时禁止提交，以及既有资料/设备/历史错误恢复。补充检查 API 资金仅 1 纳美元仍禁止注销、可注销状态重新读取失败后清除旧金额和继续入口；所有接口使用隔离桩，测试不提交真实注销、资料修改或设备操作。旧路由中/英/阿/韩四组回归通过。已实际查看本轮中文桌面资料、安全、设备、注销页及中文/阿语深色手机截图；证据为 `web/test-results/account-layout/`，日志为 `tmp/account-height-tabs-{unit,build,browser,routes,go-build,vet}.log`。`go build -tags frontend ./...` 与 `go vet ./...` 通过，本轮未修改 Go 代码，未重跑全量 Go 测试。

运行边界：3008 仍由 `tmp/starhub-channel-model-fix.exe` 原内嵌资源进程提供，未重启；已重新生成 `web/dist`，需更新内嵌程序并重启才能在该端口生效。本轮仅提交相关前端、浏览器回归及交接文档，并行 Gemini / README 等更改保持原状。

## 十九、注销页高度对齐 aa9（2026-12-01）

用户指定 `/console/account?tab=close`，参考上级目录 `MyAPIs-Demo.html` 和 `aa9.png` 红框，要求注销卡片底部对齐。第十八节原实现让注销卡保持内容高度，导致左侧底部留空；本轮按用户最新要求，注销卡片与其他账号页签一起填满桌面左列，与右侧安全摘要及历史列的底部对齐。本节替代第十八节中“注销卡保持内容自然高度，不拉伸为整列”的桌面布局约定。

| 任务 | 内容 | 状态 |
|---|---|---|
| AC03 | 桌面注销卡片与右侧历史卡底部对齐，窄屏保持自然内容高度 | 已完成 |

仅在现有纵向弹性容器中让注销卡片填满剩余高度，不设置固定像素高度，不裁剪提示或更改余额、注销条件、确认流程。1100px 以下工作区仍按内容自然排布，右侧栏目位于注销卡下方。

验证：更新原账号布局浏览器回归，将桌面注销卡短于右栏的检查改为上下边缘对齐、底部误差不超过 1px，窄屏检查侧栏位于注销卡之后。中/英/阿/韩 × 1920 浅色/390 深色共 8 组布局、键盘、无横向溢出、严重/致命无障碍及原注销条件回归通过；实际查看本轮中文桌面和深色手机截图。前端生产构建及 `go build -tags frontend ./...` 通过，保留既有大包提示。本轮仅改样式及布局断言，未重复运行上一轮已通过的完整单元、Go vet 或全量 Go 测试。日志为 `tmp/account-closure-height-{browser,build,go-build}.log`，截图为 `web/test-results/account-layout/closure-*.png`。

本轮未重启 3008；已生成新的前端资源，内嵌资源服务需要重新构建并重启后生效。工作区并行 Gemini / README 更改保留，不纳入本轮提交。

## 二十、模型广场卡片页对齐 mm2（2026-12-01）

用户指定 `/models?view=cards`，对照上级目录 `MyAPIs-Demo.html`、`mm1.png` 与 `mm2.png` 红框。本轮将原大标题、独立厂商导航、分散工具栏和简略价格卡，调整为参考图的紧凑标题、组合筛选、分组说明及分层价格卡，继续只使用后端模型与当前账号报价。

| 任务 | 内容 | 状态 |
|---|---|---|
| MC01 | 对齐模型广场标题、组合筛选、报价分组栏、排序视图、缓存价格说明及三列模型卡 | 已完成 |

- 页面改为白色内容背景，最大外框 1344px、32px 内边距，标题为“模型广场”，右侧显示后端目录数量和创建访问密钥入口。手机标题与操作分两行。搜索、计费方式、用途、更多筛选位于同一面板，厂商列表放到面板底部；桌面三列卡片，手机自然单列，厂商条在窄屏内横向滚动。
- “计费方式”使用原后端 `modes` 筛选，支持按词元、按次与条件计价；用途、厂商、搜索、可用性和排序仍使用服务端筛选。视图与筛选继续保留 URL、额外查询参数、分页复位和原详情返回地址。排序与卡片/列表图标独立放在结果行。
- 分组栏展示原接口返回的当前报价分组及倍率已包含的说明。当前接口按登录身份解析分组，不支持在广场任意切换账号分组，因此此处为只读展示，不设置无法生效的 Pro 等演示选项，也不改变密钥分组或价格计算。
- 卡片增加真实简介、上下文与能力标签，价格区改为有边框的官方参考/平台报价对照。仅卡片启用扩展价格布局，其他使用同一价格摘要的页面保持原样。配置过的缓存命中/缓存写入单独成行并使用浅青底色，平台报价列突出，单位放到表格底部，参考依据可展开；保留非词元计费、报价不可用、时间报价说明、真实零值及缺失值的区别，不把未配置价格视作免费，不推算不同计费方式的折扣。
- 卡片底部展示当前分组实际可用性和质量详情入口，继续保留精确模型标识复制、整卡详情导航和原接入入口，不将渠道可用性描述成近 15 分钟健康监控或填入 Demo 的 99.91% 成功率。只有后端确实返回 `myapis-auto` 时，才将该条目显示为跨列智能路由横条；没有该模型时不补造条目或计入数量。排行榜与分页继续使用原接口。

验证：完整前端单元 98 文件、1097 项通过、4 项既有跳过，新增缓存零价/缺失价与后端智能路由条目约束测试。新增 `npm run test:browser:models-layout`，中/英/阿/韩 × 1920 浅色/390 深色共 8 组回归覆盖筛选面板/分组/结果顺序、桌面三列、窄屏无横向溢出、价格零值与缺失值、按次模型不显示词元表、键盘复制精确标识、展开价格依据不触发整卡导航、卡片/列表切换、计费方式/用途/厂商/可用性/排序的后端参数、查询参数保留、空结果清除及加载失败隐藏旧卡片后重试，并检查严重/致命无障碍问题。测试全部使用独立浏览器上下文和隔离接口桩，无真实密钥或模型写操作。已实际查看中文桌面和深色手机截图，生产构建、`go build -tags frontend ./...` 与 `go vet ./...` 通过，保留既有大包提示。本轮未修改 Go 逻辑，未运行全量 Go 测试。截图为 `web/test-results/models-layout/`，日志为 `tmp/models-mm2-{unit,build,browser,go-build,vet}.log`。

运行边界：已重新生成 `web/dist`，本轮未重启 3008；内嵌资源服务需重新构建并重启后生效。本地提交仅包含本轮前端、验证与交接文档。

## 二十一、服务状态页对齐 ss2（2026-12-01）

用户指定 `/status`，对照上级目录 `MyAPIs-Demo.html`、`ss1.png` 和 `ss2.png` 红框。原页面直接以状态告示开头，缺少独立页头、状态数量、筛选工具栏及紧凑列表；本轮按参考结构调整，并保留原匿名公开资源统计口径。

| 任务 | 内容 | 状态 |
|---|---|---|
| ST01 | 对齐服务状态页头、范围栏、状态数量、公告、筛选与每日历史列表，支持 30/90 天切换 | 已完成 |

- 页面改为白色内容区、1344px 最大外框、桌面 32px 内边距和 80px 底部留白。顶部增加服务运行概览、服务状态标题、说明、真实请求来源与 UTC 更新时间；下方使用统计范围栏、状态汇总、可展开规则、最新事件、每日历史的顺序。
- 汇总按原接口的模型状态展示正常、异常、暂无样本、资源不可用四类数量，整体告示继续受公告与指标读取状态共同约束，未确认时不能显示健康。当前接口对所有访客提供相同公开投影，不支持个人分组或任意切换分组，因此范围栏明确显示“公开资源”，不复制 Demo 的 Pro 选项，也不使用登录账号私有质量接口。
- 新增模型标识/厂商搜索、有样本/无样本范围、全部/异常/待确认过滤；这些操作仅筛选已公开数据，不改变后台范围。因状态接口不提供模型能力分类，使用真实样本范围而不猜测模型类型。保留空结果清除、指标错误重试与独立公告错误恢复。
- 历史默认 30 天，可切换原接口提供的 90 天，日期和每日表格同步。期间成功率按成功请求总量除以请求总量计算，不平均每日百分比；日计数验证为安全整数，并使用 BigInt 累加，无法可靠计算时保持未确认。零成功率仍为 0%，无样本仍为 —。今日数据可能尚未完整，不补造小时趋势。
- 模型列表按真实厂商归组，展示厂商图标，组内卡片连接为紧凑行，顶部内联真实近 24 小时状态、请求成功率与平均响应耗时，下方为每日色条、日期、期间成功率及可键盘展开的每日明细。保留既有色条分类，不套用 Demo 的 99.9% 阈值、50 样本门槛、15 分钟状态或首词 P95。窄屏自动换行，阿语内容镜像但历史时间轴保持从左到右。

验证：完整前端单元 99 文件、1105 项通过、4 项既有跳过，新增 8 项期间成功率测试，覆盖请求量加权、无样本与零成功、大整数累计及不安全计数拒绝。新增 `npm run test:browser:status-layout`，中/英/阿/韩 × 1920 浅色/390 深色共 8 组回归通过，覆盖页面区域顺序、四类数量、30/90 天色条与表格同步、加权成功率、键盘展开明细、搜索与范围/状态筛选、清除空结果、指标失败隐藏旧卡与计数、公告失败阻止健康结论、空目录、无横向溢出及严重/致命无障碍检查。接口全部使用隔离桩，不执行真实写操作；已实际查看本轮中文桌面、中文及阿语深色手机截图。生产构建、`go build -tags frontend ./...` 和 `go vet ./...` 通过，保留既有大包提示。本轮未修改 Go 逻辑，未运行全量 Go 测试。

原真实后端浏览器测试同步默认 30 天断言，并更新测试准备：先创建仅测试账号可见的私有分组再放入私有模型；上游错误允许当前网关的 500/502 服务端错误归一化，并验证测试上游确实收到失败请求。全部使用独立临时数据库与本地模拟上游，最终真实后端回归通过：成功/失败日志驱动状态，信息公告不制造故障、严重公告影响汇总，已关闭资源保持不可用，私有模型不公开，加载/失败/畸形响应不恢复虚假健康状态并支持重试；中/英/阿 × 浅色/深色 × 1440px/320px 共 12 组键盘每日表格、滚动、无横向溢出及无障碍检查通过，无浏览器异常。

截图为 `web/test-results/status-layout/`，日志为 `tmp/status-ss2-{unit,build,browser,integration,go-build,vet}.log`。本轮已重新生成 `web/dist`，未重启 3008；内嵌资源服务需要重新构建并重启后生效。


## 二十二、运营看板对齐 yy2（2026-12-02）

用户指定 `/console/system`，对照上级目录 `MyAPIs-Demo.html`、`yy1.png` 与 `yy2.png` 红框。原页面将账号经营表单、周期汇总、累计运行指标和实例启动以来的分类表纵向堆叠，缺少参考页的七项指标、趋势与三列分类卡。本轮按参考结构实现，使用平台真实数据。

| 任务 | 内容 | 状态 |
|---|---|---|
| OPS01 | 对齐运营看板页头、七项指标、服务分组堆叠趋势及三列分类卡，补齐真实后端汇总与回归 | 已完成 |

- 内容容器最大宽度调整为 1524px，桌面 32px 内边距、80px 底部留白，仅作用于运营看板。顶部为经营范围、真实管理角色、页头说明和刷新/周期工具栏；桌面七张紧凑指标卡同排，窄屏自动换行。支持今天、近 7 天、近 30 天与原自定义日期，五分钟自动刷新及手动刷新。
- 七项指标为充值金额、消耗金额、调用次数、客户最终成功率、活跃账号、新注册账号、付费账号。所选周期的调用次数和成功率改为与经营统计一致的账号调用范围，避免将累计指标误认为选定周期指标。消耗账号数量仍保留在页脚说明。充值及真实付费人数无法由模拟支付核验，保持 —，并提供明确说明，不复制 Demo 数值或演示权限切换器。
- 原 `/api/business-report` 在既有管理鉴权、31 天窗口及同一数据库事务内增加调用结果、UTC 每日 × 历史服务分组金额、历史厂商/调用类型/模型汇总。只统计 `user_id > 0` 的保留账号调用，包含已收费失败、取消与历史未知状态，排除无账号探测。新注册继续按注册时间；活跃继续按有调用记录；排名继续按实际扣费。原字段及前 20 消耗账号保持兼容。
- 金额在 Go 使用任意精度整数、接口使用纳美元字符串，前端排序、占比、其他项合并和表格使用 BigInt。图表坐标使用可视化数值，提示与可键盘展开的数据表保留九位精确金额；小额不会误显示为零。每个汇总维度与趋势必须与总金额一致，响应窗口或字段错误会显示不可用，不能渲染旧数据。分类键数量设置上限，超限整体报错，不静默截断。
- 消耗趋势为每日分组堆叠柱状图，补齐日期空档但不伪造消费；三列卡为服务分组、厂商、调用类型，前五项之外合并为真实“其他 N 项”。历史缺失维持“未知”，不使用当前目录补写历史。下方保留前 20 账号及前 10 有实际扣费的模型排名；账号可进入真实账号详情。原累计总请求/成功率、当前启用账号/渠道及实例启动以来分类放入“平台运行统计（累计 / 当前快照）”折叠区，明确与经营周期的口径差异。

验证：完整前端单元 100 文件、1109 项通过、4 项既有跳过，新增金额大于 2^53、未知维度与其他项区分、完整金额合并、补齐日期、范围/字段/总额拒绝及空结果测试。经营接口专项 `go test ./controller -run 'TestBusiness(Report|Dashboard)' -count=1` 通过，覆盖原权限与定义，以及跨账号汇总、UTC 左闭右开、无账号探测排除、大于 2^53 的纳美元及余数、失败/取消、未知历史维度、空窗口与各维度总额一致。

`npm run test:browser:analytics` 已改为启动独立临时 Vite 服务并使用隔离接口桩，四语 × 1920 浅色/390 深色共 8 组布局与无障碍检查、合计 15 组检查通过，覆盖桌面七卡同排及三列分类、实际柱形、手机无横向溢出、阿语 RTL、键盘精确数据展开、加载中、1/7/30 天、无效日期不发请求、失败隐藏旧图及指标、重试、零调用成功率 —、全失败成功率 0% 及原累计运行指标，并验证特殊历史标识 `__proto__` 按普通文本展示。没有真实账号或支付写入，所有请求均为 GET。已实际查看本轮中文桌面、中文及阿语深色手机截图。生产构建、`go build -tags frontend ./...`、`go vet ./...` 通过，保留既有大包提示。

Go 全量结果：本轮执行 `go test ./...`，31 个顶层失败项名称与已有 `tmp/migration-final-go-test-comparison.json` 基线完全一致，没有新增失败项；既有 `TestBytePlusVideoConnectivityWithoutCapabilities` 空数据库指针崩溃仍存在。对比结果为 `tmp/operations-go-test-comparison.json`。经营接口两个专项测试另行单独执行通过；未扩大本轮范围修改既有网关、计费或连通性失败。

截图位于 `web/test-results/admin-analytics/`；日志为 `tmp/operations-{unit,build,browser,go-targeted,go-build,vet,go-test}.log`。本轮重新生成 `web/dist`，未重启既有 3008 服务；需要使用本轮后端与新内嵌资源重新构建并重启后生效。本地提交包含本轮实现、测试和交接记录，不推送。


## 二十三、账号管理列表对齐 am2（2026-12-02）

用户文字沿用“运营看板 console/system”，但 `am1.png`、`am2.png` 红框均为账号管理列表，侧栏选中“账号管理”；按截图及上级目录 `MyAPIs-Demo.html` 对应页面实施 `/console/system/accounts`，不重复调整经营指标看板。

| 任务 | 内容 | 状态 |
|---|---|---|
| DIR01 | 对齐账号管理页头、搜索/状态筛选、十列紧凑表格与分页，补齐真实列表事实并保留管理入口 | 已完成 |

- 账号列表采用 1524px 最大外框、32px 桌面内边距和 80px 底部留白；顶部为经营范围、真实管理员角色、账号管理标题与真实数量说明，移除原“用户列表”重复标题、大间距表头和逐行操作按钮。参考页的演示控制、示例账号与角色切换器不复制到真实系统。
- 列顺序对齐为用户名、用户标识、手机号、邮箱、余额、本月消耗、密钥数、状态、最近调用、注册时间。标识使用实际数字 ID（如 #7），不伪造 `usr_` 编号；当前登录账号增加徽标，不将其他真实账号标为目录示例。余额用两位美元展示并可查看九位精确金额，负余额明确标红，正负微小金额不会误显示为零。
- 搜索支持用户名、已脱敏手机号尾号和数字用户标识，结合正常/已停用状态筛选。状态只对应当前后端的启用/停用，不伪造拒付冻结或已注销分类。每页 20 个，筛选后返回首页，数据数量减少时限制有效页码；无匹配可清除筛选。手机表格只在自身区域横向滚动，阿语镜像但金额、ID、日期与分页数字保持正确阅读方向。
- 原 `GET /api/user` 默认投影保持兼容，新增 `?directory=1` 管理投影，增加 `directory` 子对象：服务端脱敏手机号、UTC 当月实际扣费、当前保留密钥数量、保留调用的最近完成时间以及统计起止。新增字段不加入个人资料或普通列表投影。管理投影再次核验 Admin/Root，并设置 private/no-store；普通用户及财务角色不可读取。
- 新投影批量读取手机号、分用户密钥数、最近调用及当月扣费，不逐账号请求。手机号只返回既有脱敏形式；不返回号码明文、密码或密钥。当前保留密钥数包含停用和过期密钥，已删除密钥不计入；当月消费包含已扣费失败/取消，按 UTC 月初至读取时刻左闭右开，金额使用任意精度纳美元。没有保留记录的最近调用显示 —，未提供目录字段的旧响应也保持 —，不把缺失字段当作零。
- 点击整行或可键盘操作的用户名进入原账号详情。Root 的手动加款/扣回与管理员的停用/恢复转入详情，沿用原确认、余额比较、审计与不确定结果恢复流程；不在行点击时产生写入。余额变更仍刷新用户查询。列表缓存按已确认会话身份及投影划分，避免会话或管理权限变化时展示上一身份的目录。

验证：完整前端单元仍为 100 文件、1109 项通过、4 项既有跳过。新增 `npm run test:browser:accounts-layout`：中/英/阿/韩 × 1920 浅色/390 深色 8 组布局及无障碍检查、合计 15 组检查通过，覆盖十列与当前账号标记、金额精度/微小负余额、目录字段缺失、搜索尾号与 ID、状态过滤、20 条分页与筛选复位、键盘详情、正确目标的加款入口、取消无写入、停用/恢复的精确请求、空数据、读取失败隐藏旧表后重试，以及 Admin 不显示 Root 加款操作。接口使用隔离桩；已实际查看中文桌面、中文及阿语深色手机截图。

后端 `go test ./controller -run 'TestAdminDirectory|TestListUsersHidesPasswords' -count=1` 通过，覆盖新投影权限、private/no-store、脱敏和敏感数据排除、旧投影兼容、当前保留密钥计数、零历史、UTC 月份及结束边界、大于 2^53 的纳美元和余数、跨账号失败/取消扣费、不归属账号的探测排除。完整 `go test ./...` 仍为与上一轮同名的 31 项既有失败，无新增失败；对比见 `tmp/accounts-am2-go-test-comparison.json`。

原管理读取失败回归（账号、审计、兑换码）3 组通过，经营看板 15 组回归通过。原加款错误浏览器检查调整为先进入账号详情，再打开原加款窗口；失败后刷新恢复并使用同一操作重试通过。较早的真实密钥回归同步兑换码折叠入口、密钥更多菜单及账号详情操作路径，最终独立临时数据库/本地模拟上游回归 10 项全部通过：真实员工初始化、纳美元兑换、密钥解锁及刷新隐藏、区域日额度创建、月额度修改与历史、中文/阿语手机详情、钱包与模拟资金隔离、账号详情内真实 1 纳美元加款及精确 CSV 导出、财务余额投影和退出失效。测试无浏览器异常，临时服务与数据库已清理，未操作真实账号。

截图位于 `web/test-results/accounts-layout/`；日志为 `tmp/accounts-am2-{unit,build,browser,read-errors,analytics,grant,key-quota,go-targeted,go-build,vet,go-test}.log`。生产构建、`go build -tags frontend ./...` 与 `go vet ./...` 最终通过，保留既有前端大包提示。没有重启既有 3008 服务，需要更新本轮后端与内嵌前端后重启生效；提交仅在本地 main，不推送。


## 二十四、账户详情对齐 am4（2026-12-02）

用户指定 `/console/system/accounts?user=1`，对照 `am3.png` 当前弹窗与 `am4.png` 参考详情页，以及上级目录 `MyAPIs-Demo.html` 的账户详情结构。本轮将详情从居中弹窗改为工作台内的独立页面，兼容原 `?user=` 入口，覆盖上一节“详情窗口”的布局约定。

| 任务 | 内容 | 状态 |
|---|---|---|
| DIR02 | 账户详情改为完整页面，对齐账号操作、基本信息/并发卡与五个活动页签，保留原管理功能和真实范围 | 已完成 |

- 沿用账号管理的宽容器与真实角色范围栏，顶部增加返回账号管理、用户名/状态、实际数字用户 ID、UTC 注册日期及右侧禁用/启用、Root 手动加款/扣回。原详情弹窗移除，余额调整仍使用原确认窗口。基本信息为两列六项：脱敏手机/邮箱、余额/本月消耗、密钥数/最近调用；右侧并发卡与其顶部对齐。手机改为纵向卡片，表格及页签仅在各自区域横向滚动。
- 并发卡读取中间件当前统一的每账号并发限制，0 明确显示不限；原系统没有单账号并发配置或保存接口，因此显示真实值和统一配置只读说明，不复制 Demo 固定 50、假输入框或保存按钮。本轮未修改网关限流策略。
- 下方为访问密钥、调用明细、账本流水、支付订单、登录会话，支持 URL `detail_tab` 与 `activity_page`，默认密钥，每页 20 条。密钥列表按参考列展示名称、真实数字密钥标识、分组、累计实际用量、状态与启停。只展示标识，不展示、解密或复制密钥秘密；启停继续调用原管理 API，不改变额度或授权范围。
- 新增只读管理接口 `GET /api/user/{id}/activity`，在 AdminAuth 外再次检查管理角色，校验目标账号、页签、页码，固定最多 20 条。所有数据库查询在服务端固定目标 `user_id` 并使用明确字段投影，返回目标、页签、分页和真实并发口径；不取回全平台数据再由浏览器过滤。密钥、调用和订单供 Admin/Root，统一 API 账本与登录会话仅限 Root。会话只读当前实例保留的活跃记录，不提供会话令牌或代替其他用户执行退出。订单保留模拟/来源未核验说明，不视为真实收款。
- 前端按操作者会话、目标账号、页签和页码隔离缓存，并核验返回目标、行归属、分页、金额字符串及只读并发口径；错误或跨账号响应隐藏旧行，不用空列表或零值掩盖异常。金额在接口与前端保留纳美元字符串，展示与精度校验不经过浮点货币换算。切换账号重置密钥操作状态，账号操作错误只显示在对应目标下。
- 账号列表保持挂载并在详情期间隐藏，返回后保留搜索、状态筛选与分页，焦点返回原用户名；若该账号已不匹配筛选，回到搜索框。打开新账号重置详情页签与页码，缺失/非法账号展示独立错误与返回入口，不意外显示操作者的记录。旧分组、角色、完整 UTC 注册时间、累计消费、邀请码/邀请人与财务角色管理保留于“更多账号信息与权限”。

验证：完整前端单元 101 文件、1112 项通过、4 项既有跳过，新增精确纳美元/不限并发、响应归属与页码/页签一致性、错误金额拒绝和空结果测试。`go test ./controller -run 'TestAdminAccountActivity|TestAdminDirectory' -count=1` 通过，新增五类活动目标隔离、密钥/会话秘密不返回、订单大整数精度、分页空结果、并发真实值/private/no-store、Admin 与 Root 分区权限、无效页签/页码/账号检查。完整 `go test ./...` 仍为同名 31 项既有失败，无新增，见 `tmp/account-detail-am4-go-test-comparison.json`。

新增 `npm run test:browser:account-detail`，中/英/阿/韩 × 1920 浅色/390 深色共 8 组布局与严重/致命无障碍检查，合计 18 项检查通过，覆盖完整页面无弹窗、桌面两卡、真实只读并发、密钥状态精确请求、服务端分页、五页签切换/分页复位、加载失败隐藏旧行与重试、跨账号响应拒绝、不限与空数据、余额窗口正确目标和取消无写入、刷新保留目标、返回原行焦点、新目标请求、Admin 不显示 Root 入口/禁区不发请求及未知账号。原账号列表 15 项回归同步页面模式，增加返回后搜索保留检查并通过。原加款失败后的刷新恢复与同一操作重试检查通过；资金确认和审计流程未重写。本轮浏览器均使用隔离接口桩，无真实账号或支付写入。已实际查看中文桌面、中文与阿语深色手机截图。

本轮生产构建、`go build -tags frontend ./...` 与 `go vet ./...` 最终通过，保留既有大包提示。截图为 `web/test-results/account-detail/`；日志为 `tmp/account-detail-am4-{unit,build,browser,directory,grant,go-targeted,go-build,vet,go-test}.log`。本轮未重复执行上一轮完整真实密钥/钱包 10 项长回归，其历史结果见第二十三节；本轮新增接口隔离测试和加款恢复检查是本次证据。没有重启 3008，需更新新后端及内嵌前端后重启生效；仅提交本地 main，不推送。

## 二十五、账户详情五页签对齐 am6～am10（2026-12-02）

用户对照 `am5.png` 当前详情下半屏，要求对齐 `am6.png` 访问密钥、`am7.png` 调用明细、`am8.png` 账本流水、`am9.png` 支付订单和 `am10.png` 登录会话。本轮已核对上级目录 `MyAPIs-Demo.html` 的对应结构，在原完整详情页内补齐五个分区。

| 任务 | 内容 | 状态 |
|---|---|---|
| DIR03 | 五页签表格、筛选、详情、对账跳转和登录会话操作对齐，保留真实目标与金额口径 | 已完成 |

- 访问密钥保留六列与真实启停，金额右对齐，补齐分组样式；不展示密钥秘密的说明移入卡片底部。单页无需翻页时隐藏分页栏；超出一页或直达后续页时保留分页与返回能力，不伪造示例密钥或条数。
- 调用明细增加整行搜索及三列日期/状态筛选，下方按时间、追踪标识、密钥、模型、状态、费用、操作排列，模型沿用站内厂商标记，错误显示实际错误码。追踪标识和查看详情打开同一元数据窗口，保留请求/实际模型、精确费用、原始整数字符串词元数、耗时、协议、历史分组与 HTTP 状态，不读取正文、密钥或内部计费证据。未测量耗时显示未知。
- 日期筛选按当前系统 UTC 日历，开始和结束日均包含；不会复制 Demo 的迪拜时区文案。搜索、日期、状态与页码通过 `activity_*` 参数保留，缓存包含全部筛选条件；变更条件复位页码，跨页签和跨目标清理无关条件，非法日期禁止加载旧数据。连续编辑从最新已提交 URL 合并，避免尚未渲染时后一个输入覆盖前一个日期。
- 账本采用时间、类型、说明、金额、余额五列；仍是统一 API 纳美元账本，可用余额变化与实际消费变化不混同，预留/释放不冒充扣费/退款。通过类型按钮打开精确条目详情，保留序号、操作标识、原因、消费变化和变更后余额；极小非零金额不显示为零。筛选使用真实账本操作标识，未将独立模拟支付订单假关联到 API 账本。
- 支付订单使用日期/订单号筛选与订单号、时间、金额、状态四列，状态翻译并保留每笔模拟/来源未核验标识及整体口径说明。读取接口不借机修改订单状态，不把“已支付”的模拟状态当作真实收入。
- 流水与订单的“查看此账号对账”进入现有财务历史区域，传入目标账号并使用选定结束日定位单日对账；目标账号和 UTC 起止日期均有浏览器断言，避免进入后误查操作者自己的账本。原对账接口、31 天上限和时区口径不变。
- 登录会话按设备、IP、位置、最近活跃、操作排列，视觉隐藏表头但保留辅助技术标题。原后端没有地理位置采集，位置显示 —，不补造城市。新增 Root 确认下线窗口与受审计路由 `POST /api/user/{id}/sessions/{session}/terminate`，服务端原子核验目标账号和活跃会话，只撤销当前实例所选会话。管理标识为带用途前缀的会话摘要，不是登录令牌，也不能用于认证；响应、截图和审计路径不携带会话秘密。非 Root、跨账号、无效标识、已撤销会话均拒绝；撤销自己的当前会话会退出登录。此项覆盖上一节会话完全只读的旧边界，未改变其他实例的会话或网关并发策略。
- 新筛选在数据库固定目标之后应用，计数与分页使用同一条件；搜索参数化，转义 `%`、`_` 和转义字符，支持真实请求号、历史密钥名、模型和错误码。新增元数据继续明确字段投影，精确金额与超大词元数保持字符串，前端拒绝错误类型。

本轮完整前端单元测试 101 文件、1114 项通过、4 项既有跳过；并行回归首轮有一项既有初始化测试超时，减少单元测试工作进程后全量通过，未放宽超时或修改该测试。详情浏览器 59 项、账号列表 15 项通过，覆盖中/英/阿/韩、1920 浅色与 390 深色、五页签实际截图与严重/致命无障碍检查、详情焦点返回、筛选合并/清空/刷新、服务端分页、精确金额/大整数、下线确认/取消及精确请求、非 Root 隔离、跨目标拒绝、错误重试和对账账号/日期带入。后端活动/目录/下线专项通过，新增 UTC 首尾秒边界、跨账号隔离、字面通配符、注入字符串、无效日期/状态/长度、会话权限/归属、撤销重放和撤销后认证失效检查。

本轮生产构建、`go build -tags frontend ./...` 与 `go vet ./...` 通过。完整 `go test ./...` 与上一轮同名 31 项既有失败，无新增或减少，见 `tmp/account-detail-am10-go-test-comparison.json`。截图为 `web/test-results/account-detail/`，日志为 `tmp/account-detail-am10-{unit,build,browser,directory,go-targeted,go-build,vet,go-test}.log`。浏览器使用隔离接口桩，Go 使用临时测试数据库和会话，不操作真实账号；没有重启既有 3008，更新后端和内嵌前端后需重启生效。仅提交本地 main，不推送。

## 二十六、账务对账页对齐 ab2（2026-12-02）

用户指定 `/console/system/finance`，对照 `ab1.png` 当前财务概览与 `ab2.png` 红框，以及上级目录 `MyAPIs-Demo.html`。本轮按参考组织为范围/角色栏、标题与刷新、账号/结束日期筛选、三张核对结果卡、14 天紧凑表格，原平台财务汇总和详细历史收进独立展开区域。

| 任务 | 内容 | 状态 |
|---|---|---|
| FIN01 | 对齐账务对账首页布局，保留真实纳美元、UTC/业务日边界、历史导出与权限 | 已完成 |

- 工作台面包屑和主标题改为账务对账，采用与账号管理一致的宽容器和透明范围栏。桌面三张结果卡同排，表格一日一行、金额右对齐、最新日期在前；手机卡片纵排，表格仅在自身区域横向滚动。中文、英文、阿语 RTL 和韩文均有对应新界面文案，数值日期不因 RTL 重新排列。
- 对账账号从实际管理目录选择；财务只读角色没有目录权限时使用明确的数字账号输入，不调用管理员目录。目录读取失败也保留明确账号输入。沿用 `account`、`date` 参数，刷新及账户详情跳转保留目标，不把目标无效时静默换成当前登录人。结束日期包含当日及之前 13 天，实际接口使用 UTC 开始包含、结束不包含的 14 天窗口，非法/未来日期禁止读取旧结果。
- 三卡分别展示结束日期的已保存核对结果、14 天待核验数量及其中差异/证据缺失数量、核对口径。刷新调用现有只读历史接口，更新时间明确称最近读取，不模拟“重新核算”或伪造手动核对时间。当前后端没有供此页面调用的重新计算接口，本轮不增加资金写入或重算动作。
- 日表使用真实可获得的八列：UTC 自然日、期末可用余额、已保存业务日的账本消费汇总、调用费用合计、资金入账、资金凭证差额、入账条目数、核对结果/详情。未复制 Demo 的演示余额、成功订单金额和调用/密钥数量；模拟订单不作为 API 资金或外部收款证明。极小非零金额保持可识别，悬停和详情保留完整 9 位小数。
- 余额来自 UTC 入账快照；消费和资金核对来自服务端保留的原始业务日修订，二者不混为同一时间口径。仅当已保存记录起止与该 UTC 日完全相同、报告不歧义、账本校验有效且核算版本支持时，才展示对应一致/差异结果。仅有同名日期但属于迪拜等其他时区的记录不会被并入 UTC 日；缺失、旧版本、未核验或证据不足均为待核验/证据不完整，不以零差额冒充一致。多修订选最新修订，冲突报告键保留未知。
- 逐日详情保留期初/期末可用、预留和累计消费、精确变动、入账截止、当前序号，以及与该 UTC 日相交的原业务日记录、版本、时区、核算序号和差额。明确已保存一致不代表迟到结算后仍然一致。管理员可返回目标账号账本；财务只读角色不提供无权进入的账号管理链接。
- 新查询按员工会话、目标账号和窗口隔离缓存，并校验返回归属、完整日期序列、时间戳范围、账本标志、金额字符串和业务日记录归属。异常或跨目标响应不展示旧表；金额计算与比较保持整数纳美元，不转浮点。原始历史、最多 31 天自定义范围、同筛选精确 CSV 导出和平台 7/30/90 天财务汇总保留于“更多历史与平台财务汇总”，展开时才加载。

验证：完整前端单元 102 文件、1120 项通过、4 项既有跳过。新增 6 项测试覆盖 14 天 UTC 包含边界、错误/未来日期、超大精确金额、错误归属/窗口/日期序列/时间戳/金额、不同业务日历拒绝混合、缺失核对、1 纳美元差异、旧版本/证据不足、最新修订与歧义报告。原大额财务汇总验证移至保留的汇总组件，未删除精度或未授权角色断言。

新增 `npm run test:browser:finance-layout`，18 项通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、三卡/14 行倒序/自身滚动、严重及致命无障碍问题为零、详情精确金额及焦点返回、账号/日期筛选与刷新保留、跨时区/无核对/缺失账本、接口异常/错误目标拒绝、原展开区和财务只读角色。整个浏览器检查无写入请求。账户详情原 59 项及原历史展开/同筛选导出/读取失败隐藏旧表 8 组回归通过，已实际查看中文桌面、中文和阿语深色手机截图。`go test ./controller ./model -run TestFinanceHistory -count=1` 通过，覆盖实际后端权限、只读余额边界、缺失历史、CSV 与窗口规则。

截图为 `web/test-results/finance-layout/`；日志为 `tmp/finance-ab2-{unit,projection,build,browser,account-detail,archive,go-targeted,go-build,vet}.log`。生产构建、`go build -tags frontend ./...` 与 `go vet ./...` 最终通过，保留既有大包提示；金额/权限与新投影专项另有 33 项通过。本轮未修改 Go 逻辑，未重复上一节的全量 Go 测试；上一轮同名 31 项既有失败只作为历史基线，不当作本轮结果。浏览器使用隔离接口桩，Go 专项使用临时数据库；未重启既有 3008，需更新内嵌前端后重启生效。本轮仅在本地 main 提交，不推送。

## 二十七、移除账务对账底部 ab3 红框区域（2026-12-02）

| 任务 | 内容 | 状态 |
|---|---|---|
| FIN02 | 从 `/console/system/finance` 移除表格下方说明和更多历史展开区 | 已完成 |

根据 `ab3.png` 红框，移除主表下方“核对金额仅取……”说明及“更多历史与平台财务汇总”展开区，不留下折叠标题或占位块。三张结果卡、筛选、主表及逐日详情保持原实现。本条覆盖上一节在该工作台页面底部保留展开区的安排；既有独立 `/finance` 页面继续提供历史、财务汇总和导出，工作台页不再渲染该展开区或加载其数据。

本轮财务布局 18 项四语双尺寸/无障碍检查通过，增加工作台页不存在这两个区域的断言；独立财务页历史与导出 8 组回归、金额/权限与投影专项 33 项、前端生产构建通过。已查看新中文桌面截图，主表下方区域移除。截图位于 `web/test-results/finance-layout/`，日志为 `tmp/finance-ab3-{build,unit,browser,archive}.log`。本轮仅调整前端呈现，未修改资金、权限或 Go 逻辑，未重复全量回归；上一节完整单元 1120 项及 Go 检查属于历史证据。未重启 3008，更新内嵌前端后需重启；仅本地 main 提交，不推送。

## 二十八、标准模型与价格对齐 bm2、bm3（2026-12-02）

用户要求将 `/console/system/models` 的 `bm1.png` 红框对齐上级目录 `MyAPIs-Demo.html` 及 `bm2.png`、`bm3.png`。已核对截图、参考 HTML 与当前元数据、真实定价、模型广场可用性和资源清单接口。

| 任务 | 内容 | 状态 |
|---|---|---|
| MD01 | 标准模型页头、搜索/类型筛选、八列表格、价格与投放信息、编辑入口和底部说明对齐 | 已完成 |

- 移除本页顶部重复的模型次级页签；保留其他管理页的次级导航。增加真实服务器配置范围栏，页头改为“标准模型与价格”、简短说明及右侧“新增标准模型”。原官方参考导入、刷新、计费配置、资源清单和独立演示入口收进“更多模型管理”，既有功能仍可访问。主区域拓宽至 1524px，桌面内边距 32px，手机 16px。
- 列表采用模型、类型、基准价、实例投放汇总、启用渠道/映射实例、官方参考、可用状态、操作八列。模型显示厂商标记、显示名称及原始 API 标识；新增紧凑搜索及类型筛选。类型只根据已有结构化能力标签分类，未知保持未标注；不按名字或 Demo 表推测。移除原列表 650px 内部纵向滚动限制，沿页面滚动，超出 20 条才展示原数量分页。手机表格仅在自身区域横向滚动。
- 平台基准价读取 `/api/option/pricing`，展示常规词元输入/输出、按请求价格或表达式计费，零价格保留为零，不以官方参考或 Demo 价格填补未知。价格链接进入原真实计费配置；最终费用仍由服务端分组、时段等规则决定，不将 Demo 的图片/秒/字符示例单价冒充当前计费能力。
- 可用分组、单个分组的最大启用渠道覆盖数及当前账号分组可用性来自现有模型广场接口。按每批 100 条读取完整分页目录，使用会话隔离及现有广场缓存失效前缀，避免每行发起模型详情请求。分页数量变化、重复模型、非法状态/计数或任一页失败时不发布部分结果；支持取消和重试。不把资源快照的 available 标记当作网关当前路由资格。
- 映射实例数单独读取资源清单及覆盖映射，包括已配置但不可用的实例。该数与最大启用渠道覆盖数属于不同口径，列名及底部说明明确区分，不承诺二者相等。分组只展示服务端实际返回的名称，不复制 Demo 的 Ultra/Pro 数量。当前后端没有独立模型“上架”字段及全模型启停接口，因此将 Demo 开关位置改为只读的真实“可用状态”，不把删除元数据或修改全部渠道包装成上架开关；调整资格仍进入原渠道与投放流程。
- 官方参考日期取已保存来源记录，要求 HTTPS 来源及有效日期；空记录显示未填写，已有但无法解析的记录保持未确认。不自动访问供应商网站或伪造核验日期。点击模型或参考信息进入原详情，保留上下文、能力、完整官方参考、标识迁移、编辑和删除。列表在详情期间保持挂载，返回后保留搜索、类型及分页。
- 新增、编辑、预览确认、删除及修订冲突保护继续使用原元数据接口；不改变计费或调用权限。刷新同时重新读取元数据、定价、资源清单及广场可用性。未授权会话不挂载该列表；读取失败隐藏对应旧缓存，显示错误与重试，不以空列表或零价格掩盖异常。

验证：完整前端单元 104 文件、1139 项通过、4 项既有跳过。新增 19 项覆盖结构化类型、未知类型、参考来源/日期、零平台价与官方价隔离、失败缓存隐藏、完整及空分页、特殊模型标识、重复/不完整/非法目录和分页总量变化。`node tests/standard-models-layout-browser.mjs` 18 项检查通过，包含中/英/阿/韩 × 1920 浅色/390 深色、八列表格及无自身纵向滚动、无页面水平溢出、严重/致命无障碍问题为零；手机横向滚动到编辑操作、取消焦点返回；搜索/类型/分页、新增/参考导入入口、模拟 409 后草稿保留、详情返回筛选保留、价格/资源/资格读取异常、元数据错误禁写和空目录。浏览器使用隔离接口桩，仅模拟元数据 409 请求，不写真实账号、价格或渠道。

已实际查看中文桌面、阿语深色手机及手机右侧操作截图。截图位于 `web/test-results/standard-models-layout/`；日志为 `tmp/standard-models-bm3-{unit,build,browser,go-build,vet}.log`。生产构建、`go build -tags frontend ./...` 和 `go vet ./...` 通过，保留既有大包提示。本轮未修改 Go 逻辑，未重跑完整 Go 测试；既有 31 项失败只作为前文历史记录，不当作本轮验证。未重启现有 3008；更新内嵌前端后需重启生效，仅本地 main 提交，不推送。

## 二十九、服务分组对齐 ff2（2026-12-02）

用户要求将 `/console/system/groups` 的 `ff1.png` 红框对齐上级目录 `MyAPIs-Demo.html` 与 `ff2.png`。已核对参考页面、当前分组元数据/倍率、公开目标、网关模型覆盖及匿名状态页范围。

| 任务 | 内容 | 状态 |
|---|---|---|
| SG01 | 服务分组页头、十列表格、只读统计、确认启停及原管理入口整合 | 已完成 |

- 主区域统一为 1524px 宽容器，增加真实服务器配置与管理员会话范围栏。删除本页重复的次级页签和“系统设置”眉题，页头保留“服务分组”、简短说明及右侧新增分组。表格改为分组、可见范围、售价倍率、档位/质量、公开指标、可用模型、绑定密钥、状态页、启用和编辑十列；分组徽标与说明同行，定制范围展示实际账号数，停用组保留划线标记。桌面紧凑通栏，手机在表格内部横向滚动。
- 售价倍率以实际配置选项为主，分组定义倍率不同或停用后未配置倍率时，保留定义值提示，不掩盖二者差异。只有既存倍率、尚无元数据的条目继续标注未登记，可通过编辑入口登记；不自动创建 Ultra/Pro 等 Demo 分组，也不生成虚构的启用状态。
- 公开指标直接读取原已保存的 SLA 目标，以精确成功率百分比及 P95 毫秒展示，未发布或未知保持空值。当前系统没有独立路由档位、质量等级配置，相关列保持“—”并明确说明，不按名称套用 G10/S0 等示例。原分组定义必须大于 0、最多 100 的倍率规则保持不变，已有零倍率选项保留，不因 Demo 提供免费分组而扩大真实计费规则。
- 增加可选只读汇总 `GET /api/service-group/configuration?overview=1`。统计部分在原 AdminAuth 路由之外再次检查实际 Admin/Root，响应为 private/no-store；不返回密钥凭据或逐账号标识。固定分组密钥按所有现存账号聚合，空分组按认证中间件一致的账号分组/default 回退，自动分组不展开重复计数。可用模型按现有启用路由资格、分组状态、配置倍率、区域及模型兼容分组去重；状态页计入与否直接复用实际匿名公开目录范围，不以通用/定制或启用状态简单推测，不代表实时健康检查。
- 汇总失败时整体返回读取错误，前端隐藏旧配置并暂停主表变更；格式错误、负数或非整数统计被拒绝。旧服务器未提供汇总时统计保持“—”，不以零伪装已确认。统计是当前读取投影，与元数据保存的修订保护分开，不用于授权或计费准入。
- 启用开关先进入原预览确认窗口，取消不发写入请求。确认仍使用原真实分组身份、元数据修订和配置版本三重保护，停用不改账号名单、历史账单或其他分组。定制名单始终保留原 int64 十进制字符串，409 冲突保留草稿；不把便捷开关变成绕过确认的直接保存。编辑改为铅笔及分组名称入口，删除转入原编辑窗口并保留独立预览确认。
- 原长说明、版本、刷新、搜索、空定义登记说明及 SLA 目标管理收进“更多分组管理与公开目标”；首次展开后才加载目标管理，之后保持其挂载与原编辑能力。超过一页才显示分页，保留名称/标识搜索。底部说明明确倍率、未配置档位和历史计费口径，不展示 Demo 账号或样例密钥数。

本轮完整前端单元 104 文件、1140 项通过、4 项既有跳过；新增统计解析及非法返回拒绝测试。`node tests/service-groups-layout-browser.mjs` 19 项检查通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、十列表格/表头无溢出、页面无水平溢出、严重及致命无障碍问题为零；手机启停取消及焦点返回；键盘打开定制组停用确认、保留最大 int64 名单、精确身份/修订/配置版本请求；409 草稿保留、删除确认、搜索与目标管理入口；读取失败/非法统计禁写、旧服务器缺失统计保持未知、空结果及真实非管理员不发配置请求。浏览器使用隔离接口桩，不修改真实分组或账号。

后端专项 `go test ./controller ./model -run 'TestServiceGroupOverview|TestGroupCatalog|TestServiceGroup' -count=1` 通过，新增独立数据库测试验证多账号密钥聚合、空分组与空账号组回退、自动分组不重复、模型去重/关闭资源/停用分组、私有分组与实际匿名公开范围、只读无令牌变更及管理角色/private/no-store。生产构建、`go build -tags frontend ./...`、`go vet ./...` 通过，保留既有大包提示。已实际查看中文桌面、阿语深色手机右侧操作截图，并修复停用说明与定制徽标的对比度问题。截图在 `web/test-results/service-groups-layout/`；日志在 `tmp/service-groups-ff2-{unit,build,browser,go-targeted,go-build,vet,go-test}.log`。

本轮完整 `go test ./...` 未通过，共 32 项顶层失败：上一轮同名 31 项全部仍在，新增一次观测为 `TestResponsesProductionTerminalResults/true/failed`，提示生产分钟日志为空。该测试的独立复测 `-count=1` 通过，随后 `-count=3` 也全部通过，见 `tmp/service-groups-ff2-responses-{recheck,repeat}.log`。该测试及 Responses/计量实现均不在本轮修改中；测试用当前时间截断分钟并以固定分钟截止取记录，存在跨分钟时间边界影响的可能，这是基于测试代码的推断，并未确认根因。故记录为额外一次不可稳定复现的波动项，不将本轮全量描述为通过，也不把首次失败从比较中删除。明细见 `tmp/service-groups-ff2-go-test-comparison.json`。本轮服务分组专项与新增测试通过；未重启既有 3008，需更新后端及内嵌前端后重启；仅本地 main 提交，不推送。

## 三十、服务分组移除 ff3 红框区域（2026-12-02）

用户要求移除 `/console/system/groups` 页面 `ff3.png` 红框中的“更多分组管理与公开目标”。本条覆盖第二十九节保留该展开区的安排。

| 任务 | 内容 | 状态 |
|---|---|---|
| SG02 | 移除更多分组管理与公开目标展开区及其页面加载 | 已完成 |

已删除整个展开区，包括其中的刷新、版本、搜索、补充说明及公开目标编辑组件挂载，清理对应状态、导入和样式。主表格、表格下方独立说明、新增/编辑/删除窗口、启停确认、修订冲突和草稿保护保持原流程。公开目标的已有后端接口及独立组件源文件保留，本页不再提供该编辑入口，也不会发起其独立列表请求；主表中已保存公开目标仍正常展示。未修改真实分组、账号或后端逻辑。

本轮专项单元测试 `tests/service-group-management.test.tsx` 与 `tests/service-group-config.test.ts` 共 36 项通过；`node tests/service-groups-layout-browser.mjs` 18 项检查通过，覆盖中/英/阿/韩四语、1920 浅色/390 深色、无障碍、展开区缺失、独立说明保留、启停确认、精确版本请求、409 草稿、错误/空结果及权限限制。浏览器使用隔离接口桩，不写真实数据。已实际查看新版中文桌面和阿语深色手机截图，红框入口已去除，无页面水平溢出。截图在 `web/test-results/service-groups-layout/`。

生产构建及 `go build -tags frontend ./...` 通过，保留既有大包提示；日志为 `tmp/service-groups-ff3-{unit,browser,build,go-build}.log`。本轮只删除前端区域，未重跑完整前端或 Go 测试；上一节全量 Go 的失败和复测记录属于历史验证，不作为本轮通过依据。未重启既有 3008，需更新内嵌前端程序后重启生效；仅在本地 main 提交，不推送。

## 三十一、同步与路由状态对齐 rr2、rr3（2026-12-02）

用户要求将 `/console/system/sync` 的 `rr1.png` 红框对齐上级目录 `MyAPIs-Demo.html` 及 `rr2.png`、`rr3.png`。已核对参考源码、三张截图、配置版本/心跳接口、资源目录及路由快照和保护状态的真实定义。

| 任务 | 内容 | 状态 |
|---|---|---|
| SY01 | 同步与路由状态布局、真实快照观测、资源筛选详情及回归 | 已完成 |

- 新增同步看板，主区域为 1524px 宽容器，移除本页重复次级页签；保留可发现的“上游与路由状态”链接。范围栏、页头和刷新按钮下方依次为资源目录/路由快照/告警三卡、十列资源表、同步失败/价格档位不一致/异常上报三卡。桌面三列等宽，窄屏单列，表格仅在内部横向滚动；保留深浅主题及从右到左布局。
- 目录卡区分已保存目录和最近自动目录回执，分别展示序号、修订和回执校验和/时间；不把接收回执描述为发布成功，不跨来源相减版本。快照卡以本进程已加载快照的发布时间计算年龄，超过 180 秒标红，未知或未来时间保持待确认，不使用数据库最新回执冒充本进程加载结果。
- 在既有管理员 `GET /api/resource/routing-status` 响应中增加只读 `loaded_snapshot` 允许字段投影，包含加载版本、校验和、发布时间及资源标识、渠道、模型、价格档位、质量、生命周期、趋势、评分和保护记录的显示状态。读取时持有快照读锁并复制标量，调用者不能修改活动路由；不返回原始价格、策略、保护或未知证据载荷，不新增数据库写入。管理员端点增加处理器角色校验及 private/no-store，资源平台原 policy-status 分支不添加该投影。
- 保护状态只使用资源键和端点代际/恢复轮次匹配的持久化记录；记录缺失或旧代际显示未上报。未到期熔断显示熔断中，已到期但未恢复的记录显示待恢复，不直接当作正常。该记录由响应进程读取，并非逐网关独立观测，页面不编造 Demo 的多个网关状态徽标。数据库共享部署下也不据此声称状态仅由当前进程产生。
- 资源表合并真实已加载路由资源和独立目录条目，按精确资源标识去重；仅目录资源不推导热度、评分或正常状态。支持名称/标识搜索、异常/生命周期筛选、超过 30 条分页及只读详情，关闭返回原按钮焦点。实际后端含 `cold_new`、`cold_silent`、`degraded`、`bad` 和 `degrading`，已补齐显示；冷状态筛选包含两个子类型，异常筛选包含发布端降级/异常及已观测保护异常。零评分仍显示为零。
- 底部记录使用本进程最近加载错误/拒绝及最近 100 条事件投递信息，明确不是完整同步历史，事件回执也不代表资源恢复。现有接口不提供逐资源事件价格档位对比，卡片标记为未提供数据；近 5 分钟调用与成功率保留“—”，不套用 Demo 样例。未添加不能按资源精确筛选的“相关调用”按钮。
- 页面刷新只读路由和目录，不访问资源平台或模拟全量同步；Demo 的“模拟过期/执行全量同步”未当成真实能力。原配置版本、配置重载、数据库/进程加载区分和两类实例心跳保留在底部“配置版本与实例心跳”展开区，首次打开才挂载；重载仍只作用于处理该请求的进程，不能声称其他实例已加载。查询继续按实际会话隔离，详情与筛选随身份更换重置；非法响应/读取失败隐藏对应旧数据，另一来源读取成功的数据保持其独立来源标记。年龄每秒更新时复用资源筛选结果，避免反复重建全部目录。

本轮完整前端单元 105 文件、1155 项通过、4 项既有跳过；新增 15 项覆盖非法/旧服务器响应、评分零值/非法值、重复资源、目录来源不推导健康、冷资源子类型/异常筛选和未知时间。浏览器脚本 `node tests/synchronization-layout-browser.mjs` 25 项检查通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、三卡/十列表/底部三卡、无水平页面溢出、严重/致命无障碍问题为零、搜索/筛选/分页、手机横向操作、详情与焦点返回、只读刷新、原配置重载与心跳、失败/非法/空/旧服务器响应及非管理员不请求接口。浏览器仅使用隔离接口桩，不修改真实数据。已实际查看新版中文桌面和阿语深色手机截图；截图位于 `web/test-results/synchronization-layout/`，并修复告警徽标的小字号对比度。

后端专项 `go test ./controller ./model -run 'TestLoadedRoutingObservation|TestRoutingObservationRequires|TestRoutingReloadSeparatesReceipt|TestRoutingSnapshot|TestResourceReadFailure' -count=1` 通过，覆盖未加载状态、投影载荷隔离/不可变、保护代际与到期状态、真实管理员角色、缓存限制及既有接收/加载分离。生产构建、`go build -tags frontend ./...`、`go vet ./...` 通过，保留既有大包提示。日志为 `tmp/sync-rr3-{unit,browser,build,go-targeted,go-build,vet}.log`。本轮未重跑 Go 全量；第二十九节的全量失败和独立复测为历史记录，不作为本轮通过依据。未重启既有 3008，需更新后端及内嵌前端后重启生效；仅本地 main 提交，不推送。

## 三十二、同步与路由状态移除 rr4 底部区域（2026-12-02）

用户要求移除 `/console/system/sync` 的 `rr4.png` 红框区域，实际包含底部说明文字及“配置版本与实例心跳”展开区。本条覆盖第三十一节保留这两部分的安排。

| 任务 | 内容 | 状态 |
|---|---|---|
| SY02 | 移除底部说明与配置版本/实例心跳展开区 | 已完成 |

已删除这两部分及对应组件导入、展开状态和专用样式。本页不再挂载原配置同步组件，也不请求配置版本或提供配置重载操作。上方状态卡、资源表格、筛选/分页、只读详情、刷新及底部三张记录卡保持原流程。原独立 `/admin?tab=configuration` 页面仍使用 `ConfigurationSync`，相关组件、后端接口及其他页面能力保留；本轮没有修改后端逻辑或真实数据。

本轮 `tests/routing-sync-observation.test.ts` 与 `tests/configuration-sync.test.tsx` 共 22 项通过；同步页浏览器检查 24 项通过，覆盖四语 × 桌面浅色/手机深色、红框两部分不存在、三卡/表格/记录卡保留、无障碍、筛选/分页、只读刷新、详情与焦点返回、异常响应及权限限制。已实际查看新版中文桌面和阿语深色手机截图，页面底部红框区域已去除；截图位于 `web/test-results/synchronization-layout/`。测试仅使用隔离数据。

生产构建和 `go build -tags frontend ./...` 通过，保留既有大包提示，日志为 `tmp/sync-rr4-{unit,browser,build,go-build}.log`。本轮仅删除前端区域，未重跑完整前端测试、Go 测试或 vet，前节全量结果为历史记录。未重启现有 3008，需更新内嵌前端程序后重启生效；仅在本地 main 提交，不推送。

## 三十三、事件公告对齐 ee2（2026-12-02）

用户要求将 `/console/system/incidents` 的 `ee1.png` 红框对齐上级目录 `MyAPIs-Demo.html` 及 `ee2.png`。已核对参考事件卡片、当前管理员页面、公开状态页及创建/更新/处理记录接口。

| 任务 | 内容 | 状态 |
|---|---|---|
| IC01 | 事件公告页头、两组卡片、真实处理记录与更新/重新打开流程 | 已完成 |

- 工作台事件页改为 1524px 宽容器，增加运维范围栏和真实管理员记录说明；页头包含“事件公告”、简短说明、打开状态页链接及“发布事件”。面包屑显示事件公告。列表分为进行中/已解决，卡片显示标题、状态、实际供应商、最新已保存说明及 UTC 时间，处理过程可展开，右侧提供更新或补充说明/重新打开按钮。手机端自然换行，阿语时间和说明分开排列，避免双向文本连在一起。
- 沿用现有最近 20 条管理员列表范围，并在页面明确展示；没有将其称为全部事件历史。当前数据模型只有供应商字段，没有独立的受影响模型/分组集合，因此不按标题猜测或复制 Demo 的模型、分组链接，分组范围显示待确认。已有发布表单继续使用真实创建接口，不新增本地演示公告。
- 管理列表及公开列表批量附加最新处理说明，避免为了卡片摘要对每条事件请求完整历史；新投影只带更新标识、事件标识、状态、说明和时间，不新增操作人字段。完整处理过程在展开时才读取原详情接口，包括初始说明与先前处理记录；读取失败可重试，不将异常当作空历史。旧响应没有最新说明时继续展示原始公告说明。
- 更新窗口使用原 `PUT /api/incident/{id}`，仅修改状态并追加说明，不伪装为可编辑原标题、供应商或模型/分组范围。提交前必须有说明，等待服务器结果，阻止同次等待中的重复提交；成功后刷新实际列表/记录/公开缓存，解决和重新打开后按真实状态重新分组。关闭有草稿的窗口会确认放弃，提交失败保留草稿；结果无法确认时可在窗口内重新读取最新服务器状态及说明，人工核对后再决定是否重试，不自动重发。
- 核对流程时修复了原后端的相关问题：更新只接受四种既定状态；重新打开会清除旧解决时间；给已解决事件补充说明保留原解决时间，避免仅补充说明就重置公开保留期；历史查询失败正确返回错误，列表/详情不暴露底层数据库错误。公开页现在展示最新已保存的处理说明，避免更新说明只存入内部记录却仍对外展示最初正文。
- 管理读取和详情查询使用实际会话身份隔离，校验列表标识、重复条目及处理记录归属；不接收另一事件的说明作为当前事件的更新结果。错误响应隐藏对应旧列表；非管理员不请求事件管理接口。原 `/admin?tab=incidents` 继续按既有路由跳转到工作台新页；保留兼容组件及公开列表的原显示结构。

边界：沿用原状态/说明更新协议，本轮没有新增并发修订锁或跨请求幂等操作号。网络失败后的结果需要先读取记录核对，不能把手工重试描述为恰好一次写入；完整历史仍为单事件详情，列表只覆盖最近 20 条。公开说明仍按现有公告文字保存和显示，没有虚构翻译或分组影响范围。

本轮完整前端单元 107 文件、1168 项通过、4 项既有跳过；新增 13 项覆盖列表/旧响应、非法标识与重复、记录归属、服务器结果确认，以及公开页显示最新说明/旧响应回退。`node tests/incident-management-layout-browser.mjs` 34 项检查通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、两组事件布局、状态页链接、无水平页面溢出、严重/致命无障碍问题为零、按需处理记录、详情关闭焦点返回、草稿放弃/保留、失败后核对、解决/重新打开/发布、读取错误/非法响应/空结果与非管理员限制。已实际查看新版中文桌面和阿语深色手机截图，位于 `web/test-results/incident-management-layout/`。

`node tests/incidents-browser.mjs` 在独立临时数据库和独立服务中完成 7 组真实持久化检查：失败不插入本地公告、等待成功与防重复/刷新保留、三语四状态和 UTC、公开/管理加载/空/错误/键盘重试、匿名读取和解决、匿名/普通用户发布权限，以及工作台实际更新/重新打开、解决时间清除、真实处理记录和匿名公开说明同步。原脚本已适配新页按钮和分组结构，未修改真实账号或现有服务。报告位于 `web/test-results/incidents/report.json`。

后端专项 `go test ./model ./controller -run 'Test.*Incident' -count=1` 通过，新增测试覆盖保留解决时间、重新打开、最新说明批量归属、非法状态无写入、公开最新说明和历史查询失败。生产构建、`go build -tags frontend ./...`、`go vet ./...` 通过，保留既有大包提示。日志为 `tmp/incidents-ee2-{unit,browser,persistence,go-targeted,build,go-build,vet}.log`。本轮未重跑 Go 全量；既有全量失败及复测见第二十九节，不作为本轮通过依据。未重启现有 3008，需更新后端及内嵌前端后重启生效；仅本地 main 提交，不推送。

## 三十四、地区档案对齐 re2、re3（2026-12-02）

用户要求将 `/console/system/region` 的 `re1.png` 红框对齐上级目录 `MyAPIs-Demo.html` 及 `re2.png`、`re3.png`。核对后确认旧页的 `ResourceRegion` 是资源区域标签，参考页展示的是部署地区策略 `RegionProfile`，两者不能混用。参考页使用的地区、品牌、分组、版本及功能开关包含演示数据，本轮按真实后端能力实现相同页面组织。

| 任务 | 内容 | 状态 |
|---|---|---|
| RP01 | 地区档案布局、真实配置读取、功能开关修订和实际版本记录 | 已完成 |

- 页面使用 1524px 宽容器，增加部署范围栏、地区档案页头、刷新与编辑入口、策略说明，移除本页重复的地区/原平台设置次级页签。桌面采用左侧四卡与右侧 300px 版本卡，手机自然单列，阿语保持从右向左布局。面包屑显示地区档案。
- 基本信息展示服务端当前选择的地区 ID/名称、默认与支持语言、时区、展示/账务币种及平台实际分组；品牌/域名没有独立地区字段时标记未配置。分组不伪装成地区专属绑定，时区展示不改写历史业务日。厂商/模型展示实际白名单；空白名单表示不限制，不复制 Demo 的全部厂商或上架状态。
- 登录、支付与法律卡展示实际密码登录策略、包含地区策略和短信服务可用性的短信登录判断、ISO 国家与电话前缀、支付插件限制、法律版本和原条款/隐私入口。支付插件不受限不等于已配置收银台；地区级 Cookie/内容存储策略尚不存在，因此明确说明，调试历史仍由用户选择。未引入虚假的品牌、Stripe、Cookie 偏好或内容留存管理能力。
- 功能开关只列服务端已校验的七项：注册、密码登录、短信、邮件、支付、网关调用及智能路由。缺失配置沿用后端默认允许语义；不是把开关显示为服务已配置成功。Root 可编辑已保存且可用的当前部署档案，Admin 只读；未落库的兼容默认档案只读，不因打开页面自动创建配置。
- 新增管理员只读概览与 Root 功能差量保存接口。提交携带当前部署 ID、期望修订号和实际修改的受支持布尔键，严格拒绝未知顶层字段、空值或错误类型。修改前确认真实策略影响，等待服务器结果，期间禁止重复提交；失败和冲突保留草稿，刷新后修订不同则要求重新核对，不自动覆盖。取消有改动的草稿需要确认。未新增页面导航拦截，离开页面仍会丢弃未保存草稿。
- 保存使用事务及数据库修订条件更新，只修改功能标记、修订号和更新时间，保留未知标记与其余档案字段。旧完整档案保存路径也改为数据库条件更新，避免并发覆盖本轮修订。新增功能修订快照与操作者 ID，配置和记录同时成功或回滚；首次保存只记录当时实际观察到的基线，不补造历史版本。删除非活动档案时同步清理对应快照，同名重建不混入旧历史或发生修订键冲突。
- 版本区展示真实当前修订和最近 20 条已留存功能记录，观察基线明确标识，不套用 Demo 的三条历史、操作人名称或备注。旧完整档案接口的变更只反映为当前版本，不声称所有历史变更都已追溯；本轮未新增回滚能力。原资源区域目录移至页底按需展开，保留真实标签管理，首次展开前不请求资源目录。

本轮完整前端单元 108 文件、1178 项通过、4 项既有跳过。最初与多项构建/浏览器并行运行时，原 `demo-initialization` 一项触发 5 秒超时；未改该测试，以 4 个 worker 重跑完整单元全部通过。新增 10 项覆盖真实/兼容档案、布尔配置、身份/修订和记录归属、差量及未知标记保留。

`node tests/region-profile-layout-browser.mjs` 27 项通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、四卡与版本区、七开关、禁止提前读取目录、严重/致命无障碍问题为零、无水平页面溢出、确认取消、409 保留草稿、差量保存、放弃草稿、目录展开、错误/非法响应/兼容默认/禁用档案、Admin 只读与普通用户不请求管理接口。已实际查看新版中文桌面、阿语深色手机及真实后端英文桌面截图，位于 `web/test-results/region-profile-layout/` 和 `web/test-results/region-profile-persistence/`。

`node tests/region-profile-persistence-browser.mjs` 使用独立临时数据库及独立后端完成 4 组检查：兼容默认只读；页面确认后实际落库且保留未知标记和元数据、原子留存真实操作者/基线；公开策略随之变化并真实拒绝注册、匿名不能读取/修改管理配置；刷新保持状态、旧修订/错误地区写入返回 409 且不新增历史。未修改现有服务或真实数据。

后端专项 `go test ./model ./controller -run 'Test.*Region' -count=1` 通过，新增测试覆盖字段/未知标记保留、过期和错误地区写入、非法键/空值/额外字段、无效提交不留历史、快照失败回滚、删除后同名重建及读取/修改权限。生产构建、`go build -tags frontend ./...`、`go vet ./...` 通过，保留既有大包提示。日志为 `tmp/region-re3-{unit,browser,persistence,go-targeted,build,go-build,vet}.log`。本轮未重跑 Go 全量，历史失败说明见第二十九节。未重启现有 3008，需更新后端及内嵌前端后重启生效；仅本地 main 提交，不推送。

## 三十五、审计日志对齐 gg2（2026-12-02）

用户要求将 `/console/system/audit` 的 `gg1.png` 红框对齐上级目录 `MyAPIs-Demo.html` 及 `gg2.png`。已核对参考页的范围栏、标题说明、搜索/三个筛选器、六列紧凑表格和分页，同时核对当前审计中间件、已有记录字段及读取接口。

| 任务 | 内容 | 状态 |
|---|---|---|
| AU01 | 审计页布局、真实服务端搜索筛选与分页、会话隔离和读取异常处理 | 已完成 |

- 工作台审计页使用 1524px 宽容器和统一边距，面包屑显示审计日志；增加系统审计范围栏、服务端记录说明和刷新入口。筛选位于表格上方，六列依次为时间、操作人、动作、对象、变更摘要、IP 地址；底部显示实际记录范围/总数、上一页、页码与下一页，每页 20 条。
- 动作保留真实请求方法，对象保留记录的请求路径；摘要展示已记录的原因和 HTTP 结果，不能据 HTTP 结果声称业务字段已完成某种变更。历史角色、旧值/新值及业务变更详情没有留存，不读取当前账号角色冒充历史角色，也不复制 Demo 的操作、价格、金额、版本或超级管理员徽标。时间明确显示 UTC，未识别的操作人按已记录 ID 或未知显示；记录内容按文本渲染。
- 原 `GET /api/audit` 增加搜索、请求方法、记录姓名及近 24 小时/7 天/30 天范围，所有条件先在服务端组合，再计数与分页；不是对当前 20 条做本地过滤。搜索覆盖记录姓名、方法、路径、已记录原因及 IP，纯数字同时匹配操作人 ID；`%`、`_`、`!` 按字面量查询，参数绑定避免拼接搜索输入。时间范围由服务器当前时间计算，保留原 ID 倒序和分页尺寸限制，并防止异常页码溢出。
- 新增只读筛选选项接口，操作选项来自实际记录方法，操作人来自实际记录姓名，不依赖账号仍存在或仍为管理员。操作人最多列最近 200 个不同记录姓名，超过时显示说明，其他姓名仍可搜索；选项不随当前结果页缩减。筛选选项读取失败不隐藏日志，搜索和刷新仍可使用。
- 审计查询缓存包含真实会话身份及筛选条件，切换身份重置筛选与页码；只有进入审计页且已确认管理员会话才读取日志/选项，取消原管理页通用的审计预读。原 Admin/Root 管理员范围继续由服务端鉴权，新增处理器内角色校验，返回禁止公共缓存。读取失败隐藏旧记录/旧总数，显示重试，非法结构和重复记录不当作可用结果；空结果单独提示，改变筛选回到第一页。
- 手机保留表格内部横向滚动，页面本身不产生横向溢出；表格可聚焦并用键盘滚动。加载、空结果、读取失败与重试位于横向滚动容器外，避免提示被宽表格挤出屏幕。修正旧管理页全局样式对范围栏背景/留白和表格行高的干扰，中英阿及韩语英文回退、深浅主题和从右向左布局完成验证。

边界：本轮没有更改审计生产逻辑、增加写入请求体、回填历史角色/字段差异或提供导出；摘要仅说明现有记录。操作人筛选按记录姓名精确匹配，不表示当前账号身份或历史角色。分页沿用实时偏移方式，不是固定快照；翻页期间新增记录可能使偏移位置变化，刷新可重新核对。

本轮完整前端单元 109 文件、1187 项通过、4 项既有跳过；新增 9 项覆盖记录/原因/未知结果、非法标识与时间、重复及不一致总数、筛选选项、搜索转义编码。`node tests/audit-layout-browser.mjs` 28 项检查通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、六列和三个筛选器、真实请求参数/跨页筛选与重置、UTC、文本安全显示、严重/致命无障碍问题为零、手机键盘横向滚动、空/错误提示在屏幕内、重试、非法响应、选项失败不阻断搜索、Admin 可读和普通用户不请求审计接口。已实际查看新版中文桌面、阿语深色手机及手机空结果截图，位于 `web/test-results/audit-layout/`。

`node tests/audit-persistence-browser.mjs` 在独立临时数据库与独立后端完成 4 组检查：真实管理请求形成记录、服务端组合条件先于分页且选项来自实际记录；页面读取/翻页/筛选重置与字面量搜索；刷新失败不显示旧记录、重试恢复；两个私有接口均拒绝匿名读取。报告为 `web/test-results/audit-persistence/report.json`。原 `admin-read-errors-browser.mjs` 补齐实际响应中的操作人 ID，账号/审计/兑换码三组缓存失败回归均通过。未修改现有数据库或服务。

后端 `go test ./model ./controller ./middleware -run 'Test.*Audit' -count=1` 通过，其中 model/controller 覆盖组合条件、分页前过滤、字面量及注入字符串、姓名保留、选项上限与旧姓名搜索、权限/非法时间/页码及禁止公共缓存；middleware 此筛选无匹配测试。生产构建、`go build ./...`、`go build -tags frontend ./...` 与 `go vet ./...` 通过，保留既有大包提示。日志为 `tmp/audit-gg2-{unit,browser,persistence,read-errors,go-targeted,build,go-build-plain,go-build,vet}.log`。本轮未重跑 Go 全量，历史失败说明见第二十九节。未重启现有 3008，需更新后端及内嵌前端后重启生效；仅本地 main 提交，不推送。

## 三十六、服务质量 qq1 红框对齐 Demo（2026-12-02）

用户要求将 `/console/quality` 的 `qq1.png` 红框对齐上级目录 `MyAPIs-Demo.html`。红框对应原 `QualityReport` 当前账号分组×实际模型报表；本轮仅重排该区，下方原有合同账期模块保持原实现，未将两个不同范围的报表合并。已核对 Demo 的周期、四卡、统计单元筛选/表格及手机卡片，并核对真实质量接口和聚合规则。

| 任务 | 内容 | 状态 |
|---|---|---|
| QY01 | 红框报表的周期/页头、真实四卡、统计单元列表、手机卡片、指标说明与筛选导出 | 已完成 |

- 原标题、两项大日期输入和长说明改为服务质量页头，提供近 30 天/近 7 天/本月/自定义、指标说明、导出筛选结果和刷新；默认近 30 天。预设按 UTC 日期计算，自定义仍保留开始包含、结束不含的原能力，最多 31 天。当前窗口和 UTC 口径直接显示，详细统计说明移入弹窗。
- 四卡分别展示当前筛选的加权成功率、重试后成功、达标单元及需要关注。成功率使用筛选单元的成功请求总数除以实际上游请求总数，不平均各行百分比；无有效请求显示未知而非 100%。达标须所有适用的已发布目标样本足够且通过；一项已知未通过即列为需要关注，样本不足及未发布不计作达标，未判定单元另外标注。
- 原 `retry_success` 只证明成功请求存在多次实际上游尝试，不能证明自动切换到另一资源，因此按真实含义显示“重试后成功”，不套用 Demo 的“自动切换后成功”。后端没有“接近阈值”状态，不凭前端阈值新增此类判定。
- 统计单元按实际服务分组×实际模型显示，提供本区独立分组/综合状态筛选，七列包含标识、实际上游请求量、成功率/当前目标、首词 P95 输入分桶、重试成功、真实状态及详情。模型缺少厂商元数据时使用通用图标，不猜测厂商；空分组明确未知，仍可独立筛选。筛选使用一次完整窗口响应，不能把返回失败当成零请求。
- 首词桶保留真实边界 0–1024、1025–8192、8193–32768、32769+ 与未知输入，不照搬 Demo 的 2K/32K 三桶。首词只使用成功流式请求的真实首内容时间；当前已发布延迟目标属于总耗时，不把总耗时 P95 当首词或套用首词目标。详情窗口保留取消/历史未知/未发送计数、当前目标修订、成功率与总耗时的独立判定、五桶指标/有效样本以及全部匹配日志入口。
- 日志入口继续携带真实 from/until、actual_model、exact_group、scope=mine 和 range=all，包括空分组精确条件；管理员也不把下方合同模块的目标账号选择传入本区。响应校验绑定请求窗口，检查唯一单元、计数/样本、目标版本/状态一致性和五桶归属，非法响应隐藏表格和数值。缓存仍按当前真实会话隔离，身份变化重置本区状态，读取失败关闭旧详情，避免恢复后误开旧窗口。
- 导出当前筛选单元的真实汇总 CSV，包含 UTC 窗口、计数、目标/版本/结果、总耗时及五桶指标，空值保留为空，文本有 CSV 引号及公式前缀保护；未增加后端导出任务。加载、失败、无匹配和非法窗口分别提示，无法确认数据时禁止导出。弹窗支持 Escape 和焦点返回。
- 手机使用独立单元卡片，自然换行展示五桶和详情，页面不产生横向溢出；桌面保留紧凑表格。阿语保持从右向左布局，数字比例、百分比和分桶范围固定从左向右，防止将 1/2 显示为 2/1。下方合同账期模块及其指标、作用范围、详情和旧路由保持原逻辑，本条不声明其业务口径已重新核验。

本轮完整前端单元 110 文件、1201 项通过、4 项既有跳过；新增 14 项覆盖响应归属、计数/目标一致性、桶与重复单元、加权汇总、未判定分类、精确日志条件及安全 CSV。`node tests/quality-layout-browser.mjs` 25 项通过，覆盖中/英/阿/韩 × 1920 浅色/390 深色、四卡数值、桌面表格/手机卡片、严重/致命无障碍问题为零、无横向页面溢出、详情与焦点返回、筛选/空筛选、当前筛选导出、周期/本月/自定义日期、非法窗口不请求、指标说明、缓存失败隐藏、重试、空/非法响应及加载状态。已实际查看新版中文桌面和修正数字方向后的阿语手机截图，位于 `web/test-results/quality-layout/`。

原 `node tests/quality-report-browser.mjs` 已适配详情入口，并补齐符合后端实际返回的五桶数据，中/英/阿/韩 × 1440/390 共 8 组精确日志跳转回归通过。Go `go test ./model ./controller -run 'Test.*Quality' -count=1` 通过，包含真实观测覆盖、取消/历史未知/未发送、当前目标、输入未知和管理员也限定当前账号的测试。本轮未修改 Go 逻辑或真实数据库，浏览器使用接口夹具，未运行新的独立真实后端浏览器回归。

生产构建、`go build ./...`、`go build -tags frontend ./...` 和 `go vet ./...` 通过，保留既有大包提示。日志为 `tmp/quality-qq1-{unit,browser,log-links,go-targeted,build,go-build-plain,go-build,vet}.log`。本轮未重跑 Go 全量，历史失败说明见第二十九节。未重启现有 3008，需更新内嵌前端程序后重启生效；仅本地 main 提交，不推送。

## 三十七、服务质量 qq2 红框高度对齐（2026-12-03）

用户要求对照上级目录 `MyAPIs-Demo.html`，调整 `/console/quality` 的 `qq2.png` 红框高度。已查看截图并核对 Demo 的紧凑卡片、标题、控件及说明间距；Demo 本身没有正式合同核算模块，因此保留真实合同能力，沿用该页规格调整现有模块，不复制演示数据。

| 任务 | 内容 | 状态 |
|---|---|---|
| QY02 | 合同区高度、月份控件及与上方报表对齐 | 已完成，已通过浏览器和构建验证 |

- 合同卡取消 1400px 居中宽度限制，与上方真实报表左右对齐；桌面内边距 20px、圆角 12px，报表与合同卡间距统一为 24px，避免原底部留白与独立页面样式叠加。
- 标题从 24px 调整为与统计区一致的 15px，说明为 12px；桌面将月份放在标题说明右侧，220px 宽、36px 高，表单其他文字输入与选择框统一最小 36px。发布确认复选框保留原生尺寸。
- 手机移除二次外边距，标题说明与月份自然堆叠；没有固定卡片高度或截断内容。已发布合同表格仍在自身容器内横向滚动，发布表单保留展开、确认及原有提交行为，键盘焦点轮廓明确。
- 1920×911 中文、三行报表与空合同夹具下，合同卡实测从 251.55px 压缩到 173.48px，月份输入由 47.25px 调整为 36px；字体、语言和已发布合同内容变化时按实际内容自然增高。

验证：临时浏览器核验覆盖中/英/阿/韩 × 1920/390/320 共 12 组，确认桌面与报表同宽、月份高 36px、页面无横向溢出，以及键盘展开/关闭发布表单。已实际查看新版中文桌面与阿语 320px 手机截图，测量与截图位于 `web/test-results/quality-height/`。此核验使用独立端口和接口夹具，不改现有数据库或服务。

既有 `npm run test:browser:quality` 通过：质量布局 26 项，含筛选、导出、周期、详情、焦点和无障碍；合同发布及精确日志跳转四语双尺寸 8 组通过。专项单元 `tests/quality-report.test.ts` 与 `tests/service-quality-scope.test.tsx` 共 18 项通过。`npm run build` 和 `go build -tags frontend ./...` 通过，保留既有大包及静态渲染测试提示。本轮只改布局，未重跑完整前端单元或 Go 全量；此前 Go 历史失败已另行修复并全量通过，见 [Go 修复记录](go-historical-failures-analysis-2026-12-03.md)。

仅本地 main 提交，未推送或重启现有 3008。既有内嵌服务需更新程序后重启才会使用新前端。

## 三十八、运营看板移除 yy1 底部红框（2026-12-03）

用户要求对照上级目录 `MyAPIs-Demo.html`，移除 `/console/system` 的 `yy1.png` 红框区域。已查看截图并核对 Demo 看板源码：红框为账号/模型消耗排名下的附加说明和展开区，Demo 对应看板没有这些区域。

| 任务 | 内容 | 状态 |
|---|---|---|
| OP02 | 删除底部消耗账号说明、统计口径及自定义日期、累计运行统计 | 已完成，浏览器和构建验证通过 |

删除 `BusinessReport` 的底部 footer，包含消耗账号数、模拟支付及统计说明、“统计口径与自定义日期”展开区、其日期输入与口径段落；删除管理页挂载的“平台运行统计（累计 / 当前快照）”整个展开区及加载失败重试、累计指标和分类表。清理专用 CSS，页面在两张消耗排名卡后结束。本条覆盖第二十二节保留底部统计与自定义日期的安排。

顶部今天/近 7 天/近 30 天、刷新、七项经营指标、分组趋势、三种费用分类和账号/模型排名保留。经营报表的请求窗口校验、精确金额、失败隐藏及只读请求不变。累计运行指标查询增加启用条件，仅渠道页仍使用其渠道统计时读取；运营看板不再为已删除模块请求或每 15 秒轮询 `/api/metrics`。未删除后端统计接口或渠道页对指标的使用。

既有 `node tests/admin-analytics-browser.mjs` 已去掉删除区域的交互步骤，13 项检查通过：中/英/阿/韩 × 1920 浅色/390 深色、从右向左布局、无横向页面溢出、严重/致命无障碍问题为零、七卡/三分类/图表/排名、今天/7 天/30 天切换、键盘展开图表精确数据、加载、读取错误与刷新恢复、空结果、全失败成功率。额外核对底部说明/诊断/自定义日期均不存在，且看板未请求累计指标。已实际查看新版中文桌面与阿语手机截图，位于 `web/test-results/admin-analytics/`。

经营报表专项单元 `src/lib/business-report.test.ts` 共 4 项通过；前端生产构建及 `go build -tags frontend ./...` 通过，保留既有大包提示。浏览器使用独立端口及接口夹具，本轮未运行新真实后端回归、完整前端单元或 Go 全量，也未修改现有数据库。仅本地 main 提交，未推送或重启 3008；现有内嵌程序更新后重启生效。

## 三十九、登录设备卡片对齐 aa3（2026-12-03）

| 任务 | 内容 | 状态 |
|---|---|---|
| AC05 | 对齐设备卡自然高度、批量操作位置和紧凑列表 | 已完成，浏览器、专项单元和构建通过 |

对照仓库根目录 `aa2.png`、`aa3.png` 和上级目录 `MyAPIs-Demo.html` 的设备页：现有设备卡随主列拉伸至右侧安全/历史两卡总高度，操作被推到底部，单会话也留下大块空白。现改为设备卡随真实列表自然收高，与右侧顶部对齐；本条覆盖第十八节对设备卡等高的约定，其他账号页签的原有高度安排不变。

设备卡标题和说明改为紧凑带底边布局，将既有批量退出操作移至右上角，文案为“退出其他所有设备”；保留原受保护会话接口、禁用条件和结果核对逻辑。列表改为通栏分隔行、44px 图标底座、当前行浅色背景和行内“当前设备”徽标；继续显示后端提供的创建/到期时间，日期在RTL下保留独立LTR范围。后端没有返回浏览器、IP、地理位置或最近活跃信息，因此未复制原型的这些演示字段，也未增加没有接口支撑的逐设备下线按钮。刷新设备和退出当前账号保留在紧凑底栏，读取失败、账号变化及空状态处理保持原流程。

既有 `node tests/account-layout-browser.mjs` 完成中/英/阿/韩 ×1920浅色/390深色共8组，验证资料、安全、注销页原高度、设备卡自然高度及顶部对齐、页签参数保留、窄屏无整体横向溢出、键盘与原安全窗口流程、读取失败及账号归属隐藏。同步修正设备卡旧等高断言和批量按钮旧文案断言，未通过新增跳过取得通过。已实际查看新版中文桌面、中文手机和阿语手机设备页截图，位于 `web/test-results/account-layout/devices-*.png`。

账号安全12项、身份与缓存隐藏8项、注销20项，共40项相关单元通过；前端生产构建和 `go build -tags frontend ./...` 通过。构建保留既有大包提示，SSR单元保留已有 `useLayoutEffect` 提示。本轮未重跑完整前端单元、Go全量或vet，未更改Go业务及现有数据库。修改在本地main提交，未推送或重启远程3008，部署新内嵌前端后才生效。

## 四十、余额走势及本月资金空白 bb1：远程定位与修复（2026-12-03）

| 任务 | 内容 | 状态 |
|---|---|---|
| BC04 | 移除资金概览对最近1000条流水的容量依赖，保持完整窗口统计与精确金额 | 已完成，本地修复与全部验证通过；远程待部署 |

### 远程定位和根因

本轮明确要求分析并修复 `bb1.png` 红框内的空白，因此仅解除本项账本容量问题的搁置；其他充值/支付待落地工作仍按原安排搁置。对远程 `starhub-starhub-1` 及其挂载的SQLite数据库使用只读连接、短读事务检查，没有修改远程余额、流水、配置或容器，也没有发起收费调用。

2026-12-03 17:03（北京时间）快照中，root账号的资金账户修订号及流水总数均为9731，可用余额 `170046626500` 纳美元。前端原先仅取 `/api/ledger/v2?page=1&page_size=1000`，获得序号9731至8732的记录，最早时间仍在当天；其余8731条没有进入计算。旧计算器要求覆盖完整账本，或取得早于30天图表/本月统计/此前7个完整UTC自然日的锚点，否则返回null，导致余额走势、本月资金和顶部历史统计一起显示“历史尚未确认”。因此这是完整性保护遇到容量限制后的展示缺陷，并非数据库余额消失或接口没有任何流水。

只读检查确认该账号头记录与资金账户完全匹配，窗口中没有时间倒序；普通测试账号分别10条及1条，不触发该限制。最近一小时日志的数据库锁、panic、钱包/账本不可用相关计数为0。现有 `(user_id,sequence)` 索引可直接支持按账号倒序读取，无需增加数据库迁移。

17:15左右再次以同一只读快照、整数金额遍历完整账本，root账号仍为9731条：当前余额 `$170.046626500`，本月调用结算 `$25.033992000`，本月实际入账0笔/`$0.000000000`，调整扣减 `$0.000000000`，最近实际入账为空。仅最近10个日期有可确认余额，之前20天没有账本依据；估算可用天数为682。期初迁移记录不能当作本月充值，模拟支付订单也不能当作API可用资金。这些数值仅是该时刻的快照，后续真实调用会改变结果。

### 修复方式和边界

新增受用户会话保护的 `GET /api/wallet/v2/overview`，仅返回当前账号，显式请求其他账号即使root也返回403；Relay调用令牌不能读取。响应 `private, no-store`，沿用钱包初始化及一致性检查。后端在一个读事务快照中先取得资金账户，再确定UTC统计时间，按流水序号倒序流式扫描到所需历史锚点或完整起点，校验头余额、连续序号及时间，生成固定30个日点、本月真实资金收支、调用结算、最近正向实际入账和可用天数。最近入账允许早于图表窗口。并发记账不会将两个修订的账户和流水混合；摘要逻辑不写余额或流水，兼容首次访问时既有钱包的惰性初始化。

所有汇总使用Go `big.Int` 的纳美元整数并返回十进制字符串；前端仅将图表几何坐标转为Number，提示和明细保留精确字符串。月统计排除期初迁移累计消费；充值/调整收支排除期初、冻结、释放和调用结算，用可用额与预占额的合计变动识别真实资金。当天余额截至快照时刻，历史为UTC日终，开户前为未知，没有变动的已知日期沿用最后余额。

前端直接读取并校验新摘要的账号、单位、版本、日期、30天序列及金额，不再下载1000条流水计算概览，不以不同请求时刻的钱包修订硬性否定摘要。账本明细仍按原分页读取；摘要与钱包各自为独立一致快照，活跃记账时两者可能有短暂时间差。摘要读取或校验失败时清除金额展示并给出“暂时无法读取资金历史，请重试”，恢复后可重试读取，不将错误伪装成零金额。

响应大小固定且流式读取不将所有流水传给浏览器，但请求成本仍随统计窗口中的流水量增长；查找很久以前的最近入账也可能扫描较旧记录。本次未引入日汇总表或缓存，极大规模账本可另按实际性能证据优化，不能再用截断历史代替完整结果。

### 本轮验证和部署状态

模型/控制器/真实路由专项通过，覆盖超过1000条流水、超JS安全整数的精确金额、冻结/解冻与期初排除、旧锚点/旧充值、UTC跨月/7日窗口、断号/缺头/不匹配/未来时间、普通用户和root归属、匿名与Relay令牌拒绝及并发记账快照隔离。前端全量111个测试文件通过，1208项通过、4项既有跳过。生产构建、`go build ./...`、`go build -tags frontend ./...`、`go vet ./...` 和 `go test ./...` 均通过；并发快照专项在添加后单独运行通过，最终vet覆盖该测试。

既有余额页面浏览器脚本更新为新摘要合同，中/英/阿/韩 ×1920浅色/390深色共8组通过，覆盖布局、无横向整体溢出、严重/致命无障碍问题为零、9731修订的有效摘要、异账号摘要隐藏、503与手动重试恢复、不再请求1000条历史、明细分页、空明细、导出及原模拟支付流程。已实际查看本轮中文桌面、阿语手机截图；截图中的充值、余额等金额为合成夹具，不能与上述远程真实快照混为一谈。

证据：`tmp/remote-audit-2026-12-03/billing-bb1-root-cause.json`、`billing-bb1-summary-oracle.json`、`tmp/billing-bb1-*.log`，截图位于 `web/test-results/billing-layout/`。远程证据为真实只读数据；浏览器截图和交互验证使用独立本地端口、合成接口夹具，不能作为新接口已在远程部署的证明。本次修改仅本地main提交；未推送、未部署或重启远程容器。必须将包含新API的后端与新前端一起更新，线上才会生效；仅刷新旧站点无法修复。
