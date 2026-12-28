# 前端对齐分析：StarHub vs myapis-T-main

> 目标：将 StarHub 前端样式与布局对齐到 `D:/Workspace/myapis-T-main`。
> 前 17 个模块记录初次调研。最新状态见“实现状态核实”，首轮测量和第二轮修复见文末。

## 一、两者的本质差异

| 维度 | myapis-T-main（目标） | StarHub（现状） |
|---|---|---|
| 工程结构 | pnpm monorepo：`apps/web` + `apps/admin` + `packages/{ui,api-client,i18n,config}` | 单 app，所有代码在 `web/src` |
| React / Router | React 19 + react-router 8 | React 18 + react-router-dom 6 |
| Tailwind | **v4**（`@theme` + CSS 变量 token，utility-first） | **v3**（config 极简，几乎不用 utility，靠手写 CSS） |
| 样式组织 | 集中式：`packages/ui/src/styles/{tokens,tailwind,tables}.css` + 组件内 utility class | 碎片化：**60+ 个手写 CSS 文件**（product.css 2740 行、refinement.css、console-redesign.css、各 feature 自带 css…） |
| 组件库 | 统一的 `packages/ui`：Button/Dialog/DataTable/Select/Tabs/Toast/FilterBar/EmptyState… 40+ 组件 | 只有 `components/ui` 下 6 个文件（button、primitives、states…），各页面大量自绘 |
| 设计 token | `--canvas/--surface/--fg/--accent/--ok…`（RGB 三元组），明暗双套 | `--neutral-1~12/--brand/--text/--muted` 另一套命名，暗色仅部分覆盖 |
| 字体 | Inter + Noto Sans Arabic/KR + JetBrains Mono | Inter Variable + IBM Plex Arabic + JetBrains Mono |
| 暗色模式 | 完整的 `[data-theme="dark"]` token 体系 | theme.css 有暗色块，但大量手写 CSS 未适配 |
| 壳层布局 | `features/shell`：ConsoleShell（可折叠侧栏 + 命令面板 + BalancePill + ThemeSwitcher）、PublicHeader/PublicLayout | `product-shell.tsx` + `workspace-layout.tsx` + `management-navigation.tsx` 多套并存 |

## 二、需要改动的地方（按层级）

**1. 构建与工程（改动面最大，但属一次性）**
- 迁移到 pnpm workspace，或至少在 StarHub 内建立等价分层：`ui 组件包 / app 页面` 分离
- Tailwind v3 → v4：删 `tailwind.config.js`，改用 `@import "tailwindcss"` + `@theme` 声明
- React 18→19、react-router-dom 6→react-router 8（`Link/NavLink` 等 API 需跟改）

**2. 设计 token 体系（对齐核心）**
- 用 myapis 的 `tokens.css` 命名替换 StarHub 的 `--neutral-*/--brand/--text` 方案：即 `--canvas/--surface/--surface-2/--line/--fg/--fg-2/--accent/--accent-soft/--ok/--warn/--bad/--info/--chart-1~4/--status-*`
- 阴影统一为 `--sx-card-shadow/--sx-pop-shadow`，圆角统一为 `--radius-card:16px/--radius-control:12px/--radius-pill` 等
- 补齐暗色 token，使所有页面免改即暗色可用

**3. 手写 CSS 大清理（工作量最大）**
- `components/*.css`（约 60+ 文件、上万行）需逐个改为 token + utility class 或共享组件；重点：`product.css`(2740 行)、`refinement.css`、`console-redesign.css`、`home-redesign.css`、`workspace-layout.css`、各 `*-center.css / *-workspace.css`
- 消灭页面级一次性类名，收敛到共享样式（tables.css / typography.css / shadows.css）

**4. 组件库对齐**
- 引入/移植 myapis `packages/ui` 的组件：Button、Input、Select、Dialog、Drawer、Tabs、DataTable、FilterBar、SearchInput、SegmentedControl、EmptyState/ErrorState、Toast、Skeleton、Tag、Badge、ConfirmDialog、Combobox、DateRangePicker
- StarHub 现有自绘部分（tier-model-picker、catalog-price-comparison 等）改为基于这些基件组合
- 图表：StarHub 用 recharts 直用；myapis 有封装图表包（TrendChart/MiniBars/QuotaMeter/ShareChart/CalendarStrip），需要替换

**5. 壳层与导航布局**
- 用 myapis `ConsoleShell` 模式替换 StarHub 的 `product-shell` + `workspace-layout` + `management-navigation` 多套壳：可折叠侧栏、面包屑、BalancePill、AvatarMenu、CommandPalette(⌘K)、ThemeSwitcher、LanguageSwitcher、SkipToContent
- 公共页（首页/模型/文档/状态）对齐 `PublicHeader`（滚动透明→毛玻璃）+ `PublicFooter`

**6. 行为/体验细节**
- 命令面板、侧栏折叠记忆、响应式侧栏（useResponsiveSidebar）
- i18n：myapis 为 `@myapis/i18n` 按命名空间分包；StarHub 是单 i18n 实例，需要按命名空间重组文案 key
- a11y：focus-visible 样式、skip-to-content、aria 标注体系

## 三、建议的迁移顺序（仅分析，不动手）

1. **Token 先行**：引入 myapis tokens.css + Tailwind v4 theme 映射，建立新旧变量别名层，旧 CSS 逐步切换变量
2. **组件下沉**：把 `components/ui` 扩充为 myapis ui 等价物，新页面只用新组件
3. **壳层替换**：先换 ConsoleShell/PublicHeader，获得整体观感对齐
4. **逐页清理**：按页面把手写 CSS 删除、改用 token+组件（60+ 文件，是大头）
5. **工程升级**：React 19 / router 8 / pnpm workspace 可最后做，也可与第 1 步合并

**风险点**：StarHub 页面数量远多于 myapis（features 下 ~120 个 tsx），全量对齐工作量大；建议先锁定"视觉三要素"（token、壳层、基础组件）拿到 80% 观感一致，再逐页精修。

---

# 逐模块对照

（以下每个模块一个独立大段落，逐个追加。）

---

## 模块 1：壳层与布局（Shell / Layout）

**myapis 目标形态**（`apps/web/src/features/shell/`）
- `ConsoleShell.tsx`：单一路径壳。左侧栏分三组（Workspace / System(管理员可见，含角色 pill) / Resources），导航项为 `NavLink` + Tailwind utility：高 40px、`rounded-control-sm`、激活态 `bg-accent-soft text-accent`、图标 `h-4 w-4`、折叠态仅图标 + `title` 提示。侧栏可折叠（`useResponsiveSidebar` + 持久化），移动端抽屉式。
- 顶栏：面包屑（`/` 分隔）、`BalancePill`、`CommandPalette`(⌘K)、`ThemeSwitcher`、`LanguageSwitcher`、`AvatarMenu`；还有 `BalanceBanner`、`DisabledAccountBanner`、`SkipToContent`、滚动感知毛玻璃 `PublicHeader` + `PublicFooter`。
- 全部用 utility class + token，无独立 CSS 文件（除全局 tokens/tailwind/tables）。

**StarHub 现状**
- 公共页使用 PublicHeader 相关组件，控制台和管理区共用 WorkspaceLayout，管理子导航承载额外入口。
- 样式分散在 `workspace-layout.css`(386 行) + `console-redesign.css`(1958 行) + `public-header.css`(222 行) + `product.css`(2740 行)，类名体系为 `.xy-sidebar/.xy-topbar/.xy-profile/.workspace-*`，手工媒体查询与硬编码色值较多。
- 工作台已使用基于 cmdk 的 ProductSearch，支持 Ctrl/⌘+K。命令内容仍需按角色复核。

**逐项对照与改动点**
1. 保持共享工作台，统一导航组与激活态，保留管理入口和已有深链接。
2. 侧栏项样式：`.xy-nav-link/.workspace-group-toggle` 等全部替换为 utility 模式（`h-10 rounded-control-sm bg-accent-soft text-accent …`），折叠逻辑迁移到 `useResponsiveSidebar` 等价 hook。
3. 顶栏已有面包屑、余额、语言、主题和账号入口，继续核对头像菜单和搜索命令。
4. 跳转正文已实现，另行核对低余额和账户停用提示。
5. 删除 `console-redesign.css`、`workspace-layout.css`、`public-header.css` 中被替代的规则（预估可删 2000+ 行），保留的少量布局规则迁入全局 `styles/`。
6. 公共页头脚：以 myapis `PublicHeader`（`isHomeSurfacePath`、滚动 overHero→毛玻璃）+ `PublicFooter` 替换 `product-shell.tsx` 内的 PublicHeader 与 `public-footer.tsx`。
7. 品牌块：`ProductBrand`（含 canonical link 副作用）迁移为 `BrandLogo`，保留 canonical 逻辑。

---

## 模块 2：公共首页（Home）

**myapis 目标形态**（`features/home/`）
- `HomePage.tsx` 仅 131 行，组装 8 个分区组件：`HeroSection`（Canvas 宇宙轨道动画 `mountCosmicScene`、HERO 大标题 "One API. / A World of AI Models."、featured 模型卡）、`VendorMarqueeSection`、`CapabilitiesSection`、`ModelShowcaseSection`、`WorkflowSection`、`IntegrationCodeSection`、`StatementSection`、`ClosingCtaSection`。
- 样式集中在一个 `home.css`(821 行)，大量使用 `--sx-shine` 渐变、radial glow、`--sx-display` 标题字体、`text-hero/text-section` clamp 字号；组件内类名 `home-*` 语义化分区。
- 数据走 `useHomeData`，滚动联动走 `useHomeScroll`。

**StarHub 现状**
- 首页由 `pages/brand-home.tsx` 和 `components/home-portal.tsx` 组合，分别负责正文和首屏过渡。
- CSS 三份：`home-redesign.css`(1941 行) + `home-portal.css`(788 行) + `reference-home.css`(224 行)，类名 `xy-home/reference-*/portal-*` 三套体系。
- 无 Canvas 动效；代码示例块用自有 `code-example.tsx`。

**逐项对照与改动点**
1. 按现有首页组件的分工逐段复核，保留滚动过渡、暂停与减少动态效果偏好。
2. 分区对齐：按 myapis 8 个分区 重排信息架构；Hero 增加 cosmic canvas 场景（可移植 `mountCosmicScene` 与 `--sx-shine` 系列变量）。
3. 字体/字号：标题接入 `--sx-display`/`--sx-head` 与 `text-hero/text-section` clamp 体系，替换现有硬编码 `font-size`。
4. `IntegrationCodeSection` 替换 StarHub `code-example.tsx` 的首页用法（`code-example` 其他页面用法保留至 Docs 模块统一处理）。
5. VendorMarquee/Capabilities 等无对应物的区块按 myapis 组件移植，接入 StarHub 的平台 catalog 数据源。
6. 滚动感知 PublicHeader overHero 行为与首页 Hero 高度联动（`useHomeScroll`）。

---

## 模块 3：认证（Auth）

**myapis 目标形态**（`features/auth/`）
- 独立路由页面：`LoginPage`(601 行)、`RegisterPage`(605 行)、`ForgotPasswordPage`(420 行)、`LegalPage`，另有 99 行的轻量 `AuthModal`；公共布局 `AuthLayout`，组件含 `PasswordInput`、`AuthCaptchaPlugin`、`RedirectBanner`。
- 表单用受控组件 + 专用 hooks（`useVerificationCode` 验证码倒计时、`useAuthNamespace`），支持邮箱/手机双通道（`normalizePhone` + phoneProfile）、captcha token 生命周期管理。
- 样式集中 `auth.css` 仅 220 行，输入/按钮复用 `@myapis/ui` 的 Input/Button/FormField。

**StarHub 现状**
- 单文件巨块：`pages/auth/auth-dialog.tsx` 1191 行 + `auth-dialog.css` 537 行，Radix Dialog 形态（`.auth-backdrop/.auth-dialog-header/.auth-wordmark` 等私有类名）。
- 登录/注册/找回混在一个对话框状态机里；另有 `phone-code-fields.tsx` + `phone-code-fields.css`、`staff-security-setup.tsx`（2FA 设置）分散在 features。
- 字段错误/hint 用 `.auth-field-error/.auth-field-hint` 自绘，未走统一 FormField。

**逐项对照与改动点**
1. 拆分为页面级路由：`/login`、`/register`、`/forgot`（及 reset）独立页面 + `AuthLayout`；保留弹窗形态时用 99 行级 `AuthModal` 薄壳。
2. 1191 行的 auth-dialog 按职责拆出 `PasswordInput`、验证码 hook、重定向横幅；密码强度复用 ui `PasswordStrength`。
3. 表单控件全部换 `@myapis/ui` 的 Input/FormField/Button，删除 `auth-dialog.css` 中重复的控件样式（预估可删 300+ 行）。
4. 手机验证码：`phone-code-fields` 对齐 ui 的 `PhoneInput` + `SmsCodeInput` 组合。
5. 2FA/员工安全设置页迁入账号中心 Security 区（见账号模块）。
6. i18n：auth 文案独立命名空间（myapis `useAuthNamespace` 模式）。

---

## 模块 4：模型广场与详情（Models）

**myapis 目标形态**（`features/models/`）
- `ModelsPage.tsx`(579 行) + `ModelDetailPage.tsx`(425 行)，单一 `models.css` 242 行。
- 组件化：`ModelCardItem`/`ModelListRow`（卡片与列表双视图）、`FavoriteButton` + `useModelFavorites` 收藏、`CompareTray`+`CompareModal` 多模型对比、`GroupPriceTable` 分组价格、`PriceComparisonBlock`、`ModelDailyStatus`、`ModelCodeExamples`、`VendorMark`。
- 数据 hooks：`useModelsData`、`useCatalogPages`。

**StarHub 现状**
- `pages/models/index.tsx` 1019 行 + `detail.tsx` 1077 行，页面内大量内联区块。
- CSS 牵扯 6 个文件共 ~1860 行（`model-pricing/access-center/catalog-browser/catalog-aligned/directory-price/model-id-copy`），与组件 `catalog-price-summary.tsx`、`catalog-price-comparison.tsx`、`directory-price.tsx`、`model-id-copy.tsx`、`vendor-mark.tsx`、`tier-model-picker.tsx` 交叉引用。
- 无收藏、无对比 tray；价格展示逻辑（`plaza-pricing`、`model-pricing` lib）与视图耦合。

**逐项对照与改动点**
1. 页面拆分：index 拆出 `ModelCardItem/ModelListRow`，detail 拆出 `GroupPriceTable/ModelCodeExamples/ModelDailyStatus`。
2. CSS 六合一：`model-pricing/access-center/catalog-browser/catalog-aligned/directory-price/model-id-copy` 收敛为单个 `models.css`（目标 ≤300 行），控件样式移交 ui 组件。
3. 新增能力：收藏（`useModelFavorites`）、对比托盘 `CompareTray` + `CompareModal`，复用 StarHub 现有 `catalog-price-comparison.tsx` 的数据逻辑。
4. `VendorMark`/`ModelIdCopy` 保留功能但改用 myapis 同名组件的样式与结构（`vendor-mark.css`/`model-id-copy.css` 删除）。
5. 价格摘要：`catalog-price-summary.tsx`/`directory-price.tsx` 对齐 `PriceComparisonBlock`/`GroupPriceTable` 的表格样式（走全局 `tables.css`）。
6. 详情页接入 `ModelCodeExamples`（与 Docs 的代码示例统一组件）。

---

## 模块 5：文档页（Docs）

**myapis 目标形态**（`features/docs/`）
- `DocsPage.tsx` 400 行：左侧目录 + MDX 渲染内容区；`mdxParser.ts` + `MdxRenderer` 自研轻量 MDX 渲染；内容文件按语言分目录（`content/{ar,en,ko,zh}`）。
- 内嵌数据组件：`ErrorCodesTable`（错误码表，数据源 `errors.gen.json`）、`PublicModelsTable`；样式集中 `docs.css` 346 行。

**StarHub 现状**
- `pages/docs/index.tsx` 单文件 1808 行，指南内容以 TS 字符串内联（`claude-code-guide.ts` 等 4 个 ts 内容文件），样式依赖全局 `product.css` 与 refinement。
- 代码示例复用 `features/code-example.tsx`，但样式与 Docs 耦合在全局 CSS 中。

**逐项对照与改动点**
1. 内容外置：将 4 个内联 guide ts 拆为按语言分目录的内容文件（md/mdx），接入 `mdxParser`+`MdxRenderer` 等价实现。
2. 页面骨架换成 myapis DocsPage 的「侧目录 + 内容 + 锚点高亮」布局，样式收敛到单一 `docs.css`。
3. 新增 `ErrorCodesTable`（对齐后端错误码）与 `PublicModelsTable` 复用模型目录数据。
4. 删除 product.css 中的 docs 相关规则（迁移后预估可删数百行）。

---

## 模块 6：状态页（Status）

**myapis 目标形态**（`features/status/`）
- `StatusPage.tsx` 689 行 + `status.css` 396 行；组件：`Announcements`、`IncidentCard`、`ModelStatusRow`、`StatusLegend`、`CalculationRulesDialog`、`VendorBadge`；数据 hook `useStatusData`。
- 使用 token `--status-good/warn/serious/critical/empty` 五色体系渲染可用性条。

**StarHub 现状**
- `pages/status.tsx` 607 行 + `status.css` 614 行，另有 `features/incident-list.tsx`、`public-status-observations.tsx` 两个外挂组件，样式分散（`incident-list.css`、`public-status-observations.css`）。
- 状态色为本地硬编码，未走 `--status-*` token。

**逐项对照与改动点**
1. 三合一：`incident-list`、`public-status-observations` 并入 StatusPage 组件树（对应 `IncidentCard`/`Announcements`），删除两个独立 CSS。
2. 状态色全面切换到 `--status-*` token（含暗色），删本地色值。
3. 可用性条对齐 `ModelStatusRow` + `StatusLegend` 结构；新增 `CalculationRulesDialog`（可用性口径说明）。
4. 数据层合并为单个 `useStatusData` 等价 hook。

---

## 模块 7：控制台总览（Overview）

**myapis 目标形态**（`features/overview/`）
- `OverviewPage.tsx` 221 行，组装：`BalanceMetrics`（余额/用量指标卡 184 行）、`OverviewTrend`（趋势图 126 行）、`Onboarding`（新手引导 86 行）、`AccountActivity`；样式集中 `overview.css` 650 行；图表用 ui 图表包。

**StarHub 现状**
- `console-overview.tsx` 1046 行 + `console-overview.css` 899 行，另依赖全局 `console-redesign.css`(1958 行) 中的总览规则；`overview-recent-calls.tsx`、`console-time.tsx` 外挂。
- 指标卡/趋势用 recharts 直绘，样式类 `.console-*` 私有。

**逐项对照与改动点**
1. 页面拆分为 `BalanceMetrics/OverviewTrend/Onboarding/AccountActivity` 四块；`overview-recent-calls` 并入 `AccountActivity`。
2. 趋势图换 ui `TrendChart`/`MiniBars`，删本地 recharts 定制样式。
3. `console-overview.css` 收敛（目标 ≤400 行），卡片/网格走 token + utility；`console-redesign.css` 中总览相关规则删除。
4. `console-time`（时区切换）保留功能，样式迁入顶栏或概述页工具行。

---

## 模块 8：密钥管理（Keys）

**myapis 目标形态**（`features/keys/`）
- `KeysPage` 220 行（列表页骨架）+ `KeyList` 356 行 + `KeyDetail` 378 行 + `KeyEditor` 549 行 + `KeyDialogs` 238 行 + `KeyBudget`/`KeyMenu`/`KeyIcon`/`Parts`；数据与格式化在 `data.ts/form.ts/format.ts/keySummary.ts`。
- 预算、模型访问、额度展示均为子组件；表格走 ui `DataTable`。

**StarHub 现状**
- `key-list.tsx` 992 行 + `key-list.css` 814 行；`create-key.tsx`/`edit-key.tsx` 只是壳，实际编辑逻辑在 `native-key-form.tsx`(大表单) 与 `key-model-access.tsx`(341 行)；`token-quota-details.tsx` 425 行、`key-recent-usage.tsx`、`key-task.css` 435 行外挂。
- 列表为自绘表格，未用统一 DataTable。

**逐项对照与改动点**
1. 结构对齐：`KeysPage/KeyList/KeyDetail/KeyEditor/KeyDialogs` 拆分；`native-key-form` 重组为 `KeyEditor`（表单控件换 ui Input/Select/FormField）。
2. `key-model-access.tsx` → 对齐 `keyAccess` 子组件 + ui `ModelPicker`；`token-quota-details` → `KeyBudget` + ui `QuotaMeter`。
3. `key-recent-usage` 并入 `KeyDetail`。
4. 列表换 ui `DataTable`，删除 `key-list.css` 中表格自绘（与 `key-task.css` 合计可删 ~1000 行）。
5. 密钥创建后的一次性展示对齐 `KeyDialogs`（`manual-copy-dialog.tsx` 合并进来）。

---

## 模块 9：Playground

**myapis 目标形态**（`features/playground/`）
- `Playground.tsx` 486 行 + `Parameters.tsx` 183 行（参数面板）+ `ResultPanel.tsx` 208 行（结果/代码片段 `snippets.ts`）；样式 `playground.css`；请求层 `request.ts/gateway.ts` 独立。

**StarHub 现状**
- `request-playground.tsx` 单文件 1799 行 + `request-playground.css` 1030 行，参数、结果、代码片段全部内联。

**逐项对照与改动点**
1. 拆为 `Playground/Parameters/ResultPanel` 三组件 + `request/gateway/snippets` 逻辑文件。
2. CSS 1030 行收敛：控件换 ui 组件，布局走 utility，保留少量编辑器定制样式。
3. 代码片段生成对齐 `snippets.ts`（curl/python/node 模板）。

---

## 模块 10：用量与请求记录（Usage）

**myapis 目标形态**（`features/usage/`）
- `UsagePage` 133 行骨架；`Report.tsx` 324（报表）+ `Logs.tsx` 343（请求日志）+ `Filters.tsx` 223（筛选条 ui `FilterBar`）+ `Exports.tsx` 459（导出）+ `ChargeLines/RecordColumns/RecordTiming/RecordRefresh`。
- 表格列定义与数据解耦（`RecordColumns/exportColumns`）。

**StarHub 现状**
- `usage-report.tsx` 1037 行 + `usage-report.css` 560 行；`request-history.tsx` 728 行 + css 326 行；`request-inspector.tsx` 937 行（请求详情检查器）。三者功能与 myapis Report/Logs/RecordTiming 对应但实现自绘。

**逐项对照与改动点**
1. `usage-report` 拆为 `Report + Filters + ChargeLines`，筛选条换 ui `FilterBar` + `DateRangePicker`。
2. `request-history` + `request-inspector` 重组为 `Logs + RecordColumns + RecordTiming + RecordRefresh`，详情用 ui `Drawer`（对齐 myapis `RequestAttemptsDrawer` 的交互）。
3. 导出功能对齐 `Exports.tsx`（列配置 `exportColumns` 与导出逻辑分离）。
4. 三个 CSS 收敛为单一 `usage.css`，表格走全局 `tables.css`。

---

## 模块 11：账单与充值（Billing）

**myapis 目标形态**（`features/billing/`）
- `BillingPage` 骨架；`BalanceCard`（余额卡）、`BalanceTrend`（余额趋势）、`MonthFunds`（月度资金）、`BillingRecords`（记录表）、`TopupForm`（充值表单）、`ExportLedger`（台账导出）、`EntryIcon`；样式集中 `billing.css`；金额展示用 ui `AccountAmount`。

**StarHub 现状**
- `billing-center.tsx` 1580 行 + `billing-center.css` 1215 行；`recharge-flow.tsx` 1098 行 + `recharge-flow.css` 933 行；`money-ledger.tsx` 408 行；`billing-balance-history.tsx`、`frozen-billing-details.tsx` 外挂。

**逐项对照与改动点**
1. 拆分：`billing-center` → `BalanceCard/BalanceTrend/MonthFunds/BillingRecords`；`billing-balance-history`、`frozen-billing-details` 并入对应子组件。
2. `recharge-flow` → `TopupForm`（单页/单弹层，控件换 ui 组件），`recharge-flow.css` 933 行大减。
3. `money-ledger` 对齐 `BillingRecords` + `ExportLedger`，表格走 DataTable。
4. 金额渲染统一 ui `AccountAmount`（方向、货币符号、千分位）。
5. 两个大 CSS 收敛为单 `billing.css`（合计 2148 行 → 目标 ≤500 行）。

---

## 模块 12：账号中心（Account）

**myapis 目标形态**（`features/account/`）
- `AccountPage` 骨架；子区：`Profile`、`Security`（+`SecuritySummary`）、`Credentials`（凭据/密码）、`Devices`、`AccountIdentity`、`AdminTwoFactor`、`Deletion`（注销）；样式集中 `account.css`。

**StarHub 现状**
- 用户侧：`account-center.tsx` 718 行 + `account-center.css` 1179 行，`account-security/phone/deactivation/closure-preview/activity-filters/security-history` 7 个外挂文件。
- 管理侧：`account-detail.tsx` 1240 行 + `account-detail.css` 522 行、`account-directory.tsx` 398 行（账号列表）。

**逐项对照与改动点**
1. 用户账号中心按 `Profile/Security/Credentials/Devices/Deletion` 分区重组；7 个外挂文件并入对应分区。
2. `staff-security-setup`（2FA）并入 `Security`/`AdminTwoFactor`。
3. 管理侧 `account-directory`（列表）走 DataTable + `FilterBar`；`account-detail` 拆为与 myapis `system` 模块账号详情对齐的分区卡片。
4. `account-center.css` 1179 行 + `account-detail.css` 522 行收敛为单 `account.css`。
5. 安全历史/活动筛选换 ui `FilterBar` + DataTable。

---

## 模块 13：服务质量（Quality）

**myapis 目标形态**（`features/quality/`）
- `QualityList` + `QualityDetail` + `DailyTrend` + `UnitTable` + `Parts`；数据 `useQuality`；样式 `quality.css` 单文件。

**StarHub 现状**
- 核验实际加载的 quality-report.css 与 quality-contracts.css，service-quality.css 为待确认的清理候选。

**逐项对照与改动点**
1. 按 `QualityList/QualityDetail/DailyTrend/UnitTable` 重组路由与组件。
2. 先复核质量报告与合同页面实际使用的图表和表格，确认旧样式无引用后再考虑清理。
3. `quality-contracts`（SLA 合约）myapis 无直接对应，保留功能但样式并入 `quality.css`，控件换 ui。

---

## 模块 14：系统管理（System / Admin）

**myapis 目标形态**（`features/system/`，48 个文件）
- 页面级：`SystemOverviewPage`（+`SystemOverviewCharts`）、`SystemAccountsPage`、`SystemModelsPage`、`SystemGroupsPage`、`SystemChannelsPage`、`SystemRequestsPage`、`SystemOpsPage`。
- 业务对话框/面板：`AddChannelModal`、`AddResourceModal`、`EditResourceModal`、`BalanceAdjustModal`、`AccountStatusDialog`、`CatalogControls/CatalogDetails`、`ModelPricingEditor`、`PriceSimulator`、`ReconcilePanel`、`RegionProfileForm`、`GatewaySettings`、`LegalPublisher`、`RequestTable`/`RequestAttemptsDrawer`、`ResourceInstancesTable`；样式集中 `system.css` + `accountList.css`。

**StarHub 现状**
- `pages/admin/index.tsx` 单文件 1618 行做总调度；频道：`channel-workspace.tsx` 887 行 + css 1008 行（另有 channel-* 十余个外挂组件与 CSS）；模型：`standard-models.tsx` 937 行 + css 685 行 + `model-*` 十余个文件；服务组：`service-groups*.tsx/css` 多文件；另有 `gateway-settings.tsx/css`、`synchronization-dashboard`、`configuration-sync`、`audit-log`、`redemption-codes`、`incident-management` 等各自为政。

**逐项对照与改动点**
1. 管理端按 myapis 7 个 System 页面重排路由；`pages/admin/index.tsx` 瘦身为路由表 + lazy。
2. 频道：`channel-workspace` + 外挂组件重组为 `SystemChannelsPage` + `AddChannelModal/EditResourceModal`；`channel-workspace.css` 1008 行收敛。
3. 模型管理：`standard-models` + `model-*` 系列对齐 `SystemModelsPage` + `CatalogControls/CatalogDetails/ModelPricingEditor/PriceSimulator`；价格编辑器复用 ui `CatalogFields/ResourceControls`。
4. 服务组对齐 `SystemGroupsPage`（`GroupAccessEditor`）。
5. 网关设置：`gateway-settings.tsx` 对齐 `system/GatewaySettings` + ui `GatewaySettings` 业务组件；`sms-configuration` 保留为设置子区，样式并入。
6. 请求巡检对齐 `SystemRequestsPage` + `RequestAttemptsDrawer`。
7. 对账/财务报表对齐 `ReconcilePanel`（见财务模块）。
8. 各 `*.css`（channel/standard-models/service-groups/gateway-settings/sync 等，合计数千行）收敛到 `system.css` 单一文件。

---

## 模块 15：财务门户（Finance）

**myapis 目标形态**：无独立 finance portal；财务能力在 `system/ReconcilePanel`（对账）与 `billing`（台账导出）中。

**StarHub 现状**
- `pages/finance/index.tsx` 壳 + `finance-overview.tsx` 348 行 + `finance-reconciliation.tsx` 627 行 + `finance-history.tsx` 477 行，配 `finance-overview.css`、`finance-reconciliation.css`、`money-ledger.css`。
- 权限模型：`canReadFinance` 独立角色入口。

**逐项对照与改动点**
1. 决策点：保留独立 finance portal，或将三页并入控制台 System 区（对齐 myapis 拓扑）。建议并入 System，减少一套壳。
2. `finance-reconciliation` 对齐 `ReconcilePanel`（面板式、DataTable、ui 控件）。
3. `finance-overview/history` 的指标卡与图表换 token + ui 图表；CSS 收敛进 `system.css`/`billing.css`。

---

## 模块 16：StarHub 独有模块（myapis 无直接对应）

这些模块没有一对一目标，但仍需按 token + ui 组件 + 集中样式 的规则对齐，样式各自收敛为单文件、控件换 ui：

| StarHub 模块 | 文件 | 对齐要点 |
|---|---|---|
| 资源库存/发布 | `resource-inventory*`、`resource-publication*`、`resource-placement-manager`、`resource-binding-*`、`resource-entry-sync`、`resource-regions` | 对应 myapis `AddResourceModal/EditResourceModal/ResourceInstancesTable/RegionProfileForm` 的部分能力；表格化 + DataTable；多个 css 合并为 `resources.css` |
| 路由/亲和性 | `resource-routing`、`routing-affinity-*`、`routing-fleet`、`routing-tier-events`、`routing-diagnostics`、`routing-sync-status`、`channel-routing-notice` | 编辑器类对齐 ui `Form/Dialog`；css 合并为 `routing.css` |
| 事件管理 | `incident-management.tsx` 669 行 + `incident-list` | 对齐 status 模块组件（IncidentCard），管理表格走 DataTable |
| 兑换码 | `redemption-codes.tsx` 590 行 | DataTable + FilterBar + Dialog；css 收敛 |
| 审计日志 | `audit-log.tsx` 406 行 | DataTable + FilterBar + DateRangePicker；css 收敛 |
| 任务插件 | `task-plugins.tsx` 437 行 + `task-plugin-channel` | 表格/表单控件换 ui |
| 区域运行 | `region-profile-dashboard`、`region-runtime-control` | 对齐 `RegionProfileForm` 风格；css 合并 |
| 上游用量/保护 | `upstream-usage-*`、`upstream-protection` | 图表换 ui 图表包；css 收敛 |
| 同步/配置 | `synchronization-dashboard`、`configuration-sync` | 对齐 myapis `SystemOpsPage`；css 合并入 system.css |
| 设置类 | `gateway-settings`、`sms-configuration`、`settings-pricing`、`server-*-pricing`、`video-pricing-editor`、`model-pricing-admin` | 对齐 `GatewaySettings` + ui `GatewaySettings/ResourceControls`；多个 css 合并为 `settings.css` |
| 其他组件 | `demo-scenarios`、`extension-page`、`form-specimens`、`design-system` 页 | 保留为内部工具页，样式接入 token（不做精修） |

---

## 模块 17：基础设施收尾（Tokens / UI 包 / i18n / 图表 / 构建）

1. **Tokens**：`src/tokens/theme.css` 全量替换为 myapis `tokens.css` 方案；新增 `styles/tailwind.css`（v4 `@theme inline` 映射）、`styles/tables.css`、`styles/typography.css`、`styles/shadows.css`。
2. **UI 组件包**：将 myapis `packages/ui/src/components` 的 40+ 组件移植到 `src/components/ui`（或建 workspace 包），现有 6 个文件被替换；业务组件（`AccountAmount/CatalogFields/GatewaySettings/ModelPicker/PhoneInput/PasswordStrength` 等）按需在 features 内重建。
3. **图表**：recharts 直用 → ui 图表包（`TrendChart/MiniBars/QuotaMeter/ShareChart/CalendarStrip/HourStrip`），`model-request-trend.tsx` 等逐个替换。
4. **i18n**：单实例 → 命名空间分包（`common/shell/auth/keys/...`），`check:i18n` 脚本适配新结构。
5. **暗色**：token 双套就绪后，逐页清除手写色值，验证 `[data-theme="dark"]`。
6. **构建升级**：Tailwind v4、React 19、react-router 8、（可选）pnpm workspace；升级后跑 `go build ./... && go test ./...` 与 web 侧 `typecheck/test:unit` 全量验证。
7. **测试**：现有 40+ 个 `test:browser:*` 脚本的选择器依赖旧类名（`.xy-*` 等），需随 DOM 结构变更批量更新；myapis 使用 vitest browser 模式，可逐步迁移。

---

## 对照完成度总结

- 已对照模块：壳层、首页、认证、模型、文档、状态、总览、密钥、Playground、用量、账单、账号、质量、系统管理、财务、独有模块、基础设施，共 17 个。
- 预估可删除手写 CSS：≥ 12000 行（`product.css`/`console-redesign.css`/`home-redesign.css`/`billing-center.css`/`recharge-flow.css`/`service-quality.css`/`account-center.css`/`channel-workspace.css`/`request-playground.css`/`key-list.css` 等十大文件合计已超 1.2 万行）。
- 优先级建议：基础设施（token+ui+壳）→ 高频页面（总览/密钥/用量/账单）→ 公共页（首页/模型/文档/状态）→ 管理端 → 独有长尾模块。

---

# 实现状态核实（2026-12-18 复核）

以前按 MyAPIs-Demo.html 完成的专项工作与本次 T-main 对照都已进入当前工作区。以下按实际页面能力记录，具体证据及边界见文末两轮核验。

## 逐模块状态

| 模块 | 状态 | 证据与剩余工作 |
|---|---|---|
| 1 壳层 | 部分对齐 | 工作台已挂载 ProductSearch、跳转正文、响应式侧栏、时钟及余额入口。搜索内容、账户提示仍需逐项比对 |
| 2 首页 | 待逐区复核 | BrandHome 使用 HomePortal，二者组成同一首页。按参考项目八个分区比对滚动与动效 |
| 3 认证 | 部分对齐 | 已有首页认证弹窗及独立入口，核验了尺寸，仍需逐状态复核 |
| 4 模型 | 部分对齐 | 已有供应商标记、复制、价格摘要与卡片布局。收藏和多模型对比单列 |
| 5 文档 | 部分对齐 | 已增加宽屏目录、锚点和高亮。内容组织及错误码表仍需复核 |
| 6 状态页 | 部分对齐 | 已适配工作台入口，状态统计、公告与观测详情待核验 |
| 7 总览 | 部分对齐 | 已调整正文容器和卡片，图表与近期调用待双项目比对 |
| 8 密钥 | 部分对齐 | 表格已有容器查询与紧凑布局，需继续核实列数和字段差异 |
| 9 Playground | 部分对齐 | 1024px 起参数栏 260px，1536px 起三栏。仍需对比各面板内部样式 |
| 10 用量 | 部分对齐 | 已调整正文容器，报表、历史和详情仍需逐页比对 |
| 11 账单 | 已局部实测 | 充值预设和输入区在 640px 切换，顶部与中部在 1280px 切换。首轮与第二轮实测分别记录 |
| 12 账号中心 | 部分对齐 | 主网格随视口切换，1536px 起右栏 360px，账号各状态待比对 |
| 13 质量 | 待复核 | 实际加载 quality-report.css 和 quality-contracts.css，按这两份样式估算工作量 |
| 14 系统管理 | 部分对齐 | 已有渠道与模型编辑等专项调整，按权限和实际入口核实其余页面 |
| 15 财务 | 待复核 | 保留独立入口，按财务角色比对账务内容与操作 |
| 16 独有模块 | 部分调整 | 已有资源双视图等专项工作，按扩展区域单独验收 |
| 17 基础设施 | 部分调整 | 已引入兼容颜色变量与布局规格。依赖升级和样式清理独立评估 |

## 结论

原 17 个模块提供范围索引。实施前先核对最新源码、实际加载的样式及浏览器证据。保留已有业务功能和历史入口，避免因缺少同名组件而重复开发。

---

## 补充复核｜前端样式与布局对齐的修正建议（2026-12-17）

**建议保留前文 17 个模块作为页面清单，按本节修正现状判断、改造范围和验收标准。** 本次目标是让 StarHub 的页面布局、排版、组件外观、响应式表现和交互细节与参考项目一致，同时保持现有业务能力、权限和访问路径。前文与本节冲突的实施建议，以本节复核结果为准。

本次核对了 [StarHub 前端](../web/src/)、参考项目的 [Web 应用](../../myapis-T-main/web/apps/web/src/)、[独立管理端](../../myapis-T-main/web/apps/admin/src/) 和 [共享 UI 包](../../myapis-T-main/web/packages/ui/src/)。以下尺寸来自源码声明，尚未进行浏览器并排截图或计算样式核验。涉及最终显示效果的结论仍需按页面验证。

### 1. 先修正现状判断，避免重复开发或误删

| 对应模块 | 源码复核结果 | 建议调整 |
|---|---|---|
| 1 · 壳层与导航 | 控制台和管理端已共用 [WorkspaceLayout](../web/src/components/workspace-layout.tsx)，[ManagementNavigation](../web/src/components/management-navigation.tsx) 重新导出了 WorkspaceNavigation。工作台已挂载 ProductSearch，支持 Ctrl/⌘+K，也已有侧栏折叠记忆、移动抽屉、焦点返回和 Esc 关闭 | 沿用共享布局，重点对齐导航分组、激活态、搜索面板内容、头像菜单、窄屏默认折叠和跳转至正文。保留管理子导航及已有深链接 |
| 2 · 首页 | [BrandHome](../web/src/pages/brand-home.tsx) 将正文作为子内容传入 [HomePortal](../web/src/components/home-portal.tsx)，后者负责首屏、滚动过渡及动效控制。两者共同构成当前首页 | 按首屏与正文分工逐段调整，保留滚动定位、暂停动效和减少动态效果偏好。删除旧样式前先确认实际引用 |
| 3 · 认证 | 目标 [认证路由](../../myapis-T-main/web/apps/web/src/features/auth/route.tsx) 通过 [HomeAuthModalRoute](../../myapis-T-main/web/apps/web/src/features/auth/AuthModal.tsx) 在首页上方展示登录、注册、找回表单。StarHub 已采用相同呈现方式 | 保留当前弹窗、登录后返回地址及 /forgot-password 等入口，优先对齐遮罩、卡片、表单间距、错误提示和弹窗内部滚动 |
| 4～6 · 模型、文档、状态 | StarHub 已有模型卡片与列表切换、[文档侧目录和正文](../web/src/pages/docs/index.tsx)、[状态统计规则与逐模型观测](../web/src/pages/status.tsx)。事件公告与逐模型观测承载不同信息 | 对齐卡片、价格表、目录高亮和状态色。统计规则可从折叠说明改为弹窗。模型收藏和多模型对比单列为功能需求 |
| 7 · 总览 | [ConsoleTimeZone](../web/src/components/console-time.tsx) 显示当前展示时区及回退状态，已挂载在共享工作台 | 对齐时区提示位置、指标卡、趋势和近期调用，保持既有展示时区与统计口径 |
| 8 · 密钥 | 目标 [KeyList](../../myapis-T-main/web/apps/web/src/features/keys/KeyList.tsx) 用 article 和 CSS Grid 排列各行，通过容器查询重排。StarHub 已能在窄屏将表格行转为网格。ManualCopyDialog 由应用根节点挂载 | 以可用宽度和字段顺序为对齐依据，保留表格语义、键盘操作及全局复制兜底，取消强制换用 DataTable 的要求 |
| 9～10 · Playground、用量 | [Playground](../web/src/features/request-playground.tsx) 已复用 playground-stream、playground-conversation、api/playground 和 request-contract。目标用量日志在 Logs.tsx 内使用原生表格和 Drawer | 优先调整参数区、结果区、筛选条与详情抽屉。保留请求构造、流式处理、历史回放和失败诊断逻辑 |
| 11 · 账单 | [BillingCenter](../web/src/features/billing-center.tsx) 还加载了前文漏列的 [billing-dashboard.css](../web/src/features/billing-dashboard.css)，已有余额卡、充值区和趋势布局。目标 TopupForm 内嵌于账单顶部 | 先对齐卡片比例、换行断点和表单密度，保留后续独立充值与订单确认流程 |
| 13 · 服务质量 | 在当前前端源码中未找到 service-quality.css 的引用。[QualityReport](../web/src/features/quality-report.tsx) 和 [QualityContracts](../web/src/features/quality-contracts.tsx) 分别引入各自样式 | 先核对实际加载的两份 CSS。旧文件单列为清理候选，不能用其 1319 行推断当前页面样式工作量 |

目标 [HomePage](../../myapis-T-main/web/apps/web/src/features/home/HomePage.tsx) 实际渲染 **8 个分区**，顺序为 Hero → VendorMarquee → Statement → Workflow → Capabilities → IntegrationCode → ModelShowcase → ClosingCta。首页导航的滚动阈值由 [PublicHeader](../../myapis-T-main/web/apps/web/src/features/shell/components/PublicHeader.tsx) 自己计算，滚动超过 24px 进入已滚动态，在滚动距离达到 420px 和视口高度 72% 中的较大值时离开首屏态。正文过渡由 useHomeScroll 负责，两者需要分别验收。

### 2. 模块 14～16 补齐独立管理端对照

参考项目同时提供 [控制台内嵌管理页](../../myapis-T-main/web/apps/web/src/features/system/route.tsx) 和 [独立管理端](../../myapis-T-main/web/apps/admin/src/app/router.tsx)。前者适合参考工作台内的导航和页面结构，后者提供完整的业务页面。建议按任务选择参考界面，保留 StarHub 已有的管理入口、子页签和兼容跳转。

| StarHub 页面 | 补充参考来源 | 重点对齐 |
|---|---|---|
| 运营看板、账号列表及详情 | [admin-business](../../myapis-T-main/web/apps/admin/src/features/admin-business/route.tsx) 下的 OperationsDashboardPage、AccountsListPage、AccountDetailPage | 指标层级、筛选区、表格密度和详情分区 |
| 财务对账 | admin-business 的 [ReconciliationPage](../../myapis-T-main/web/apps/admin/src/features/admin-business/components/ReconciliationPage.tsx) 与 Web 端 ReconcilePanel | 账号及日期筛选、差异明细、操作反馈 |
| 模型管理、服务分组 | [admin-catalog](../../myapis-T-main/web/apps/admin/src/features/admin-catalog/route.tsx) | 目录列表、价格编辑、分组配置 |
| 渠道与资源 | [admin-resources](../../myapis-T-main/web/apps/admin/src/features/admin-resources/route.tsx) | 渠道列表、资源详情、编辑与确认 |
| 同步、事件公告、地区档案、审计日志 | [admin-ops](../../myapis-T-main/web/apps/admin/src/features/admin-ops/route.tsx) 的 Sync、Incidents、Region、Audit | 状态分组、筛选、历史记录和详情弹窗 |

上述页面应从“无直接对应”重新归入“有参考页面，需核对字段与操作差异”。对于资源发布、路由亲和性、上游保护、任务插件等扩展功能，可复用相近页面的布局与控件，保留 StarHub 的专有操作。

### 3. 把视觉差异落实到尺寸和断点

下表以默认字号和常规桌面状态为基准。各页面仍需检查局部覆盖、侧栏状态及语言对实际可用宽度的影响。

| 项目 | StarHub 当前声明 | myapis 目标声明 | 处理建议 |
|---|---|---|---|
| 桌面侧栏展开 / 折叠 | 224 / 60px | 224 / 60px | 保留 |
| 移动抽屉 | 280px，最大宽度为视口减 40px | 相同 | 保留 |
| 控制台顶栏 | 64px | 64px | 保留高度，核对毛玻璃、分隔线与按钮间距 |
| 普通导航项 | 最小高度 40px，圆角 8px，图标 16px | 高度 40px，圆角 10px，图标 16px | 调整圆角和激活态，单独检查嵌套项与长文案 |
| 中等桌面宽度 | 主要按已保存偏好折叠 | 1024～1279px 且用户未手动选择时自动折叠 | 补齐默认行为，保留用户明确选择 |
| 顶栏搜索 | 宽 220px，低于 1280px 收为图标 | 宽 200px，低于 768px 收为图标 | 联合检查面包屑、余额与语言按钮的可用空间 |
| 总览、密钥、账单主容器 | 最大宽度 1524px，桌面顶部留白 32px | 最大宽度 1540px，顶部留白 28px | 统一容器规则，核对超宽屏左右留白 |
| 默认认证弹窗 | 最大宽度 460px，圆角 22px | 最大宽度 416px，圆角 20px | 对齐普通表单，单独验证注册长表单和协议内容 |
| 密钥列表重排 | 视口宽度 1200 / 600px | 容器宽度 920 / 570px | 在同一视口展开、折叠侧栏，验证字段顺序与操作可见性 |
| 账单顶部布局 | 5∶7，宽度大于 1100px 时双栏 | 5∶7，宽度达到 1280px 时双栏 | 保留比例，重点检查 1101～1279px 区间 |
| 浅色 / 深色主色 | #514FE0 / #A6A3FF | #4C54D9 / #8B97FF | 按主题统一主色、悬停、选中及焦点状态 |

主要依据为 StarHub 的 [工作台样式](../web/src/components/workspace-layout.css)、[总览样式](../web/src/features/console-overview.css)、[密钥样式](../web/src/features/key-list.css)、[认证样式](../web/src/pages/auth/auth-dialog.css)，以及目标的 [ConsoleShell](../../myapis-T-main/web/apps/web/src/features/shell/components/ConsoleShell.tsx)、[侧栏响应式逻辑](../../myapis-T-main/web/packages/ui/src/components/useResponsiveSidebar.ts)、[密钥样式](../../myapis-T-main/web/apps/web/src/features/keys/keys.css)、[账单样式](../../myapis-T-main/web/apps/web/src/features/billing/billing.css) 和 [认证样式](../../myapis-T-main/web/apps/web/src/features/auth/auth.css)。

### 4. 设计变量与全局样式的迁移边界

**优先处理同名变量的值格式冲突。** StarHub 的 [theme.css](../web/src/tokens/theme.css) 让 --surface、--canvas 等变量解析为完整颜色，旧规则直接使用 `background: var(--surface)`。目标 [tokens.css](../../myapis-T-main/web/packages/ui/src/styles/tokens.css) 存放 RGB 三元组，消费方式是 `background: rgb(var(--surface))`。直接覆盖变量会让现有声明失效。建议先用独立的 RGB 变量承载目标色值，再向旧样式提供完整颜色别名。暗色作用域同步更新原始值及相关别名，逐页核对后再移除兼容层。

迁移时还需核对目标 [app/styles.css](../../myapis-T-main/web/apps/web/src/app/styles.css)、[tailwind.css](../../myapis-T-main/web/packages/ui/src/styles/tailwind.css) 和 [tables.css](../../myapis-T-main/web/packages/ui/src/styles/tables.css)。其中的控制台背景光晕、导航激活指示条、公共页容器、首页局部强制深色、标题字距、表头与单元格间距都会影响最终观感。StarHub 的 [main.tsx](../web/src/main.tsx) 还依次引入 theme、system、product、refinement、select-controls 等全局样式，页面又有局部覆盖。应结合浏览器计算样式确认最终生效规则，分别验证明暗主题、RTL、焦点和减少动态效果。

### 5. 保留业务边界，分开评估工程升级

- **财务访问。** [角色判断](../web/src/lib/system-access.ts) 中 canReadFinance 包含财务、管理员和 Root，isAdmin 仅包含管理员和 Root。保留 /finance 与 /console/system/finance 各自的权限入口。两处已复用 FinanceOverview，可共享布局与控件。若直接并入管理员专属路由，财务角色可能失去访问入口。
- **员工强制安全设置。** [RequireAuth](../web/src/main.tsx) 在 securitySetupRequired 时优先返回 StaffSecuritySetup。保留该拦截流程，账号中心可复用表单外观，不能成为唯一设置入口。
- **金额和订单。** 保留纳美元精度、小额提示、冻结与释放明细、历史费率及支付确认流程。调整金额排版、卡片和图表时，保持现有计算、入账与导出口径。
- **密钥、用量与质量。** 保留授权范围、配额周期、请求失败诊断、结算恢复、合同核算和精确日志跳转。窄屏重排后仍需能访问所有关键字段与操作。
- **工程升级。** React 19、Router 8、pnpm workspace、i18n 命名空间重组、MDX 内容迁移和测试框架切换独立评估。Tailwind v4 可按目标组件复用程度决定，现有图表可先统一坐标轴、配色、尺寸和提示框。新增收藏、对比托盘等产品能力另行确认范围。

### 6. 重新评估 CSS 工作量

本次按源码目录递归统计 .css 文件及物理行数。components 和 features 是 StarHub 总量的子集。参考项目统计分列 Web 应用与 UI 包，未包括独立管理端和组件内工具类。

| 统计目录 | CSS 文件数 | 物理行数 |
|---|---:|---:|
| StarHub · web/src | 90 | 35,514 |
| StarHub · web/src/components | 38 | 21,663 |
| StarHub · web/src/features | 49 | 12,144 |
| myapis · web/apps/web/src | 18 | 7,839 |
| myapis · web/packages/ui/src | 14 | 1,246 |

前文列举的十份 CSS 共 14,137 行。该数字只反映文件规模，无法据此推导至少可删除 12,000 行。目标项目也保留了 keys.css（731 行）、overview.css（650 行）、billing.css（648 行）等专用样式。建议撤销固定删行量、单文件上限和每模块强制合并为一份 CSS 的要求。清理时区分未引用文件、重复控件样式、跨页共享规则及必要的页面布局，逐项验证替代关系。

### 7. 建议实施顺序与验收方式

1. **建立基线。** 记录双方对应路由、角色、主题、语言、视口、侧栏状态和数据场景。对当前页面截图，标注已一致项、差异尺寸、受影响组件与必须保留的操作。
2. **统一基础样式和共享布局。** 先处理颜色兼容、字体、圆角、阴影和间距，再调整工作台、公共导航、按钮、表单、表格、弹窗和抽屉。
3. **选择三个样板页面。** 总览验证指标卡与趋势图，密钥验证容器重排和行内操作，账单验证分栏、表单及精确金额。样板通过后，再推广到用量、账号、Playground、质量和公共页面。
4. **补齐管理端与特有业务。** 按两套参考界面的页面映射逐项处理，最后清理已被替代的旧样式并回归现有浏览器用例。

每个模块建议补一张验收表，分别记录目标页面、StarHub 页面、已一致项、需调整参数、业务保留项、截图证据和验证结果。桌面与移动端可选用 1920、1440、1280、1024、768、390、320px，另在发生布局切换的断点两侧补测。密钥列表按容器实际宽度检查，账单重点检查 1101～1279px。覆盖浅色与深色、中英韩及阿拉伯文 RTL、加载与空数据、出错与重试、键盘焦点返回、长文本和大金额。以实际渲染、交互可达和原有业务回归结果判断完成度。

---

## 对齐实施与验收细则｜如何验证共有页面与参考项目一致（2026-12-17）

**目标是让每个共有区域都有唯一的参考界面、可测量的参数和可重复的验收场景。** 上一节的源码复核解决了哪些地方需要调整，本节进一步规定实施与验收方法。前文 17 个模块继续作为范围索引。第 1 至 9 项给出参考规格和验收方法，第 10 项记录本轮代码改动、实测结果和未覆盖范围。

### 1. 先确定哪些区域可以逐像素比较

| 分类 | 适用范围 | 验收方式 |
|---|---|---|
| A · 双方共有 | 相同入口、相同业务状态下的导航、容器、卡片、表格、表单、弹窗、图表等 | 对照目标截图、元素位置和计算样式，逐项核验正常及交互状态。只在固定环境下对应区域未屏蔽且差异像素为零时，记录为逐像素一致 |
| B · 共有页面中的扩展 | 时区提示、管理子导航、额外的权限字段、冻结明细、充值订单、SLA 合同等 | 共有部分按 A 类验收。扩展部分明确放置区域、触发方式及对周围布局的影响，分别检查收起、展开与无权限状态 |
| C · StarHub 独有 | 独有的资源发布、路由亲和性、上游保护、任务插件操作等 | 指定最接近的参考组件和页面类型，检查设计规范、响应式、键盘操作和业务回归，单独报告结果 |

先按页面列出区域和分类，再开始改造。不可在看到差异图后临时把失败区域划入 B 或 C 类。保留扩展业务时，优先复用目标已有的工具栏、详情抽屉或页签。确需增加内容高度时，记录插入点和预期偏移，保留整页截图，避免局部截图掩盖整体错位。目标有而 StarHub 缺少的可见控件，例如模型收藏和多模型对比，应列入功能差异，未实现时不能把整页标成完全一致。

### 2. 固定参考版本、访问入口与外层布局

每个场景记录双方源码版本或目录快照摘要、路由、查询参数、入口、角色、登录态、区域开关、语言、主题和侧栏偏好。目标源码位于 `../myapis-T-main/web`。参考项目更新时保留旧基线，独立审阅新旧差异后再切换，避免把实现侧截图当成新基准。

| StarHub 场景 | 首选参考 | 实施要求 |
|---|---|---|
| 首页、认证、协议 | Web 的 `/`、`/login`、`/register`、`/forgot`、`/reset-password`、`/legal/:doc` | 首页上方显示认证弹窗。StarHub 的 `/forgot-password` 对照目标找回流程，保留原地址、登录返回和取消行为 |
| 直接打开模型、文档、状态 | Web 的 `/models`、`/models/:id`、`/docs`、`/docs/:slug`、`/status` | 使用公共页头、正文、页脚。记录列表进入详情、锚点跳转和返回后的滚动位置 |
| 已登录用户从控制台资源入口进入 | [ConsoleShell 资源链接](../../myapis-T-main/web/apps/web/src/features/shell/components/ConsoleShell.tsx#L235) 与 [PublicLayout](../../myapis-T-main/web/apps/web/src/features/shell/components/PublicLayout.tsx#L21) | 目标在已登录且导航状态含 `inConsole` 时保留工作台。分别验证侧栏进入、站内跳转、浏览器返回、刷新与复制链接新开，检查侧栏、面包屑、页脚和内容宽度。不能只按 URL 选外壳 |
| 用户工作台 | Web 的 `/console`、`/console/keys`、`/console/keys/:id`、`/console/playground`、`/console/usage` 及其 logs、exports 子页、billing、account、quality 各页 | 统一按 Web 工作台量取正文和顶栏位置。新增、编辑、查看详情及筛选后返回各建场景，保留原有兼容跳转 |
| 控制台内嵌管理 | [Web 系统路由](../../myapis-T-main/web/apps/web/src/features/system/route.tsx) 对应的总览、账号、模型、分组、渠道、同步和请求页 | 在 `/console/system/*` 下优先按 Web 外壳和同名业务页验收。既有管理子页、历史入口及权限继续生效 |
| 独立管理业务与财务 | [Admin 业务页](../../myapis-T-main/web/apps/admin/src/features/admin-business/route.tsx)、[Admin 运维页](../../myapis-T-main/web/apps/admin/src/features/admin-ops/route.tsx) | 账号详情、财务对账、事件、区域和审计等使用上一节映射的业务内容。内嵌在控制台时只参考其内容区，独立管理外壳才采用 AdminShell 尺寸。`/finance` 保留财务角色入口，附加归档等区域按 B 类验收 |

**两套容器应分别量取。** [Web ConsoleShell](../../myapis-T-main/web/apps/web/src/features/shell/components/ConsoleShell.tsx#L458) 主体最大宽 1540px，顶部留白 28px，左右内边距随视口在 16、32、40px 间切换。[AdminShell](../../myapis-T-main/web/apps/admin/src/app/components/AdminShell.tsx#L387) 最大宽 1360px，顶部留白 24px，左右内边距为 16 或 32px。两者均在 640px 起使用 32px，Web 在 1536px 起使用 40px。使用默认根字号换算，验收时同时测量容器边界和内部可用宽度。

[工作台](../web/src/components/workspace-layout.tsx) 保留管理子导航，时区信息已移入顶栏的时钟按钮。对照时同时记录顶栏底边、提示区高度、标题顶边及第一张卡片顶边。先比较无提示的默认状态，再验证低余额、账户停用、管理子页签及长时区提示，确认手机上可读、可访问。

### 3. 建立设计参数与组件规格表

按颜色、文字、尺寸、间距、交互状态分别记录目标值、当前值、差值、实际生效规则及验证结果。以下为默认规格，页面传入的尺寸、媒体查询、主题覆盖和内容撑高需要单独检查。测量顺序为全局样式 → 页面容器 → 组件 → 局部状态，先消除共同偏移，再修正单个元素。

| 对象 | 目标源码中的默认规格 | 验收重点 |
|---|---|---|
| 文字 | [主题映射](../../myapis-T-main/web/packages/ui/src/styles/tailwind.css) 定义界面字号 12、13、14、15、16px，正文默认 14px、行高 1.5，首页主标题使用 `clamp(40px, 5.7vw, 82px)` | 记录实际字体、字号、字重、行高、字距、换行数、数字对齐及截断位置 |
| 颜色与表面 | 沿用上一节的 RGB 兼容方案。按画布、卡面、主次文字、边线、主色、状态色、图表色、局部深色分别映射 | 对比亮暗主题下的计算颜色、透明度、渐变、边框、阴影、焦点环及叠加后的最终截图 |
| 圆角 | 卡片 16px、筛选区 18px、页头 20px、窗口 22px、分区 14px、控件 12px、小控件 10px、徽标 9px | 记录具体页面覆盖。例如首页认证弹窗为 20px，不能把所有浮层一律设为 22px |
| [按钮](../../myapis-T-main/web/packages/ui/src/components/Button.tsx) | xs、sm、md、lg 高度依次 28、32、36、44px，单侧水平内边距 8、12、14、20px，字号 12、13、13、15px | 分别检查 primary、secondary、ghost、danger。默认主按钮用 ink 色，悬停才切换强调色，另查深色覆盖、加载图标和文字位置 |
| [输入框](../../myapis-T-main/web/packages/ui/src/components/Input.tsx) 与 [下拉框](../../myapis-T-main/web/packages/ui/src/components/Select.tsx) | 输入框及常规下拉框高 36px，下拉框小号 32px。共用 [控件样式](../../myapis-T-main/web/packages/ui/src/components/shared.ts)，默认圆角 10px | 标签间距、占位色、焦点环、错误边框、提示行占位、下拉菜单宽度与边缘避让 |
| [标准表格](../../myapis-T-main/web/packages/ui/src/styles/tables.css) | 表头基准高 40px、字号 12px，正文行基准高 56px、字号 13px、行高 20px，默认单元格上下 10px、左右 16px | 核对列顺序、数字方向、列宽、行分隔、悬停及键盘焦点、分页位置。多行内容允许自然撑高，密钥列表单独按网格验收 |
| [通用弹窗](../../myapis-T-main/web/packages/ui/src/components/Dialog.tsx) 与 [抽屉](../../myapis-T-main/web/packages/ui/src/components/Drawer.tsx) | 默认宽度分别为 480px 和 560px，标题 17px、行高 26px。认证弹窗单独采用 416px 上限 | 检查遮罩明暗与模糊、边缘留白、标题及关闭按钮、内部滚动、底部操作区、键盘焦点与退出后返回 |
| 其他公共控件 | 对照 [UI 组件目录](../../myapis-T-main/web/packages/ui/src/components/) 中的复选框、开关、页签、日期选择、搜索、徽标、提示和骨架屏 | 对每种实际使用的尺寸和变体记录默认、悬停、按下、键盘聚焦、选中、禁用、加载及错误状态。无此状态的控件标明不适用 |

**字体需要验证实际加载结果。** 参考 [字体入口](../../myapis-T-main/web/packages/ui/src/fonts.ts)，英文 Inter 使用 400、500、600、700，等宽 JetBrains Mono 使用 400、500、600，阿拉伯文和韩文按语言加载 Noto Sans Arabic、Noto Sans KR。截图前等待语言包和字体加载结束，检查中英文混排、韩文长标题、阿拉伯文 RTL、金额与标识符的阅读方向。中文系统回退字体也要记录。相同的 CSS 字体列表在不同系统上可能产生不同的字宽。

### 4. 逐页核对区域、顺序和断点

每个区域先记录是否出现及出现条件，再量取相对父容器和相对视口的位置、宽高、内外边距、对齐方式、换行及滚动归属。以下按原模块编号列出首轮检查点，页面内的弹窗、抽屉、菜单和详情状态单独截图。

| 模块 | 区域和顺序 | 关键检查点 |
|---|---|---|
| 1 · 壳层 | 侧栏品牌、分组、底部账号 → 顶栏、搜索、余额与偏好 → 提示区 → 主体 | 保留 224 / 60px 侧栏、280px 移动抽屉和 64px 顶栏。核验 1024～1279px 未手动选择时的自动折叠、手动选择后的记忆、320px 窄屏按钮可达性 |
| 2 · 首页 | 按上一节八个分区顺序对照，单独记录首屏、正文覆盖和页脚 | 对照首屏构图、高度、标题换行、模型卡位置、24px 滚动阈值、离开首屏时的导航状态和返回顶部行为 |
| 3 · 认证 | 遮罩 → 品牌与关闭按钮 → 表单 → 错误提示与切换入口 | 登录、注册、找回、验证码倒计时、协议展开、提交失败、移动键盘遮挡及关闭后位置。保留员工强制设置关卡 |
| 4 · 模型 | 页头与筛选 → 卡片或列表 → 详情摘要、价格和代码示例 | [卡片网格](../../myapis-T-main/web/apps/web/src/features/models/models.css#L183) 按可用宽度自动排列，最小列宽取容器宽度与 18rem 较小值，间距 1rem。核验长名称、不同价格单位、筛选后进入详情并返回 |
| 5 · 文档 | 目录 → 正文 → 页内锚点 | [目标布局](../../myapis-T-main/web/apps/web/src/features/docs/docs.css) 在 1024px 起使用 220px 左栏与自适应正文，间距 40px，1280px 起增加 180px 右栏。检查长代码块、表格横滚、锚点遮挡和手机目录 |
| 6 · 状态 | 摘要、规则、公告、筛选、供应商分组、模型可用性条和逐日详情 | 五种状态颜色和空样本含义分别验证。检查公告为空、存在事故、长模型名称、规则弹窗和观测详情 |
| 7 · 总览 | [页头 → 条件式引导 → 连接区 → 指标、趋势、近期活动 → 快捷入口](../../myapis-T-main/web/apps/web/src/features/overview/OverviewPage.tsx) | [主网格](../../myapis-T-main/web/apps/web/src/features/overview/overview.css#L556) 在 1024px 起两列，1280px 起四列，宽区与侧区按 3∶1 跨列。分别验证新用户、已有调用、余额不足和趋势请求失败 |
| 8 · 密钥 | 搜索和筛选 → 名称与密钥、分组、周用量、配额、最近使用、到期、状态、操作 → 详情与编辑 | [列表容器](../../myapis-T-main/web/apps/web/src/features/keys/keys.css#L245) 宽度大于 920px 时按八列展示，571～920px 按两行重排，570px 及以下按四行重排。验证停用、过期、隐藏密钥、配额超长与菜单展开，保留授权和复制保护 |
| 9 · Playground | 参数、对话、结果与代码 | [目标布局](../../myapis-T-main/web/apps/web/src/features/playground/playground.css#L425) 在 1024px 起使用 260px 参数栏，结果区位于下方；1536px 起为 272px、自适应、300px 三栏。验证流式输出、长代码、失败恢复和各区独立滚动 |
| 10 · 用量 | 报表、日志、导出 → 筛选、指标、记录、分页、详情抽屉 | [统计卡片](../../myapis-T-main/web/apps/web/src/features/usage/usage.css#L346) 在 1024px 以下切换为两列。检查日期范围、筛选项换行、明细层级、导出列、失败诊断与返回后的筛选条件 |
| 11 · 账单 | 余额与充值 → 余额趋势与月度资金 → 账单、分页、详情 | 执行下表的边界案例。大额、极小额、冻结与释放分别检查摘要、精确金额和原账本值 |
| 12 · 账号 | 资料、安全、凭据、设备、注销与历史 | [账号网格](../../myapis-T-main/web/apps/web/src/features/account/account.css#L298) 在 1536px 起使用自适应主栏及 360px 侧栏。检查长设备名、当前会话、二次确认和草稿保护 |
| 13 · 服务质量 | 指标卡 → 单元表或手机卡片 → 趋势与错误明细 → 合同扩展 | [质量页](../../myapis-T-main/web/apps/web/src/features/quality/quality.css#L499) 指标在 640px 起两列、1280px 起四列，低于 768px 切换为手机卡片。检查样本不足、未知状态、合同与精确日志跳转 |
| 14～16 · 系统、财务及独有功能 | 逐个使用上一节的管理页面映射，分别对照页头、筛选、列表、详情、编辑与确认 | 财务、管理员及 Root 分开验收。保留已有子导航、表单权限、筛选、历史和回退路径。无一对一参考的区域按 C 类登记 |
| 17 · 基础设施 | 主题、组件、字体、图表、语言、构建与测试 | 对公共样式变更回跑受影响页面。工程版本升级独立评估，不能用组件替换数量、删行量或构建通过代替视觉证据 |

### 5. 账单页的边界用例与验收示例

对照 [StarHub 账单样式](../web/src/features/billing-dashboard.css) 和 [目标账单样式](../../myapis-T-main/web/apps/web/src/features/billing/billing.css)。外层比例正确时，仍要比较内部按钮、输入区、卡片与文字位置。下表保留初次分析时的差异和验收要求。首轮实测及后续修正见文末。

| 测试条件 | 应达到的结果 | 重点防止的偏差 |
|---|---|---|
| 639px、640px、641px | 639px 为两列预设金额和单列输入，640px 起为四列预设金额和双列输入 | 已改为低于 640px 时启用窄屏规则，防止回退到包含 640px 的旧断点 |
| 1100px、1101px、1279px、1280px | 1280px 以下顶部和中部均单列，1280px 起顶部 5∶7、中部自适应主栏加 360px 侧栏，列间距 16px | 仅验证 1920px 和 390px 会漏掉中间宽度过早切换双栏的问题 |
| 桌面充值卡 | 目标内边距 20px、圆角 16px，核对渐变背景、线框和卡片阴影 | 充值卡已改为 20px 内边距和 16px 圆角。余额卡仍为 24px 内边距 |
| 预设金额按钮 | 最小高度 80px、圆角 16px，内边距上下 14px、左右 16px，选中背景为 accent-soft 的 50% 透明度 | 预设已调整为 16px 圆角并增加选中描边。额外检查悬停、键盘聚焦、选中切换和长文字 |
| 真实业务扩展 | 充值选项、兑换码、订单结果、精确金额与冻结明细保持可访问，核对弹窗及关闭后的状态 | 禁止为了匹配截图隐藏操作、写死金额、改变账单口径或将创建订单视作到账 |

[现有账单浏览器用例](../web/tests/billing-layout-browser.mjs) 已有卡片位置、分页及业务断言。保留这些用例，在相同业务夹具上增加双项目截图比较，分别运行桌面深色、桌面浅色、手机深色和手机浅色，避免主题与视口绑定。

### 6. 图表、动效与交互状态单独验收

- **图表。** 使用同一组时间序列、单位、精度、时区和筛选条件。先核对绘图区边界、坐标轴、刻度和值域，再核对折线曲率、线宽、渐变、网格线、图例、数据点和悬停提示。固定同一索引触发提示框，分别覆盖全零、缺失点、单点和大数。不能通过修改真实数据或计费口径来取得相同曲线。
- **首屏与滚动。** 参考 [HeroSection](../../myapis-T-main/web/apps/web/src/features/home/components/HeroSection.tsx) 和 [useHomeScroll](../../myapis-T-main/web/apps/web/src/features/home/hooks/useHomeScroll.ts)。在同一视口高度下采集初始帧、滚动 24px 与 25px、离开首屏阈值前后、正文覆盖及返回顶部。首屏阈值取 420px 与视口高度 72% 的较大值。固定时间、随机输入和帧位置后再比对 Canvas。无法稳定复现的帧标明原因，保留关键帧和人工检查结论。
- **动态交互。** 静态截图等待过渡结束，动效另测开始、中段和结束状态，记录时长、缓动、位移、透明度和裁切。覆盖减少动态效果偏好、后台恢复及移动端。不能以全局禁用动画后的截图代替动效验收。
- **键盘与触控。** 用键盘和指针分别触发搜索、下拉、页签、抽屉、复制与确认。检查 Tab 次序、焦点环、Esc 关闭、返回触发器、遮罩滚动锁定、触屏上无悬停时的操作入口，以及阿拉伯文方向下箭头和抽屉朝向。

### 7. 双项目截图与尺寸比对流程

1. **固定环境。** 记录参考与实现版本、浏览器构建、操作系统与字体、缩放、视口宽高、设备像素比、触控模式、滚动条、语言、时区、主题、系统动效偏好。按同一环境运行两侧。先将参考页连续采集两次，排查基准自身抖动。
2. **固定场景。** 使用脱敏的等价数据夹具，两侧接口结构不同则分别适配，保持展示字段、顺序、权限、分页、时间和数值一致。固定当前时间、侧栏偏好、滚动位置、筛选条件及弹窗状态。禁止使用真实密钥、个人信息和支付凭证，禁止实际发起支付或模型请求。
3. **等待稳定。** 确认语言包、字体、图标、图片和目标业务数据已就绪，检查页面标志元素及连续帧位置。正常场景须确认骨架屏消失，加载场景则主动保持请求未完成。不要依赖统一等待若干秒。
4. **分别采集。** 保存参考截图、实现截图、差异图和元素数据。固定视口截图检查粘性顶栏、抽屉和底部按钮，整页截图检查分区顺序和滚动长度，局部截图定位组件差异。以角色、可访问名称和稳定区域标识匹配双方元素，允许 DOM 结构不同。
5. **计算差异。** 记录每个匹配元素的 x、y、宽、高、相对父级偏移、行数和计算样式。原始截图按相同尺寸逐像素比较，尺寸不同先记录失败，不允许拉伸、自动裁齐或平移后报通过。输出差异像素数、有效像素总数及最大几何偏差。
6. **处理例外。** 优先固定动态值。确实无法固定的内容需提前登记区域、原因及范围，保留未遮挡原图和整页布局检查。报告中列明排除面积及未验证项，局部通过不能推导为整页逐像素一致。
7. **逐层修正。** 优先排查字体与全局样式，再处理外壳、页面网格、组件和交互状态。每次修正重跑原失败场景与共享此组件的页面，验证业务、键盘和窄屏行为。参考图只随经核对的目标版本变化更新。

### 8. 场景矩阵与判定标准

建议固定以下基础视口，宽高单位为 CSS 像素。高度会影响首屏和弹窗，记录时不可只写宽度。

| 维度 | 基础组合与补测条件 |
|---|---|
| 视口 | 1920×1080、1440×900、1280×800、1024×768、768×1024、640×900、390×844、320×568 |
| 语言与主题 | 中文、英文、韩文、阿拉伯文 RTL 各跑浅色与深色。每个页面每种固定入口与状态形成 8 × 4 × 2 = 64 个基础场景 |
| 断点 | 在相关页面测试 640、768、1024、1280、1536px 的前 1px、断点本身和后 1px。密钥页另测实际容器宽 569 / 570 / 571px 与 919 / 920 / 921px，覆盖侧栏展开与收起 |
| 数据与权限 | 正常、空、加载、请求失败、重试、长文案、大金额、零值与未知值。按功能分别验证匿名、普通用户、财务、管理员、Root、需强制安全设置等状态 |
| 交互 | 初始、悬停、键盘聚焦、选中、禁用、提交中、错误、展开、关闭与返回。对影响布局的状态单独截图，记录前置操作 |

| 结果 | 判定条件 |
|---|---|
| 逐像素一致 | 固定场景、同尺寸、无屏蔽、无缩放，原图差异像素为 0。结论只适用于已测场景和区域，交互与业务另行验证 |
| 严格视觉对齐 | 建议以关键元素位置和尺寸各项绝对偏差不超过 1 个 CSS 像素为几何门槛。字体、颜色、行列数、断点、文字换行及交互状态按目标核验，剩余图像差异逐项记录并复核。此级别不标为逐像素一致 |
| 扩展区域符合规范 | B 类扩展和 C 类页面通过指定组件及交互规范检查，业务与权限回归通过。单列统计，不计入共有区域的零差异数量 |
| 待修正 | 存在未解释的差异、遗漏区域、内容截断、错误换行、操作不可达、权限变化或业务回归。需要附差异证据和复测结果 |
| 待验证 | 参考页无法运行、场景未采集、数据无法匹配或基准不稳定。保留在计划总数中，不能作为通过或剔除 |

**完成度分开统计。** 报告计划场景数、已执行数、未执行数、共有区域逐像素一致数、严格视觉对齐数、扩展规范通过数及业务回归失败数。按场景唯一编号去重，不能将一个场景的多个截图重复计数。只有明确范围内计划的全部 A 类场景均有零差异证据，才能写明“该版本、该环境、该场景集内共有区域逐像素一致”。不同版本、设备及未测状态不外推结论。

### 9. 实施顺序与逐页交付记录

1. **基线与公共布局。** 先跑通一个可重复的双项目场景，再调整字体、颜色、表面、间距、通用控件、顶栏、侧栏和入口上下文。确认公共页面从控制台进入与直接访问两条路径。
2. **三个样板页面。** 总览验证图表与卡片，密钥验证容器重排和操作，账单验证临界宽度、表单和金额。样板中出现的共性差异回到共享样式修正。
3. **逐模块推广。** 覆盖用量、账号、Playground、质量、首页、认证、模型、文档、状态，再核对管理与财务。独有功能按指定参考控件逐项验收。
4. **全量复核。** 汇总未验证场景和业务例外。前端执行类型检查、构建、单元测试、国际化检查与受影响的浏览器和无障碍用例。涉及 Go 或前端嵌入交付时按仓库约定补充构建、静态检查和测试。已有测试通过与双项目视觉一致分别报告。

每个场景复制下表填写。下列账单示例已填入本轮实测值。

| 记录项 | 示例 |
|---|---|
| 场景编号与范围 | `billing-presets-640-zh-light`，A 类，充值金额预设与输入区 |
| 双方入口和环境 | 两侧 `/console/billing`，普通用户，640×900，中文浅色。记录版本、浏览器、字体、像素比和夹具编号 |
| 目标与业务保护 | 预设金额四列、输入区两列，金额选择与校验可用，不提交真实支付 |
| 实测与证据 | 两侧充值卡均宽 576px，首个预设按钮均为 126×80px，输入区均为 534×44px。StarHub 在 639px、640px、641px 分别验证预设列数为 2、4、4，输入区列数为 1、2、2。见 [640px 参考图](../web/test-results/alignment/640-reference.png)、[实测图](../web/test-results/alignment/640-starhub.png) 和 [差异图](../web/test-results/alignment/640-diff.png) |
| 例外及复测 | StarHub 显示模拟收银台及兑换码入口。保留金额与支付说明，使用模拟数据，不提交真实支付 |
| 当前结论 | 指定元素几何检查通过，整屏仍有像素差异 |

### 10. 首轮实施及实测记录

**本轮完成了共用布局和部分页面的实现，并实测了账单首屏。** 双项目共采集 9 组账单视口。每组比较顶栏、标题、余额卡、余额数字、统计栏、充值卡、首个预设按钮、充值输入区这 8 个元素的边界矩形。72 组元素中有 70 组的横纵坐标、宽高全部相同，另 2 组仅充值卡高度不同。整屏原图逐像素一致的场景为 **0/9**。这些数字只描述此次采样，不能换算成全站完成率。

#### 10.1 已落地的改动

| 区域 | 本轮实施与保留项 |
|---|---|
| 主题和工作台 | 调整 [主题变量](../web/src/tokens/theme.css)、[工作台布局](../web/src/components/workspace-layout.css) 与侧栏。工作台顶栏 64px，常用控制台正文最大宽 1540px，左右留白随视口切换。低于 1024px 使用抽屉，1024 至 1279px 默认收起，1280px 起默认展开，已保存的用户选择优先。桌面侧栏收起与展开分别为 60px 和 224px |
| 入口上下文 | [资源页外壳](../web/src/components/resource-workspace.tsx) 配合登录态与导航状态，保留从控制台打开模型、文档、状态页时的工作台导航。直接访问公开地址仍使用公开页头。模型列表筛选、详情返回和文档站内链接传递导航状态 |
| 账单 | [余额与充值](../web/src/features/billing-center.tsx) 调整标题操作、余额统计、充值及帮助入口。[布局](../web/src/features/billing-dashboard.css) 在 640px 切换金额预设和输入列数，在 1280px 切换双栏。保留余额精度详情、模拟充值警示、兑换码和原有支付逻辑 |
| 其他页面 | 总览、密钥、用量、账号和 Playground 调整正文容器。密钥列表按容器宽度重排现有字段。公开页调整页头、认证弹窗、模型卡片及文档目录，支持宽屏文章目录、锚点定位和滚动高亮。此行各页尚未完成双项目逐页截图验收 |

#### 10.2 账单首屏实测

使用 Windows 上的 Chrome 158.0.8127.108，DPR 为 1，中文浅色，UTC，固定时间为 `2026-12-17T07:00:00Z`，普通用户余额为 170 美元。双方分别加载各自的生产构建，共同使用 [对照脚本](../web/tests/alignment-browser.mjs) 提供的本地数据，关闭外部请求和写操作。StarHub 基于 `33365f2` 加本次工作区变更，参考项目无 Git 版本信息，采用同级目录的独立构建副本。参考与当前构建入口 `index.html` 的 SHA-256 前 16 位分别为 `1C9D5E4735D6DFE6` 和 `3F08259235FE84D2`。

| 视口 | 8 个元素中边界矩形完全一致数 | 充值卡高度差（StarHub 减参考） | 整屏差异像素占比 |
|---|---:|---:|---:|
| 320×568 | 7 | +44px | 24.57% |
| 390×844 | 7 | +24px | 24.88% |
| 640×900 | 8 | 0 | 18.86% |
| 768×1024 | 8 | 0 | 25.88% |
| 1024×768 | 8 | 0 | 16.44% |
| 1279×900 | 8 | 0 | 16.84% |
| 1280×900 | 8 | 0 | 32.72% |
| 1440×900 | 8 | 0 | 33.42% |
| 1920×1080 | 8 | 0 | 37.86% |

**如何解读差异。** 脚本对同尺寸首屏逐点比较 RGBA，不缩放、不屏蔽。单个通道变化也会计入差异。表中比例涵盖文字、图标、抗锯齿、控件、图表及业务内容，不能据此判断同等比例的布局错误。两处窄屏高度差来自付款操作区、模拟支付提示和兑换码入口的合计占高。脚本单独断言这两个偏移值，未将它们记为相同。手机上的余额卡、充值卡起点、预设按钮和输入区位置均与参考一致。下方内容仍需随业务扩展一起复核。

#### 10.3 复测与剩余工作

在 `web` 目录运行 `npm.cmd run build`，然后执行 `node tests/alignment-browser.mjs`。默认读取 `tmp/myapis-alignment-preview/apps/web/dist` 中的参考构建，也可通过环境变量 `MYAPIS_DIST` 指向另一份已构建的参考 Web 应用。输出包含 [测量数据](../web/test-results/alignment/billing.json)、[390px 参考图](../web/test-results/alignment/390-reference.png)、[390px 实测图](../web/test-results/alignment/390-starhub.png)、[1440px 差异图](../web/test-results/alignment/1440-diff.png) 以及其余宽度的成对截图。以上均为首轮归档。第二轮脚本已改用独立输出目录，复测同一轮会覆盖同名文件。文档、临时构建与截图目录均受本仓库 Git 忽略规则影响。

- 前端类型检查、生产构建、国际化校验通过。单元测试 129 个文件通过，1342 项通过，4 项跳过。构建仍有部分产物超过 500 kB 的提示。
- 总览、密钥、账单、模型、Playground 分别运行了中、英、阿、韩四种语言下 1920px 和 390px 的浏览器回归。对照脚本另查了工作台入口与返回、侧栏偏好、时区弹层、窄屏语言菜单、文档锚点与登录弹窗尺寸。上述交互检查只能证明相应路径可用。
- 仍需单独比对首页动态效果、模型收藏与对比、密钥字段差异、账单下半页、管理和财务页面、独有功能及暗色、RTL、长文本、不同权限和异常状态。尚未进行全站双项目截图回归、真实支付或完整后端联调。本轮未修改 Go 代码。

## 首轮对齐结果复核｜能否确认与 myapis-T-main 全站 100% 对齐（2026-12-18）

**现有证据可以确认账单页所测的主要元素位置已经对齐，尚不足以确认全站 100% 对齐。** 本节复核 12 月 17 日留存的 [双项目测量数据](../web/test-results/alignment/billing.json) 和 [浏览器对照脚本](../web/tests/alignment-browser.mjs)，沿用上节的构建版本、模拟数据和运行环境。首轮已调整主题、工作台、响应式侧栏、顶栏、账单、密钥、模型、文档和认证弹窗。其中，账单有两套应用在同一组视口下的对照记录，其他页面的证据主要来自 StarHub 自身的布局与交互回归。两类证据应分别记录。

### 1. 70/72 和 0/9 分别说明什么

| 复核对象 | 从原始记录可以确认的结果 | 还不能确认的内容 |
|---|---|---|
| 账单主要元素 | 在 9 个视口中，顶栏、标题、余额卡、余额数字、统计栏、首个金额预设和输入区这 7 个元素的横纵坐标、宽高全部相同。充值卡在另外 7 个视口也完全相同，合计 70/72 | 只测了首个金额预设，无法由此确认每个按钮的文字换行、选中态、焦点环和禁用态。顶栏外框相同也无法证明内部操作项逐一相同 |
| 手机充值卡 | 320px 和 390px 下，两侧卡片起点和宽度一致，StarHub 分别高 44px 和 24px。模拟支付提示、付款操作和兑换码入口需要额外空间 | 仍需确认卡片下方的趋势图、流水与分页是否仅受这一处高度差影响，展开兑换码后是否出现新的错位或操作遮挡 |
| 账单首屏图像 | 9 组原图均存在差异。1440×900 下 8 个元素的边界矩形全部相同，整屏仍有 433,103 个像素不同，占 33.42% | 不能把差异像素占比直接换算成布局错误率，也不能把 70/72 换算成全站对齐率。各区域的颜色、字体、图标、文案和业务内容还需分别核查 |
| 工程与交互回归 | 上轮前端构建、类型检查和国际化检查通过，单元测试 1342 项通过、4 项跳过。总览、密钥、账单、模型和 Playground 的四语浏览器回归覆盖了桌面与手机 | 这些检查没有为所有页面提供同场景的参考截图，无法证明暗色主题、阿拉伯语从右向左布局、不同角色及异常状态与参考项目一致 |

### 2. 为什么脚本通过后仍需复核

首轮的几何断言对常规坐标和尺寸允许最多 1 个 CSS 像素的偏差，并对两种手机宽度单独核对已知的充值卡高度差。上面的 70 组完全相同来自对原始坐标和尺寸逐项比较。图像比较记录差异像素数量并输出差异图，首轮脚本没有要求差异像素数为零。因此，即使脚本全部通过，也应同时查看原始测量值和图像。

**首屏截图还有可见范围限制。** 在 320×568 下，充值输入区顶边约为 697px，已超出首屏。390×844 下，输入区底边约为 805px，StarHub 充值卡底边约为 997px，卡片尾部仍需滚动查看。两种宽度的高度差都能从元素测量中读出，单看首屏无法检查完整付款区。复测时应补拍滚动至充值卡底部、展开兑换码以及提交无效金额后的画面，并记录下一张卡片的顶边。若下一张卡片的偏移恰好等于充值卡的高度差，且两卡之间的间距相同，即可将偏移归因于上方扩展内容。若仍有额外偏移，再排查外边距、网格间距和换行。

### 3. 后续逐页复核顺序与完成条件

1. **先补齐账单整页证据。** 对照手机充值卡尾部、趋势图、流水、筛选和分页，保留模拟支付警示与兑换码功能。分别记录收起、展开、错误和空数据状态。为每处可见差异标明原因、影响范围和复测结论。
2. **复核共用布局和高频页面。** 以总览、密钥、用量、账号和 Playground 为样本，同时检查侧栏默认状态、手动收起、刷新后恢复及手机抽屉。模型、文档和状态页分别从控制台进入及通过公开地址直达，核对页头、侧栏、页脚、正文宽度和返回路径。
3. **单列尚未覆盖的功能与页面。** 首页动态效果按初始、播放和减少动态效果三种状态采集。模型收藏与对比、密钥字段差异逐项登记。管理后台和财务页面按实际角色与入口取样，区分控制台内嵌布局与独立管理布局。StarHub 独有功能单独验收，不计入双方共有区域的逐像素一致数。
4. **按证据更新结论。** 每个场景保留双方版本、路由、角色、语言、主题、视口、数据状态、原图、差异图及测量值。共有区域只有在相同条件下逐像素复测为零差异，才能对该场景给出逐像素一致的结论。保留的业务扩展、已知偏移与未测场景继续单列，直到全部计划场景完成复核。

## 第二轮问题定位与修复｜工作台交互、响应式布局及账单下半页（2026-12-18）

**复核范围。** 重新检查上节没有覆盖的短文档锚点、登录恢复过程、抽屉内快捷键、320px 长文案、账号中心临界宽度及充值区之后的布局。以下为修复前的复现条件，沿用上节的本地数据。保留首轮的 70/72 和 0/9 作为当时的采样记录，不将其外推到其他页面。

### 1. 已复现问题及修复要求

| 优先级 | 复现条件和影响 | 验收要求 |
|---|---|---|
| P1 | 打开移动导航后按 Ctrl/⌘+K。搜索框获得焦点，但弹窗层级 50 低于导航遮罩 75 和抽屉 80，回车能触发不可见选项 | 抽屉打开时快捷键不激活底层搜索。Esc 关闭抽屉并恢复焦点，随后快捷键可正常打开搜索 |
| P1 | 320px 英文及回退到英文文案的韩语界面，按钮宽 246px，100 美元和 10,000 美元的内容各需约 256px 和 276px | 允许长文案换行，保持金额及箭头完整，检查内容实际边界，避免只检查页面横向滚动 |
| P2 | 1440×900 下从控制台进入鉴权与密钥文档，滚动范围仅约 30px。点击前两章后，触底逻辑错误选中了第三章 | 目录点击、直接打开锚点与历史返回均保持正确高亮，手动滚动后仍能更新 |
| P2 | 从控制台进入模型、文档或状态后刷新，登录恢复期间短暂渲染公开页头和页脚 | 带工作台入口状态的资源页在身份未确认时显示加载状态，确认后使用相应布局。直接访问公开地址的路径继续可用 |
| P2 | 账号中心在 1101px 开始双栏，参考页面从 1536px 开始 | 1535px 及以下主栏和侧栏上下排列，1536px 起侧栏 360px，检查保存折叠偏好后的显示 |
| P2 | 账单顶部元素位置一致时，余额趋势与月度资金仍出现独立高度差，图表刻度和日期抽样也不同 | 分开测量充值、趋势、月度资金及流水。保留每日明细、账本口径、模拟提示、兑换码与重试入口 |

### 2. 账单下半页的修复前测量

下表为各卡片高度差，单位为 CSS 像素，正值表示 StarHub 更高。

| 视口 | 充值卡 | 趋势卡 | 本月资金卡 |
|---|---:|---:|---:|
| 320×568 | +44 | +20.5 | +63.5 |
| 390×844 | +24 | +2.5 | +45.5 |
| 640×900 | 0 | +10.5 | +45.5 |
| 1440×900 | 0 | +16 | +16 |

以 390px 为例，趋势卡起点偏移 24px，与充值卡额外高度相同。月度资金卡起点偏移 26.5px，另有 2.5px 来自趋势卡。在 1440px 双栏下，两卡同排且相互拉伸，应核查两列自身所需高度。余额 170 美元时，参考纵轴从 0 到 200，每格 50 美元，原图表从 0 到 180，每格 45 美元。刻度调整只影响显示，原始纳美元值、未知数据和业务精度必须保留。

### 3. 回归覆盖和文档校正

旧对照脚本只测首个金额预设，首屏截图未覆盖完整付款区，脚本也未对整屏像素变化设回归条件。补测所有预设、输入错误、兑换码展开、趋势和资金、账单列表、慢速登录恢复、短文档高亮、移动抽屉键盘操作以及多语言窄屏。几何偏差、允许保留的业务扩展与图像变化分别记录，不能以放宽阈值来消除失败。

模块状态应按实际入口与渲染效果判断。工作台已挂载搜索和跳转正文，首页由 BrandHome 与 HomePortal 组合，认证弹窗、文档目录、Playground 响应式布局和账单断点已有实现。服务质量应核对实际导入的 quality-report.css 和 quality-contracts.css。组件命名、文件行数和依赖版本单列为工程事项。

### 4. 第二轮修复与实测

**交互修复。** [工作台抽屉](../web/src/components/workspace-layout.tsx) 打开时焦点进入关闭按钮，[搜索](../web/src/components/product-shell.tsx) 暂停响应全局快捷键。关闭抽屉后焦点回到原按钮，搜索快捷键恢复。减少动态效果模式下禁用抽屉子节点的过渡，避免继承的隐藏状态延迟一帧而丢失焦点。[文档目录](../web/src/pages/docs/index.tsx) 在多个标题共用同一滚动位置时优先显示当前锚点，滚动离开后重新依据正文位置判断。[资源页路由](../web/src/main.tsx) 在工作台入口恢复身份时等待结果，网络异常可重试，明确未登录才回到公开布局。[账号中心](../web/src/features/account-center.css) 从 1536px 起显示 360px 侧栏。

**账单修复。** [充值区](../web/src/features/billing-center.tsx) 允许支付按钮长文案换行，金额保持完整。中文界面将勿填真实卡号的提示移到支付方式旁，保留模拟充值不增加 API 余额的说明及兑换码操作。[余额趋势](../web/src/features/billing-balance-history.tsx) 根据实际余额范围计算 5 个刻度，按图表宽度选取日期，阿拉伯语下镜像显示。每日精确余额入口移到卡片标题行，未知值保留为空缺。[资金区样式](../web/src/features/billing-dashboard.css) 调整行距、内边距和说明位置，模拟订单提示归入流水容器。金额计算、预扣结算、支付流程及后端接口未作变更。

**账单对照。** 采用与首轮一致的固定中文浅色场景。按原 8 个元素统计，边界矩形完全相同的结果从 70/72 提升到 72/72。扩展至每组 14 个元素后，以下 13 个元素在全部 9 个视口中横纵坐标及宽高都相同，共 117 组。它们为顶栏、标题、余额卡、余额数字、统计栏、充值卡、4 个金额按钮、输入区、趋势卡和月度资金卡。第 14 个元素是流水容器，9 组均只有高度不同，实际共计 117/126 组矩形完全相同。图表的坐标标签集合在全部 9 组中一致。

| 视口 | 充值、趋势、月度资金卡高度差 | 流水容器高度差 | 首轮首屏差异像素占比 | 本轮首屏差异像素占比 |
|---|---:|---:|---:|---:|
| 320×568 | 均为 0 | +351.67px | 24.57% | 22.47% |
| 390×844 | 均为 0 | +290.17px | 24.88% | 19.05% |
| 640×900 | 均为 0 | +229.98px | 18.86% | 16.08% |
| 768×1024 | 均为 0 | +181.98px | 25.88% | 22.18% |
| 1024×768 | 均为 0 | +181.98px | 16.44% | 16.39% |
| 1279×900 | 均为 0 | +181.98px | 16.84% | 13.95% |
| 1280×900 | 均为 0 | +181.98px | 32.72% | 23.54% |
| 1440×900 | 均为 0 | +181.98px | 33.42% | 24.35% |
| 1920×1080 | 均为 0 | +181.98px | 37.86% | 32.40% |

**仍有差异。** 流水容器保留模拟订单、模拟资金记录、独立 API 账本的说明、操作和分页。即使使用空流水数据，这些内容仍会占用空间。脚本对流水容器检查横纵坐标及宽度，记录实际高度，未将其算作完全一致。所有视口的整屏原图仍存在差异，逐像素一致为 0/9。其他页面的交互验证不计入账单双项目统计。

**复测方式。** 在 `web` 目录依次运行 `npm.cmd run build` 和 `node tests/alignment-browser.mjs`。保留上节的参考构建路径设置。第二轮脚本使用 [独立测量记录](../web/test-results/alignment-round2/billing.json)，另存双方首屏、整页和首屏差异图。可对照 [320px 参考整页](../web/test-results/alignment-round2/320-reference-full.png)、[320px StarHub 整页](../web/test-results/alignment-round2/320-starhub-full.png)、[英文最高金额](../web/test-results/alignment-round2/maximum-320-en.png) 和 [阿拉伯文最高金额](../web/test-results/alignment-round2/maximum-320-ar.png)。

- [对照脚本](../web/tests/alignment-browser.mjs) 保留 1 个 CSS 像素的常规容差，删除手机充值卡高度例外。首屏差异比例超过对应首轮记录 1 个百分点时测试失败。此阈值用于提示回归，不能据此判定视觉完全一致。全页截图用于查看折行与下方布局，像素比例仍按相同尺寸的首屏计算。
- 交互检查覆盖抽屉与快捷键、短文章三处锚点、历史返回、滚动、三种资源页慢速恢复、请求失败重试、会话失效回退、账号中心 7 种宽度，以及中英阿韩 320px 和 390px 的支付按钮、无效金额、兑换码展开及每日余额明细。
- 前端生产构建、类型检查和国际化校验通过。单元测试 129 个文件共 1342 项通过，4 项跳过。账号和账单各完成四语双尺寸浏览器回归。构建仍有部分产物大于 500 kB 的提示。所有浏览器检查均使用本地模拟数据，未提交真实支付或部署。

## 第二轮修复验收结论｜已解决的问题与剩余视觉差异（2026-12-18）

**原有账单检查项已全部对齐，扩大范围后仍能看到流水区的高度差。** 本节汇总前述六类问题的处理结果，并按相同口径复核 [首轮测量记录](../web/test-results/alignment/billing.json) 和 [第二轮测量记录](../web/test-results/alignment-round2/billing.json)。两轮均使用普通用户、中文浅色、固定时间和模拟金额。以下结论适用于已测构建与场景，未新增一轮浏览器采样。

### 1. 六类问题的验收结果

| 问题 | 修复后可确认的行为 | 验收范围 |
|---|---|---|
| 移动导航与搜索冲突 | 打开抽屉后焦点进入关闭按钮。Ctrl/⌘+K 不会激活被遮挡的搜索框。Esc 关闭抽屉后焦点返回菜单按钮，快捷键可再次打开搜索 | 移动抽屉、键盘操作与焦点恢复 |
| 窄屏支付按钮溢出 | 长文案可以换行，金额保持完整。用 100 和 10,000 美元检查了文字和箭头的实际边界，同时验证无效金额禁用支付及兑换码展开 | 中文、英文、阿拉伯文、韩文，320px 与 390px。见 [英文按钮](../web/test-results/alignment-round2/maximum-320-en.png) 和 [阿拉伯文按钮](../web/test-results/alignment-round2/maximum-320-ar.png) |
| 短文档目录高亮错误 | 多个标题共享同一滚动终点时，高亮跟随所选锚点。返回上一章节和手动滚动后，目录能相应更新 | 鉴权与密钥文档的三处锚点、直接访问、刷新和历史返回 |
| 资源页刷新闪烁 | 从控制台进入模型、文档、状态页后刷新，等待登录恢复期间不显示公开页头和页脚。恢复请求失败时可重试，确认会话失效后显示公开页面 | 三种入口均检查了延迟恢复，模型页另测了请求失败和会话失效 |
| 账号中心过早切换双栏 | 主网格在 1535px 及以下保持单栏，从 1536px 起显示 360px 侧栏 | 1100、1101、1280、1440、1535、1536、1920px 七个宽度 |
| 账单卡片与图表偏移 | 充值、余额趋势、本月资金三张卡的高度差均归零。四个金额预设的位置和尺寸、图表日期及金额刻度标签集合均与参考项目一致 | 九个中文浅色视口。保留每日余额明细、模拟支付提示、兑换码和原有账务处理 |

### 2. 如何判断本轮改善幅度

**同一批检查项从 70/72 提升到 72/72。** 首轮仅有的两处偏差集中在手机充值卡，320px 下多出 44px，390px 下多出 24px。本轮两处差值均为 0，脚本也取消了针对这两种高度差的例外。按原口径比较，可以确认已消除这两处偏移。

**扩展后的 126 组测量中，全部元素的横坐标、纵坐标和宽度一致，117 组的高度也一致。** 新增检查覆盖其余三个金额预设、趋势卡、月度资金卡和流水容器。剩下的 9 组差异全部来自同一流水容器在不同宽度下的高度。StarHub 保留了模拟订单和资金记录、独立 API 账本、操作说明与分页。这些功能在空数据状态下也会占用空间。后续应分开比较共有表头、数据行和扩展操作区，避免为压缩总高度而隐藏信息或移除操作。

**九个视口的首屏差异像素占比均下降，逐像素一致仍为 0/9。** 其中 1280×900 的降幅最大，从 32.72% 降至 23.54%，减少 9.18 个百分点。1440×900 从 33.42% 降至 24.35%，减少 9.07 个百分点。1024×768 仅减少约 0.05 个百分点，适合优先复查该宽度下的顶栏、折叠侧栏、文字和控件样式。现有统计无法单独确定各类差异的贡献。

### 3. 首屏与整页需分别验收

在 320、390、640、768、1024、1279px 六组视口中，流水容器的顶边均在首屏下方。以 390×844 为例，两侧流水区都从约 1681px 处开始。该区域多出的约 290px 高度不会出现在首屏差异图中。即使在 1440×900 下，流水区也从 870px 处才开始，首屏只能看到顶部 30px。因此，流水区高度差无法解释全部首屏像素差异，首屏通过也无法证明滚动后的内容已经对齐。

后续复核建议先用 [1024px 首屏差异图](../web/test-results/alignment-round2/1024-diff.png) 定位共有区域中的可见偏差，再并排查看 [390px 参考整页](../web/test-results/alignment-round2/390-reference-full.png) 和 [390px StarHub 整页](../web/test-results/alignment-round2/390-starhub-full.png)。流水区应补充非空、多页、长金额、筛选后无结果以及加载失败等场景，逐项检查操作可达性、换行、横向滚动和分页位置。暗色、从右向左布局及其他页面的双项目截图继续独立验收。

**本轮可确认六类已复现问题在上述场景中通过回归。** 上轮生产构建、类型检查和国际化校验通过，单元测试 1342 项通过、4 项跳过。全站仍缺少覆盖全部页面、角色与状态的双项目证据，不能据此宣称全站 100% 对齐。

## 第三轮远程对齐分析与实施｜以 18443 实际控制台为基准（2026-12-18）

### 1. 远程核对结论

当前只完成了部分布局规格调整，导航结构、页面内容和组件细节仍有明显差异。实际查看了 3008 与 18443 两个远程服务中已登录 root 的工作台概览、运营总览、余额与充值三组页面，并核对当前源码。

| 区域 | 18443 参考服务 | 3008 当前服务 | 判断 |
|---|---|---|---|
| 左侧导航 | 工作空间 → 系统管理 → 资源；系统管理直接显示七个业务入口 | 工作空间 → 资源 → 平台管理；进入后再显示经营、模型与资源等多组导航 | 导航组织尚未对齐 |
| 顶栏 | 搜索、余额、语言、主题、头像菜单；进入管理页仍显示余额 | 多出时区按钮；管理页隐藏余额；头像直接跳转账号中心 | 控件与交互都有差异 |
| 工作台指标卡 | 余额字号随容器变化，辅助信息较精简 | 余额字号更大，增加可用天数等说明 | 卡片高度与内部排版不同 |
| 工作台消耗趋势 | 按密钥区分的堆叠柱状图 | 全部密钥汇总的面积折线图 | 展示维度、图表类型均不同 |
| 运营总览 | 标题后先显示实时 RPM、TPM，再显示经营指标 | 先显示经营说明、统计口径，再显示指标；没有吞吐卡 | 页面结构及可见能力有缺口 |
| 账单主布局 | 余额、充值、趋势、本月资金分栏 | 主要卡片位置和分栏已明显接近 | 上轮调整已有实际效果 |
| 账单内部 | 图标、金额摘要、支付及流水布局采用参考组件 | 保留模拟充值、兑换码、API 账本说明，部分文字、图标、精度不同 | 继续区分展示差异和业务差异 |

两个系统的余额、调用数量、币种和时区配置本身不同，不能直接用这些数值判断视觉对齐。18443 的 `/console/system/*` 使用 Web 控制台外壳和内嵌管理页面，共有页面以该服务及对应 Web 源码为准；独立 Admin 页面不再替代这些共有页面的参考。

### 2. 此前验证通过而远程仍不一致的原因

1. 此前双项目验收主要集中在账单页，其他页面尚未完成逐页对照，账单元素位置一致不代表全站完成。
2. `web/tests/alignment-browser.mjs` 使用普通用户夹具，并让参考端管理员身份接口返回 401，因此系统管理导航没有进入对照场景。图像断言限制相对上一轮的差异增幅，不要求视觉一致。
3. `workspace-navigation.tsx` 仍采用平台管理入口加分组展开；`business-report.tsx` 仍渲染经营说明和原指标布局。即使部署正确，仍会出现这些差异。
4. 文档同时参考 Web 控制台和独立 Admin 页面，下一轮需收敛到远程实际入口。

本地对齐改动尚有未提交文件，远程镜像是否包含全部改动尚未核实。当前源码本身已经足以解释多处不一致，不能只依靠重新部署解决。Docker 会重新构建前端并嵌入 Go 服务，更新时需发布完整新镜像。

### 3. 实施顺序与业务边界

1. 统一导航和顶栏：工作空间、系统管理七个入口、资源依次排列；额外管理功能放在独立的扩展区域，历史链接和权限保留。对齐角色标识、余额及头像菜单，将时区说明纳入账号菜单。
2. 重排运营总览：标题、实时 RPM/TPM、经营指标、趋势和排名。新增真实只读吞吐数据，缺失或失败显示未知，不使用演示数值补齐；与原经营口径分开。
3. 调整工作台总览：卡片排版及按密钥堆叠柱图，保留真实数据与纳美元精度；问候语及标题日期按展示时区处理，统计边界继续明确标注 UTC。
4. 继续精修账单：保留已接近的主布局，统一图标、金额摘要和流水展示，继续明确模拟充值与 API 余额的区别，不改写账本或把模拟订单当作真实到账。
5. 补 root、普通用户及财务角色验证；覆盖工作台、运营总览、账单、菜单、管理扩展入口、暗色及窄屏。双项目共有区域按固定数据和环境比较，扩展业务单列，不以旧账单几何通过作为全站验收。

### 4. 本轮实施与验证记录

#### 4.1 已实现的改动

| 范围 | 实施结果 |
|---|---|
| 导航与入口 | 主导航改为工作空间 → 系统管理七项 → 资源 → 扩展管理。财务独立入口和 Root 网关权限保留，原模型目录、资源定价、投放、审计等地址仍可访问。新增 `/console/system/requests` 管理入口，复用已有真实日志及详情能力，普通用户不能进入该管理入口 |
| 顶栏和账号 | 管理页面继续显示真实余额；顶部及底部头像改为账号菜单，提供账号、账单、展示时区与退出。菜单支持 Escape、焦点返回和外部关闭。Windows 搜索提示显示 Ctrl+K，品牌图形及浅色辅助/状态/图表色向参考统一 |
| 运营总览 | 删除独立占高的经营范围说明，保留指标口径提示；标题、周期/刷新、RPM/TPM、四列经营指标、趋势、分布、排名与管理快捷入口依次排列。修正标题字号、卡片密度、窄屏换行及空数据区高度 |
| 真实吞吐 | 新增管理员只读 `/api/business-throughput`。实时值统计最近 60 秒完成日志；时段峰值按所选范围内 UTC 自然分钟聚合，TPM 为日志记录的输入与输出词元数之和。排除无账号记录，窗口上限 31 天、查询超时 5 秒，前端每 10 秒读取，失败显示未知并可重试。该口径不包含尚未完成的请求或上游尝试，界面明确标注“完成日志” |
| 工作台趋势 | 真实本人用量接口增加 `day_token` 聚合，服务端仍强制本人账号，即使调用者是 Root 也不能借该接口读取其他账号。按密钥堆叠柱图，最多五个独立系列加其他系列；精确金额保留 BigInt，绘图才转为数字，提示显示原始精确值。失败重试同步恢复趋势及统计卡 |
| 问候与金额 | 问候语和标题日期跟随已解析的展示时区，日/月统计继续保持既有 UTC 边界。控制台金额摘要显示二至四位，小额非零值不显示为零，精确详情和实际账本值不变 |
| 账单 | 保留已对齐的外层尺寸、模拟支付警示、兑换码、资金明细及真实 API 账本。调整摘要精度并为本月资金补充图标，不把模拟充值变成真实充值 |
| 验收 | 对照脚本支持 Root 和主题；新增运营总览双项目场景，核对双方实际语言及主题后采样，补普通用户、财务、管理员、Root 四角色，七个共有管理入口及扩展权限验证 |

#### 4.2 本轮验证与证据

- 前端单元测试：130 个文件、1345 项通过，4 项既有跳过；新增用例覆盖展示时区跨日、密钥系列精确合并、重复记录拒绝及非零小额格式化。
- Go 新增专项测试通过：吞吐统计时间边界、管理员权限、窗口校验，以及按日/密钥聚合的本人隔离和精确金额。
- `go build ./...`、`go vet ./...`、含前端 Go 构建已通过；前端类型检查、生产构建与国际化检查已通过。最终构建及浏览器回归仍按下方收尾记录更新。
- 工作台概览完成中、英、阿、韩四语 × 1920/390px 的布局、真实夹具指标、控制、无障碍、错误重试和导航检查；运营总览已完成四语桌面/手机 13 项专项检查。
- 账单双项目九视口几何与坐标标签检查通过，另通过抽屉、快捷键、资源恢复、文档、账号及四语窄屏充值操作回归。数据和图片见 `web/test-results/alignment-round2/`，这是本轮脚本再次运行后的结果，旧第二轮数值留在前文章节作历史记录。
- Root 双项目证据另存 `web/test-results/alignment-round3/`。同时检查默认桌面、手机深色及补充的中文桌面深色、手机浅色和 320px，禁止主题或语言不一致时继续采样。

#### 4.3 保留边界

本轮修改原项目源文件，保留已有未提交改动，未部署、重启或修改远程数据。上线需重新构建并更新同时包含前端与后端的镜像，新前端依赖新增吞吐接口及 `day_token` 维度，不能仅替换旧服务的静态资源。

对照仍有字体、图标、业务提示、无样本成功率含义、充值账号/付费账号口径、精确明细和独有管理内容等差异。请求入口复用已有日志与诊断，不代表完整复制参考项目的所有尝试记录能力。本轮未新增支付渠道，也没有把“零调用”改写成“成功率为零”。尚未覆盖全站全部页面、状态与角色，不能宣称全站逐像素一致。吞吐对大日志量仍需观察实际查询耗时；超时按未知展示，不退回演示数值。

#### 4.4 最终收尾结果

最终前端定向回归 4 个文件共 22 项通过；经营报表/用量接口的 controller 定向回归通过。Go 全量已完整结束，结果未全绿，分别记录如下，不能用专项通过替代全量结果：

| 检查 | 结果及原因 |
|---|---|
| `go build ./...`、`go vet ./...` | 通过 |
| 前端生产构建、类型检查、国际化检查 | 通过；仍有既有大于 500 kB 产物提示 |
| controller 定向经营/用量检查 | 通过，包含新增真实吞吐及本人密钥趋势隔离 |
| `go test ./...` · controller | 累计运行达到默认 10 分钟时限，当时正在进入 `TestPhoneLoginWrongCode`；该用例单独重跑通过（2.878s），不据此宣称整个 controller 套件通过 |
| `go test ./...` · e2e | `TestResourceEntryTakeoverActualRouter` 在私有 SQLite 备份目录要求处失败 |
| `go test ./...` · model | `TestVerifiedBackupAndRestoreNeverOverwriteExistingFiles` 创建备份硬链接时被当前 Windows 沙箱拒绝 |
| `go test ./...` · service | `TestResourceEntryTakeoverRequiresVerifiedBackup` 在私有 SQLite 备份目录要求处失败 |

全量日志：`tmp/alignment-round3-go-test.log`；相关专项：`tmp/alignment-round3-controller-scope.log`；超时所在用例单独复核：`tmp/alignment-round3-controller-timeout-recheck.log`。本轮没有为通过测试而降低备份安全要求或修改无关备份功能。

管理员对照已扩展到 11 组视口/语言/主题组合，四角色检查通过；浅色吞吐状态标签曾被无障碍检查指出对比度不足，已调深成功色并通过 13 项运营总览回归。旧全局 `!important` 标题规则也已对运营总览解除覆盖，手机指标卡密度已按参考收紧。

**最终收尾完成。** 最新生产构建及含前端 Go 构建通过；11 组管理员双项目场景、13 项运营总览专项、九组账单几何及四语窄屏交互均通过，已实际查看新版桌面和手机截图。第三轮图片文件名包含语言、宽度和主题，例如 `zh-1440-light-starhub.png`、`zh-390-dark-starhub.png`，避免相同宽度的明暗场景互相覆盖；对应原图、参考图、差异图及 `admin.json` 均保存在第三轮目录。

本轮 `web/dist/index.html` 的 SHA-256 为 `86CDAAA5203528D5E941E18E65C8CADDD2E2C6BF7495C8AA4C3C1A900EF65FFE`。该值只标识本地构建，不证明远程服务已更新。共有导航顺序、组件可达和已测布局通过，原始截图仍有差异，不把上述通过数换算为全站视觉完成率。远程部署及部署后的实际复核尚未执行。

## 第四轮远程复核与逐页对齐实施（2026-12-19）

### 1. 本次部署后的实际判断

本次已用 root 身份实际对照 3008 与 18443 的中文、浅色、桌面控制台，包括工作台、密钥、账单和七个系统管理入口。主要改动已在线生效，但仍未完整对齐。导航、工作台按密钥柱图、运营概览 RPM/TPM 及账单主布局已有改善，主要差距转为管理页面内部结构。此次浏览只读，不提交支付、修改配置或发起模型调用；不在文档保存账号密码。

| 页面 / 区域 | 判断 | 实际差异 |
|---|---|---|
| 导航与顶栏 | 基本对齐 | 七项系统导航、管理页余额和账号菜单已上线；搜索、语言、主题控件仍有细节差异 |
| 工作台概览 | 部分对齐 | 已有按密钥堆叠柱图；卡片辅助文案、迷你趋势图、成功率内部布局仍不同 |
| 运营概览 | 主体接近 | RPM/TPM、七项经营指标已出现；图例位置、峰值格式和排名细节不同 |
| 余额与充值 | 主布局接近 | 分栏及卡片位置接近；3008 是模拟支付，资金说明和订单区域存在真实业务差异 |
| API Key | 尚未完全对齐 | 参考站合并名称与密钥，展示最近使用、有效期及状态开关；3008 列组织和状态呈现不同 |
| 账号管理与对账 | 明显未对齐 | 参考站有账号列表 / 对账切换、等级筛选及操作；3008 保留账号宽表、额外上下文和说明 |
| 标准模型与价格 | 明显未对齐 | 厂商、计费标签、资源实例、上架及编辑操作的组织方式不同 |
| 服务分组 | 明显未对齐 | 3008 展示多列质量、指标和绑定信息，当前桌面宽度仍需横向滚动 |
| 渠道资源 | 明显未对齐 | 参考站是紧凑可展开列表；3008 有同步说明、目录和大块资源卡片，切换渠道视图仍不同 |
| 请求与尝试 | 明显未对齐 | 3008 标题仍为调用明细；参考有六张汇总卡及用户、词元、尝试、TTFT 等列表字段 |
| 运维与系统设置 | 明显未对齐 | 参考在同页整合网关、同步、地区、公告、审计五个页签；3008 默认同步状态，其余分散 |

两站余额、调用量、币种和展示时区不同，不能直接用数值或问候语判断业务错误。3008 的吞吐统计明确为最近一分钟完成日志，参考的实时统计口径不能仅凭卡片外观认定等同。支付演示和真实 API 资金边界应继续保留。

### 2. 之前通过验证但仍有结构差异的原因

上一轮主要交付公共外壳及工作台、运营、账单几个重点页面。`admin-alignment-browser.mjs` 的十一组截图均为运营概览的语言、尺寸和主题组合；七个系统入口主要检查导航链接，不等于七个页面内容已经逐页视觉验收。旧渠道宽度专项验证的是 StarHub 内部三个页面边界一致，不能证明其列表与 18443 一致。密钥旧专项也保留了当前列结构。

### 3. 本轮实施方案与边界

1. 新增统一系统页面样式，按参考标题、工具栏、卡片、表格、筛选和分页规格组织，减少首屏重复上下文与说明。
2. 账号页合并关联字段，保留详情入口及原筛选；用真实已有对账能力组成同页入口。未提供等级字段 / 后端筛选时不制造等级数据；余额操作继续使用原权限和确认流程。
3. 模型与分组改为紧凑主表。模型主列为名称、厂商、能力、基准定价、映射实例、上架状态和操作；分组主列为名称、倍率、可见范围、资源覆盖、状态与操作。官方来源、质量、路由、公开指标等能力收进详情或更多区域，真实未知保持未知。
4. 渠道页采用紧凑、可展开的渠道 / 模型列表；同步、修订和发布等扩展操作保留在可发现的次级入口，默认首屏不再由说明和资源卡片占据。
5. 系统请求页与普通调用明细区分标题和布局，用已有真实日志、请求审计和尝试数据展示汇总卡及可用字段。未知 TTFT、用户、Token 或历史尝试次数不填演示值；原诊断、导出及筛选继续可用。
6. 运维页提供网关设置、同步与路由、地区档案、事件公告、审计日志页签，复用已有组件。网关仍限 Root，管理员不能借新页签扩大权限，历史地址保留。
7. 密钥表合并名称 / 标识，补最近使用和有效期；状态控件复用现有停启确认，不改变授权、秘密读取与密码复验规则。精修总览图例、峰值单位及卡片细节，不改变资金及统计口径。
8. 验收必须实际进入七个管理内容页及密钥页，覆盖桌面 / 窄屏、深浅主题、主要语言、错误 / 空数据和权限。截图逐页保存，不把仅导航检查或截图记录当作视觉一致证明。

### 4. 实施与验证记录

#### 4.1 已实现内容

| 范围 | 实际实现 |
|---|---|
| 统一管理样式 | 新增 `system-alignment.css`，统一标题、筛选、主卡、表格、状态开关及窄屏滚动；排除旧全局标题覆盖，管理主标题桌面 30px、手机 24px |
| 账号 | 列表 / 账务对账页签，七列紧凑列表合并账号与标识、余额与累计消费、最近调用与注册时间；详情保留联系方式等信息，Root 调整余额复用原有操作；统计说明按需展开 |
| 模型 | 七列主表：模型、厂商、能力、标准定价、映射实例、状态、操作；独立上下架开关继续先确认并使用原修订保护；官方来源、分组及渠道覆盖移入更多详情，未确认计费方式不标成表达式 |
| 分组 | 六列主表，真实关联资源实例 / 启用实例计数；质量、路由、公开目标、绑定密钥及状态页信息保留在更多配置中，原编辑与启停确认保留 |
| 渠道 | 默认紧凑可展开渠道列表，支持渠道 / 模型视图、搜索、分组和来源状态筛选；详情与资源配置复用原抽屉。渠道及单组资源均按 20 条分页，展开时才挂载资源行，筛选变更重置页码；同步、发布及原资源目录可展开访问，原管理地址保留 |
| 请求与尝试 | 系统请求入口使用独立标题、三列两行真实汇总卡及十二列表格，展示真实用户标识、密钥、词元、尝试、耗时与精确费用；普通用户调用明细保持原入口。共用统计口径渲染，保留诊断、筛选及既有独立 UTC 导出行为 |
| 运维 | 同页提供网关设置、同步与路由、地区档案、事件公告、审计日志。网关仅 Root 可见和挂载；按会话重置，已访问页签保留挂载和草稿，URL 历史切换也记录访问。原独立设置地址继续可用，明确同步链接指向 `?ops=sync` |
| 密钥 | 八列紧凑表格，合并名称与掩码密钥，增加最近使用、有效期和状态开关。新增开关先确认，确认时复核当前密钥及修订，再交给原写入流程；复制、查看、轮换与授权保护保留 |
| 总览细节 | 工作台迷你趋势图使用本人真实逐日数据，成功率有样本时显示进度条；无样本继续显示未知。运营趋势图例移至标题区，峰值补充每分钟单位，精确数据仍可展开 |

主要新组件为 `system-channel-list.tsx` 与 `system-operations.tsx`，原接口、账务和实际权限判定保留。没有新增后端接口，也未调整支付、计费、路由或历史账本。

#### 4.2 本轮验证

- 前端完整单元：130 个文件、1345 项通过、4 项既有跳过；收尾定向 6 文件 / 50 项通过。
- 浏览器大矩阵：九类页面 × 四种语言 × 桌面浅色 / 手机深色，共 72 组；实际进入页面内容，检查列数、真实夹具数据、桌面标题规格、整页无横向溢出、严重 / 致命无障碍问题（包含颜色对比度），并保存逐页截图。
- 交互：渠道展开与详情、25 渠道 / 69 资源的双层分页与筛选页码重置、密钥开关确认前不写入、五项运维页签及网关草稿保留、空数据 / 接口失败、四角色边界均检查。夹具报告中的写入请求为零。
- 大矩阵证据：`web/test-results/alignment-round4/report.json`，同目录按语言、宽度与页面保存截图；运行日志 `tmp/alignment-round4-browser.log`。
- 收尾检查补齐无障碍失败的具体元素和颜色证据。请求页浅色表头原为 4.54:1，已改用更深的辅助文字并调至 12px，复核达到 9.45:1。另定位到刷新按钮解除禁用时仍进行透明度过渡，短暂出现 3.2:1 对比度；管理区按钮已取消透明度过渡，保留颜色过渡及原禁用逻辑，没有删除对比度检查规则。

| 收尾检查 | 结果 |
|---|---|
| 前端类型检查与生产构建 | `npm run build` 通过；仍有既有的大于 500 kB 分包提示 |
| 国际化资源检查 | `npm run check:i18n` 通过，校验中 / 英 / 阿三语 586 个资源键；四语页面分别核对实际语言与主题，不代表全部新增文案已经逐句翻译为韩语 |
| 最终页面矩阵 | 修复按钮过渡后重新完成 72 组，零严重 / 致命无障碍失败、零页面脚本异常、零写入请求；包含前述交互和角色检查 |
| 极小负余额专项 | 另以 -1 纳美元余额完成四语 × 桌面浅色 / 手机深色 8 组，验证非零金额不显示为零、仅负余额标红及页面可访问性；此专项只检查截图 / 断言，不重复执行管理写入流程 |
| Go 构建与静态检查 | 本轮 `go build ./...`、`go vet ./...` 已通过；最终 `go build -tags frontend ./...` 也通过，日志为 `tmp/alignment-round4-go-frontend-final.log` |
| Go 全量测试 | 本轮只调整前端，未重跑 Go 全量；第三轮末节记录的累计超时和备份目录 / 硬链接权限失败仍保留，不能声明已经修复或全量通过 |

最终 72 组证据为 `web/test-results/alignment-round4/report.json` 和 `tmp/alignment-round4-browser.log`；负余额 8 组为 `web/test-results/alignment-round4-accounts-final/report.json` 和 `tmp/alignment-round4-accounts-final.log`。已实际查看新版桌面请求页、手机模型页及负余额桌面 / 阿语手机截图。单元、定向、国际化和构建日志依次为 `tmp/alignment-round4-unit-final.log`、`tmp/alignment-round4-final-scope.log`、`tmp/alignment-round4-i18n.log`、`tmp/alignment-round4-build-final.log`。

当前本地 `web/dist/index.html` 的 SHA-256 为 `E0E3D4028348FD173CF8A29CB04B72ACDBCB53DF5EFE1B5585D213BA200AA67F`，仅标识本地构建，不证明 3008 已部署此版本。

#### 4.3 交付范围与业务差异

本轮为原项目的前端源码和生产构建交付，未提交 Git、部署、重启或修改远程数据。浏览器运行使用本地生产资源和隔离接口夹具；参考依据是本节记录的当日远程对照及只读参考源码。这 72 组是当前页面的功能、布局和可访问性检查，不是 72 组双项目逐像素一致证明。

账号等级和独立管理员管理、实时处理中请求数、全范围客户实扣汇总、历史完整尝试元数据等，未用演示值补齐。请求汇总保留当前接口真实提供的上游尝试与发送前拒绝统计；列表缺失的首词耗时、模式等显示 —。账号主表展示现有真实角色，网关继续采用当前独立配置与保存流程，不能宣称已经复制参考站全部业务能力。

原实际资金和模拟支付边界、本人导出范围、财务权限、模型 / 分组修订、密钥授权及秘密复验均保留。两站实际数据、币种和时区仍可不同，远程部署后需再核对当前版本。

## 第五轮：调试台按截图对齐（2026-12-19）

本轮依据用户提供的 1920 × 911 调试台截图及本地只读参考样式，调整 `/console/playground` 的页面布局和交互。原页面已有三栏结构，主要差异是外侧留白、18px 标题、默认展开的密码表单、能力与历史说明占高，以及右侧页签和空态的细节。实际截图复核还发现：主容器在纵向弹性布局中只有最大宽度，没有明确宽度，自动外边距使其按内容收缩；左右栏虽然满足 272 / 300px，聊天栏却收缩到 576px。已设置主容器宽度 100%，在 1920px 视口下使用 1540px 工作区与两侧 40px 留白，聊天区恢复为 888px，并增加对应验收断言。

| 区域 | 本轮调整 |
|---|---|
| 页面与三栏 | 使用工作区统一边距；大屏保留 272px 参数栏、弹性聊天区、300px 响应栏，标题改为 28px；中等宽度响应区移至底部，手机保留配置折叠和纵向排列 |
| 密钥 | 选项显示真实编号及名称，分组标签旁提供“验证并使用”；点击后展开密码验证并聚焦输入，验证成功显示已验证，切换密钥收起表单并清除密码。发送仍需服务端确认已解锁 |
| 常用参数 | 协议、模型、系统提示、温度、最大输出和流式开关按截图顺序排列；模型选择框补厂商标识。能力要求、工具链、自定义模型及历史上下文归入“高级参数与会话” |
| 聊天与输入 | 收紧欢迎文案、示例卡圆角、模型栏及清空按钮；输入框显示简洁占位文字，快捷键和会话保留说明移到下方，原 Enter / Shift+Enter / 输入法组合状态处理保留 |
| 响应区 | 使用分段页签，调整顶部高度及空态留白；原键盘切换、请求代码、复制、响应详情、错误恢复入口与精确余额显示保留 |

本轮不复制截图中的账号、模型、余额或额度数值。最大输出仍默认 512、上限 16384，流式仍沿用原默认关闭状态；避免为匹配截图的 1024 / 4096 和开关状态而改变既有调用行为。没有新增预估费用接口；实际费用继续以调用日志为准，不填演示预估或结算结果。地区策略、账号 / 密钥 / 模型 / 协议的会话隔离，以及未完成响应不进入历史上下文的规则保留。

本轮验证结果：

- 定向单元测试 5 个文件、53 项通过、2 项既有跳过，覆盖组件、会话、流式解析、验证接口及请求协议；日志为 `tmp/playground-image-unit.log`。
- 最终生产资源完成中 / 英 / 阿 / 韩 × 1920px 浅色 / 390px 深色共 8 组页面与交互检查。覆盖初始密码表单收起、展开并聚焦、错误密码阻断、模型授权与视频入口限制、四种请求协议、历史上下文隔离、Shift+Enter、页签键盘切换、代码复制、OpenAI SSE 响应显示、接口失败、空密钥及跨账号密钥拒绝。四语指页面语言环境，韩语继续采用既有的部分英文回退。
- 另完成中文 320 / 1024 / 1440 / 1535 / 1536px 共 5 组初始布局与无障碍检查，验证手机和两栏 / 三栏断点。所有 13 组均无整页横向溢出及严重 / 致命无障碍失败；已实际查看最终中文大屏、1536px、320px 和阿语手机截图。
- 最终 8 组证据为 `web/test-results/playground-image-final/report.json` 和 `tmp/playground-image-final-browser.log`；额外 5 组为 `web/test-results/playground-image-responsive/report.json` 和 `tmp/playground-image-responsive.log`。浏览器使用本地生产资源、隔离接口及剪贴板夹具，未调用真实付费上游，不代表已在 3008 上完成部署后验收。
- `npm run build`（含类型检查）、`go build ./...`、`go vet ./...` 及 `go build -tags frontend ./...` 通过。对应日志为 `tmp/playground-image-build-final.log`、`tmp/playground-image-go-build.log`、`tmp/playground-image-go-vet.log`、`tmp/playground-image-go-frontend.log`；仍有既有的大于 500 kB 分包提示。本轮未重跑 Go 全量测试。

本轮最终 `web/dist/index.html` 的 SHA-256 为 `87ABD1041F78836A4C4DAE32D4BD744CD5D192B5AAF5A5E6526AAB6F5654EC73`。本次仅修改本地源码、构建和测试文档，未提交 Git、部署、重启或修改远程数据。

## 第六轮：密钥调用次数与请求代码红框对齐（2026-12-21）

本轮按用户连续提供的两张截图，先调整 `/console/keys` 的“调用次数”，再调整 `/console/playground` 的“请求代码”。密钥原实现只改变迷你图的数据，表头和主数值仍显示消费金额；调试台原实现只有 cURL 及较大的说明和复制按钮，没有代码语言页签。

| 范围 | 本轮实现 |
|---|---|
| 密钥调用次数 | 选择“调用次数”后表头改为“近 7 天调用”，每行展示真实七日累计整数，不显示金额和柱图；切回金额恢复原消费显示。顶部收紧为“近 7 天 / 调用次数 / 消费金额”的组合控件 |
| 表格位置与窄屏 | 移除表格内层额外留白，按八列重新分配列宽，调用列占 12.5%。复核手机截图时发现旧卡片容器规则仍隐藏表头、纵向排列单元格；新表格采用独立容器名并显式恢复表头 / 行 / 单元格及菜单定位，窄屏在卡片内横向滚动 |
| 统计口径与状态 | 继续读取已有本人密钥用量接口，累计服务端趋势的最后七个日历日，使用 BigInt 汇总。加载中保持未知，失败可重试，不把请求失败显示成 0；数字入口继续可打开原用量详情 |
| 请求代码 | 增加 cURL / Python / Node.js / JSON（请求体）四个页签、活动下划线、语法着色、右上角复制按钮及卡片内滚动；去掉默认占高的标题和说明，保留可访问性说明 |
| 参数与凭据 | 四种格式共用实际发送时的 `buildRelayRequest`，跟随模型、协议、系统提示、历史、温度、输出上限、流式和路由元数据。复制当前页签完整内容，凭据统一引用 `MYAPIS_API_KEY` 环境变量，不读取完整密钥；JSON 页签只包含请求体 |
| 代码与性能 | cURL 进行 shell 引号转义，Python 使用标准库请求，Node.js 使用 fetch；输出文本作为 React 文本节点渲染，不插入 HTML。超过 50000 字符时保留完整正文并退回纯文本，避免高亮产生大量节点 |

参考图中的 199 / 5 / 16 仅用于隔离回归样例，线上始终显示接口实际统计；没有改变余额、计费、授权、统计时区或密钥管理接口。导出的协议正文及请求头沿用当前真实发送逻辑，不为复刻参考代码而额外加入当前发送器未使用的参数。此轮没有自动执行样例或发送真实模型请求。

### 本轮验证与交付记录

- 定向单元测试：7 个文件、69 项通过。包含原模型 / 授权 / 会话用例和新增导出协议校验；静态渲染断言去除代码高亮 span 后继续检查原请求正文，日志为 `tmp/keys-request-code-unit-final.log`。
- 导出互操作校验：四种协议 × 流式 / 非流式共 8 组。Python AST 与解码后的请求体、cURL shell 引号与请求体、Node.js `.mjs` 语法均通过；日志为 `tmp/keys-request-code-interop.log`。Python 示例使用标准库，Node.js 示例使用 ESM 和内置 fetch；校验没有执行网络请求。
- 最终浏览器：两页 × 四语 × 1920px 浅色 / 390px 深色共 16 组通过，零写入请求、零页面脚本异常、零严重 / 致命无障碍失败。覆盖次数 / 金额切换、前三周数据不计入七日次数、真实 0、失败与重试、用量详情入口、列宽比例、手机表头和表格单元格布局、四格式内容复制、页签键盘操作、协议切换、HTML 文本安全及 51000 字符正文回退。已查看最终桌面与阿语手机截图。
- 最终证据位于 `web/test-results/keys-request-code-verified-20261221/report.json` 及同目录图片，运行日志为 `tmp/keys-request-code-browser-verified.log`。使用本地生产资源、隔离 API 和剪贴板夹具；本地首次导航的 12 秒上限曾超时，最终采用 60 秒导航等待并正常退出。该结果不能代替远程部署后的实际复测。
- 前端生产构建 / 类型检查、`go build ./...`、`go vet ./...`、最终 `go build -tags frontend ./...` 均通过。日志依次为 `tmp/keys-request-code-build-final.log`、`tmp/keys-request-code-go-build.log`、`tmp/keys-request-code-go-vet.log`、`tmp/keys-request-code-go-frontend-verified.log`。仍有既有的大于 500 kB 分包提示；本轮未运行 Go 全量测试。

最终本地 `web/dist/index.html` 的 SHA-256 为 `CA9C026C7B2648EC4CAB102FFFE317AC6B9F8E4A682F16453F00DAC51BEF4305`。本轮未提交 Git、部署、重启或修改远程数据，未执行真实模型调用。

## 第七轮：运营概览按两张截图对齐（2026-12-21）

### 1. 差异分析与实施方案

本轮范围为 `/console/system` 运营概览，依据用户提供的首屏和下半页截图调整本地实现。参考截图的余额、金额、调用次数和时间是该站业务数据，不能写死到当前站点。

| 区域 | 当前差异 | 对齐方案 |
|---|---|---|
| 标题与周期 | 控件顺序依赖 CSS，卡片节奏不统一 | 标题 30px，今日 / 7D / 30D 后接刷新，区块间距 22px |
| 吞吐 | 卡片高度、徽标、峰值单位与参考不同 | 两张 124px 左右的卡片，绿色状态点，峰值紧凑显示并保留完整数值提示 |
| 七项指标 | 旧选择器强制四列，桌面分两行 | 1920px 下七列一行，窄桌面四列、手机两列；高度约 92px |
| 消耗趋势 | 图例、留白和辅助入口挤占图表 | 分隔式标题、右侧胶囊图例、约 336px 的趋势卡、蓝绿堆叠柱；图表展示接口有记录的日期，完整 UTC 日历仍可展开查看 |
| 三类分布 | 卡片过高、金额和占比横排、进度按最大行归一 | 紧凑三列，金额 / 占比上下排列，细进度条按总消费占比绘制，分组提供原管理页入口 |
| 两类排名 | 缺少名次徽标、模型标识和占比进度 | 账号前 20 / 模型前 10，真实账号 ID、厂商标识、金额、占比及细进度条 |
| 底部入口 | 列宽和顺序不同 | 请求与尝试、渠道资源、标准模型与价格、服务分组、账号管理与对账，五项等宽 |

### 2. 数据与功能边界

继续使用 `/api/business-report` 和 `/api/business-throughput`，保留管理员权限、UTC 报表窗口、统一展示时区、真实零值与失败重试。吞吐徽标明确为最近一分钟的完成日志，不将其改称未完成请求的实时流量。金额继续使用纳美元字符串和 BigInt，图表仅为展示近似，标题提示和明细保留原始精度；当前站点币种不复制参考站人民币符号。

参考截图的第七项为“付费账号”。读取已有 `verified_paying_accounts`，仅在 `verified_payments_available` 为真且有计数时展示；未接入真实支付时显示“—”，不将管理员加款或兑换码账号冒充付费账号。原 `recharging_accounts` 保留在统计明细，并解释其入账口径。账号排名使用真实数字 ID，不生成参考截图样式的 UUID。

### 3. 验收要求

采用本地生产构建与隔离 API 夹具验证，查看首屏和下半页截图；检查七列、三列、两列、五列结构及真实占比，覆盖四语、深浅主题、窄屏、周期 / 刷新、无数据、接口失败、未知付费统计和权限。精确表格的列顺序必须与图例对应，不能因图例重排而错配金额。结果与构建证据在本节后续补充；本轮不部署、不修改远程数据。

### 4. 实施结果

- 重写运营页局部样式，移除旧四列强制规则、重复覆盖和按容器字号放大的规则。统一 16px 圆角、阴影、标题分隔线、卡片间距和响应式列数；周期与刷新按照真实 DOM 顺序排列。
- 修正管理入口在运营页写死的 1524px 行内宽度，改由公共工作区的 1540px 上限和 40px 桌面边距控制。1920px 视口下内容宽度为 1460px，吞吐卡片 124px、七项指标卡片 92px、趋势卡片 336px；浏览器是否占用滚动条宽度会影响横向起点数像素。
- 趋势图、图例和分组进度共用颜色映射，标准分组为蓝色、max 为绿色；其他分组与“其他”独立分配颜色。柱图使用有记录的日期，完整 UTC 日历和精确金额表仍可展开。图例重排后，提示及精确表格通过原始序号读取金额，避免分组错配。
- 分布和排名均按真实总消费绘制占比进度，金额与百分比上下排列。账号排名按金额排序后，通过真实 ID 查找名称，避免排序后名称错配；保留账号管理链接。模型排名按金额选前 10 项并显示厂商标识。五项底部入口顺序与参考一致。
- 付费账号改读已核实支付字段；原充值账号计数和口径移至明细。吞吐峰值紧凑显示、完整数值保留在提示中，时间继续使用公共展示时区，并隔离阿语数值时间的文字方向。

实现文件为 `web/src/features/business-report.tsx`、`business-report.css`、`business-throughput.tsx` 和 `web/src/pages/admin/index.tsx`。新增专项脚本 `web/tests/operations-layout-browser.mjs`；没有修改后端统计、账务或权限实现。

### 5. 最终验证与交付边界

| 检查 | 结果与证据 |
|---|---|
| 定向单元 | 4 文件 / 41 项通过，覆盖经营报表、用量占比、账单金额及钱包精度；日志 `tmp/operations-layout-unit-final.log` |
| 生产构建 | `npm run build`（含 TypeScript）通过，日志 `tmp/operations-layout-build-final.log`；仍有既有的 500 kB 分包提示 |
| 国际化扫描 | 586 个现有英 / 中 / 阿语键通过，日志 `tmp/operations-layout-i18n.log`；本页中英阿韩文案另由实际页面检查覆盖 |
| 四语主矩阵 | 中 / 英 / 阿 / 韩 × 1920px 浅色 / 390px 深色共 8 组通过；检查布局、金额及占比、图例颜色、真实账号 ID、管理链接、快捷入口、页面溢出和无障碍 |
| 状态与交互 | 今日 / 7D / 30D 窗口、缓存返回、刷新、未知付费数据、HTTP 失败及恢复、金额合计不一致拒绝、空数据、零请求成功率未知、吞吐失败及重试均通过；精确表格分组顺序和金额对应正确 |
| 权限 | 普通用户 1、财务 5 不展示运营页；管理员 10 可访问；四语矩阵使用 Root 100。覆盖的是现有前端入口，不改变服务器授权 |
| 补充响应式 | 中文 320 / 640 / 1024 / 1440px 共 4 组通过；日志 `tmp/operations-layout-responsive.log`，证据 `web/test-results/operations-layout-responsive-20261221/report.json` |
| Go 验证 | `go build ./...`、`go vet ./...`、最终资源 `go build -tags frontend ./...` 均通过；日志为 `tmp/operations-layout-go-build.log`、`tmp/operations-layout-go-vet.log`、`tmp/operations-layout-go-frontend.log`。本轮未运行 Go 全量测试 |

浏览器主日志为 `tmp/operations-layout-browser-final.log`，主证据为 `web/test-results/operations-layout-20261221/report.json`。全部页面检查零写入请求、零页面脚本异常、零严重 / 致命 axe 问题。已实际查看最终首屏、下半页、阿语深色手机、320px 手机和 1440px 截图；未仅根据截图文件生成或断言通过判定视觉效果。

最终 `web/dist/index.html` SHA-256：`894CD4127DC7E937CD8853FE7C64AEC38A3BC1742E5AD38016115A553620B266`。本轮使用本地生产资源与隔离 API，不代表 3008 已部署或远程数据一致；保留当前站点真实币种、完成日志吞吐和未知支付统计，不作全站逐像素一致承诺。没有 Git 提交、部署、重启、真实模型调用或远程数据修改。

## 第八轮：账号管理与对账红框对齐（2026-12-21）

### 1. 差异与实施方案

本轮仅针对 `/console/system/accounts` 的账号列表红框。参考包含系统管理眉题、标题、右侧账号 / 对账切换及独立管理员控件，一体卡片内左侧搜索、右侧等级 / 状态筛选及刷新，八列表格和右对齐的条数 / 上下页。当前实现为七列，缺少请求 / token 和启用密钥统计，角色代替等级列、筛选靠左、详情为文字按钮、分页样式不同，运营页上轮发现的 1524px 行内宽度限制也存在于此页。

实施采用公共 1540px 工作区上限和桌面 40px 边距，眉题加标题形成 60px 标题区；卡片筛选约 65px、表头 40px、双行数据每行约 71px、分页约 58px。八列依次为账号、账号等级、余额 / 累计消费、请求 / 累计 token、启用 / 总密钥、最近活动 / 注册、状态、操作。账号使用真实数字 ID，Root 余额调整保持原流程，省略号进入原详情 / 更多管理；分页改文字按钮，统计说明移至卡片之外按需展开。手机采用卡片内横向滚动，不隐藏列或让整个页面溢出。

### 2. 真实数据与功能边界

- 在已有管理员目录投影中补充 `request_count`、`total_tokens`、`enabled_key_count`。按当前已分页的最多 20 个账号批量读取日志和密钥；不查询密钥正文，不新增数据库字段或迁移。
- 请求及 token 统计基于保留的完成日志，token 为输入加输出；使用 Go `big.Int` 汇总并以十进制字符串返回，前端使用 BigInt 格式化，避免 SQL SUM 溢出和 JavaScript 整数精度丢失。本月金额仍按既有 UTC 窗口，最近活动仍使用最近日志时间。
- 启用数仅统计 `status=1`，总数包含保留的停用 / 过期密钥，不将“启用”称为当前一定可调用；旧版本缺失新增字段时保持“—”，真实空账号返回 0。
- 当前账户模型没有等级体系，服务中也没有独立管理员入口。保留对应列和控件位置，等级展示“—”，等级筛选与独立管理员控件禁用并提供原因；角色作为附属说明，不能用角色伪造等级 0 或链接不存在的功能。
- 保留搜索用户名 / 手机号尾号 / 账号编号的真实能力、状态筛选、服务器分页、财务对账、详情返回焦点和原 Root 余额调整权限。金额继续使用当前站点 USD 与纳美元原始精度；事件时间使用统一展示时区并显示到分钟。

### 3. 验证计划

验证新增投影的账号隔离、超过 int64 的 token 总数、失败日志、月份边界、过期启用密钥和空账号；基于本地生产资源检查八列比例、标题 / 筛选 / 行高 / 分页、四语双尺寸与深浅主题，覆盖搜索、分页、状态、详情与返回、余额弹窗取消、对账、接口失败 / 重试和旧字段缺失。测试使用隔离 API，不修改远程账号或余额。最终记录在本节后续补充。

### 4. 实施与验证结果

已完成八列卡片、眉题 / 标题 / 页签、两侧筛选及右对齐文字分页。1920px 下主容器 1540px、卡片 1460px、标题区 60px、筛选 65px、表头 40px、双行数据约 71px、分页 58px，与参考保持相同布局节奏。卡片内表格最小 1280px，窄屏保留列并内部滚动；较长数字保留完整提示。账号金额直接用纳美元精确格式化并去掉多余尾零，时间显示到分钟、时区保留在提示中。等级和独立管理员控件保持明确不可用，不伪造参考站等级或账号 UUID。

目录投影新增三项真实统计，保留原月份金额和最近日志口径，按已筛选账号在单次日志遍历中计算，不增加每账号查询。前端对旧版本缺失和非法计数显示“—”，真实 0 显示 0。余额调整仍只向 Root 展示，并复用原弹窗；省略号进入详情，返回后焦点回到原账号，账号 / 对账切换保留搜索输入。

| 验证 | 结果 |
|---|---|
| Go 目录专项 | `go test ./controller -run TestAdminDirectory -count=1`，4 项通过，覆盖分页 / 搜索 / 角色拒绝 / 脱敏、超过 int64 的 `18446744073709551617` token、跨月及 UTC 窗口、账号隔离、启用但过期密钥、空账号和 API 字符串投影；日志 `tmp/accounts-alignment-go-tests.log` |
| 前端定向单元 | 3 文件 / 30 项通过，覆盖金额、钱包及管理路由；日志 `tmp/accounts-alignment-unit.log` |
| 浏览器主矩阵 | 四语 × 1920px 浅色 / 390px 深色 8 组及普通 / 财务 / 管理员 3 类权限通过；包括布局比例、真实统计、搜索、状态、翻页及重置、详情返回、对账切换、Root 弹窗取消、旧接口、非法数据、零值、大数、负余额、空数据和失败重试；日志 `tmp/accounts-alignment-browser-final.log` |
| 补充宽度 | 中文 320 / 640 / 1024 / 1440px 4 组通过，卡片内部滚动、页面无横向溢出；日志 `tmp/accounts-alignment-responsive.log` |
| 构建与扫描 | 前端生产构建 / TypeScript、586 键国际化扫描、Go build/vet 及最终含前端资源构建通过；日志 `tmp/accounts-alignment-build-final.log`、`tmp/accounts-alignment-i18n.log`、`tmp/accounts-alignment-go-build.log`、`tmp/accounts-alignment-go-vet.log`、`tmp/accounts-alignment-go-frontend.log`。本轮未跑 Go 全量；仍有既有大分包提示 |

浏览器证据为 `web/test-results/accounts-alignment-20261221/report.json` 和 `web/test-results/accounts-alignment-responsive-20261221/report.json`，零写入请求、零页面脚本异常、零严重 / 致命无障碍失败。已实际查看最终中文桌面、英文手机、阿语桌面 / 手机、大数字及负余额截图。最终生产资源 `web/dist/index.html` SHA-256 为 `BF41F68175B58DFE7E48864D6B67D056E3A344458ED6304BA9E53940DDF9F9AC`。

核验时实现已在本地提交 `868612d`，本会话未执行提交命令。未部署、重启或修改远程数据；需要同时更新前后端，单独使用新前端配旧后端时新增统计仍显示“—”。

## 第九轮：标准模型定价与操作红框对齐（2026-12-21）

### 1. 差异与实施方案

本轮范围为 `/console/system/models`，重点是截图的标准定价列、刷新和行操作。现有七列表格已经具备真实价格、资源统计、编辑器和独立上架开关，但价格为输入 / 输出合并摘要、定价标签不足，刷新藏在更多管理中；编辑是铅笔图标，更多信息在行内展开，缺少紧凑的操作浮层。

调整为参考的宽定价列：词元模式分输入 / 输出两行，明确百万词元单位，按实际配置展示缓存倍率及分时标签；按次、可识别单位表达式和条件矩阵分别显示其真实模式、单价或条件摘要。保留当前 USD 单位，不复制参考站价格、人民币符号、缓存行为或模型编号。没有价格显示待定价，接口失败保持未确认，显式零价不当成缺失。

右侧新增常驻刷新，统一重读元数据、计费价、时段价、资源、投放及上架状态；刷新不清空搜索和编辑草稿。编辑改文字按钮；定价列可进入同一模型的真实价格页签，视频仍使用视频契约编辑器。省略号提供详情、价格、官方参考及删除元数据入口，复用原版本保护、预览和确认流程，并保留覆盖 / 来源信息。上架开关仍先确认，不能把上架等同于实际可调用。

### 2. 定价边界与验证要求

输出单价复用已有十进制乘法函数，避免再用浮点乘法及 12 位截断。只在实际全局缓存输入倍率为 1 且没有独立分时价时标示缓存读取同输入价；不把缓存写入或官方参考价冒充平台售价。单位价格仅从已识别的视频表达式模板中提取，任意表达式保留表达式说明；矩阵按已定价 / 免费 / 未定价 / 禁用条件汇总，不制造统一秒价。所有修改仅影响展示和管理入口，不改计费引擎。

验证普通 / 视频 / 表达式 / 矩阵 / 零价 / 待定价、失败缓存隐藏、全量刷新、行菜单键盘与焦点、价格页签入口、编辑保存版本冲突、上下架确认、删除确认和权限。覆盖桌面 / 手机、深浅主题与适用语言；使用本地生产资源和隔离 API 验证写入契约，不修改远程配置。

### 3. 实施结果

页面标题、搜索卡片和刷新按钮按参考节奏排列，模型表保留七列，定价列占 32%、右侧操作占 7.5%。1920px 下内容区 1460px、筛选区 65px、表头 42px、普通词元定价行约 93px；单位价格等单行摘要约 69px。窄屏保留表头及全部字段，在卡片内横向滚动。输入 / 输出价格、缓存标签、按次 / 单位 / 条件价格和文字编辑按钮均在原表格展示，不将额外说明插入表格行。

新增结构化定价摘要和精确十进制显示，词元输出单价使用现有十进制乘法；每个非零小数均保留，不把微小金额显示为免费。可识别的视频单位表达式显示秒价 / 数量价 / 分辨率档位 / 基础费加秒价，其他表达式保留正文，矩阵显示真实条件状态数量；视频词元合约明确未计费维度。官方参考价继续位于原编辑器独立页签，不混入平台售价。

省略号提供详情、标准定价、基本信息、官方参考价、渠道资源及删除元数据入口，覆盖 / 映射 / 分组 / 来源信息保留于浮层下方；提供初始焦点、方向键、Home / End 与 Esc 返回按钮的键盘操作。菜单排除可见性过渡，避免减少动态效果设置下隐藏文字尚未完成显示就接收初始焦点。状态开关只代表上架，实际投放与资源统计保留独立含义。

刷新在元数据读取失败时仍可用，重新请求元数据并使计费价、时段价、资源、投放和上架查询失效，已挂载查询立即重读，未挂载查询在显示时重读。搜索、筛选和未保存编辑草稿保留。文字编辑、定价点击、官方参考与删除均复用现有编辑器，保存仍需要原版本保护、预览及确认，不添加绕过入口。

### 4. 最终验证与交付边界

| 验证 | 结果与证据 |
|---|---|
| 定向单元 | 5 文件 / 74 项通过，覆盖新增摘要、极小非零价格、大数、真实零价、缺失价格、请求价、视频契约 / 单位模板 / 矩阵、服务器价格和列表渲染；日志 `tmp/models-alignment-unit-final.log` |
| 浏览器主矩阵 | 中 / 英 / 阿 / 韩 × 1920px 浅色 / 390px 深色 8 组及普通 / 财务 / 管理员 3 类权限通过。韩语继续使用现有的部分英文回退；日志 `tmp/models-alignment-browser-final.log` |
| 交互与保存 | 检查搜索后刷新保留输入、价格模式、价格 / 视频编辑入口、菜单焦点与 Enter / 方向键 / Home / End / Esc / 点击外部、浮层边界及行高不变。中文桌面另验证新增取消、官方参考价独立、详情返回、上架确认与取消、平台价格保存后的精确输出、元数据保存、409 冲突保留草稿、删除确认、六类相关数据刷新和接口失败 / 空数据恢复 |
| 补充宽度 | 中文 320 / 640 / 1024 / 1440px 4 组通过，表格内部滚动且页面无横向溢出；日志 `tmp/models-alignment-responsive.log` |
| 构建与扫描 | 前端生产构建 / TypeScript、586 键国际化扫描、Go build/vet 及最终含前端资源构建通过；日志 `tmp/models-alignment-build-final.log`、`tmp/models-alignment-i18n.log`、`tmp/models-alignment-go-build.log`、`tmp/models-alignment-go-vet.log`、`tmp/models-alignment-go-frontend-final.log`。本轮未运行 Go 全量；仍有既有大分包提示 |

最终浏览器证据位于 `web/test-results/models-alignment-final-20261221/report.json` 和 `web/test-results/models-alignment-responsive-20261221/report.json`。两组均为零页面脚本异常、零严重 / 致命无障碍失败。主矩阵记录 5 次隔离写入请求（上架、价格、元数据保存、模拟冲突及元数据删除），补充宽度零写入；全部由本地夹具接收，没有发往远程站点。已实际查看最终中文桌面与菜单、320px 深色、英文手机、阿语桌面和阿语手机菜单截图。

最终 `web/dist/index.html` SHA-256 为 `B1E5F09041036AD197D08E70D54F1F13CCA04271C6667AE47CE772F85ECF88A0`。本轮保留第八轮已存在的本地提交 `868612d`，未执行新的 Git 提交、部署、重启或修改远程模型 / 价格 / 账号数据。交付为本地源码、生产资源及回归证据，远程更新后仍需按实际配置验收。

## 第十轮：服务分组列表与编辑弹窗红框对齐（2026-12-21）

### 1. 差异分析与实施方案

范围为 `/console/system/groups` 的列表与编辑弹窗，依据用户的两张参考图。当前列表已经具备六列和真实分组数据，但仍有旧十列宽度规则，名称使用徽标并插入“更多配置”，缺少总数 / 常驻刷新栏，操作为图标。编辑弹窗首屏混排机器标识、版本信息、权限说明和账号范围，删除在页脚，整体尺寸与字段顺序不同。

调整列表为 1460px 内容卡片、约 60px 总数 / 刷新栏、约 42px 表头和约 66px 行高；名称使用普通加粗文本，六列重新分配宽度，右侧保留独立状态开关与文字编辑按钮。资源继续使用真实目录统计，启用实例为零时显示检查提示，读取失败不显示假零。路由 / 公开目标 / 可用模型 / 密钥绑定 / 状态统计保留在编辑弹窗的更多设置，避免日常列表撑高。

编辑弹窗按约 600px 宽度排列：名称与倍率双列、分组类型、描述、启用、更多设置及删除入口，页脚为取消 / 保存。新增时明确填写真实分组标识，编辑时标识只读收进更多设置。保存进入原变更确认，保留分组身份、元数据版本和配置版本三重校验；加入未保存草稿退出保护。新增、保存、启停、删除、失败恢复与刷新均使用现有真实接口，不添加模拟成功行为。

### 2. 当前业务边界与验证计划

参考站的“等级 0 / 1 / 2”没有对应的当前账号字段，当前可见性仅支持通用或指定真实服务器用户 ID，因此分组类型按实际通用 / 自定义账号范围呈现，不伪造等级。当前后端明确拒绝零倍率分组定义，客户端、控制器与模型层均要求 `0 < multiplier <= 100`；本轮保留该业务契约，并展示准确限制，不复制“设为 0 免费”的说明。旧配置选项中的显式零倍率继续原样展示，不默认改为 1。

验证列表比例 / 数量 / 行高 / 空态、资源启用与未知值、600px 弹窗及手机单列、字段顺序、焦点返回、草稿保护、通用与自定义名单、真实新增 / 保存 / 启停 / 删除契约、版本冲突不覆盖、非法倍率和名单、失败与重试、分页和权限。覆盖四语、深浅主题及补充宽度，使用本地生产资源与隔离接口，无远程写入。

### 3. 实施结果

移除分组页旧十列尺寸规则，改为六列显式宽度：22 / 13 / 22.7 / 28.3 / 7.5 / 6.5%。标题、内容边距、卡片圆角及阴影跟随前两轮页面；列表增加真实总数和固定刷新，启用实例为零时显示检查提示。资源统计在一次目录遍历中汇总，仍按实例投放、渠道启用及实例可用状态计数，不将分组启用等同于网关一定可调用；目录缺失或失败显示“—”。已存在的零倍率选项显示 `0.0×`，缺失倍率显示“—”，两者保持区别。

编辑弹窗宽 600px，名称和倍率双列，类型使用真实通用 / 指定账号选项，描述、启用及删除与更多设置依次排列；机器标识、版本、路由策略、公开目标、模型 / 密钥 / 状态统计收在更多设置。新建仍必须填写独立机器标识，编辑不能改写该标识；自定义名单默认保留，显式勾选替换后才编辑名单，超出 JavaScript 安全整数范围的账号 ID 仍以字符串保存。

“保存”进入原变更确认，展示实际倍率及账号范围；启停、删除继续经过确认，取消不发送写入。加入未保存草稿保护、确认返回编辑和双弹窗关闭后的原按钮焦点恢复。刷新使目录、资源及已打开的路由查询失效并重读，草稿不重置；新版本导致冲突时阻止覆盖。没有调整后端分组、计费、权限或统计契约。

### 4. 最终验证与交付边界

| 验证 | 结果与证据 |
|---|---|
| 定向单元 | 2 文件 / 36 项通过，覆盖配置协议、身份 / 版本保护、倍率校验、旧零倍率、名单格式与 int64 边界、真实会话权限及错误缓存隐藏；日志 `tmp/groups-alignment-unit-final.log` |
| 桌面完整流程 | 中文 1920px 浅色通过新增、非法标识 / 零负倍率 / 超限倍率 / 重复及越界账号拒绝、精确账号字符串保存、自定义名单原样保留、修改、启停确认及取消、公开目标与嵌套路由入口、删除 / 返回编辑、409 草稿保留、资源错误 / 缺失 / 禁用、配置错误 / 版本保护缺失 / 空数据 / 旧倍率及 28 条分页恢复；日志 `tmp/groups-alignment-browser-zh.log` |
| 多语言主矩阵 | 中 / 英 / 阿 / 韩 × 1920px 浅色 / 390px 深色共 8 组通过。覆盖六列比例、真实实例数、弹窗宽度和字段排列、正常关闭与草稿关闭焦点、Esc、启停取消、刷新和无障碍；韩语沿用既有部分英文回退。另验证普通 / 财务 / 管理员 3 类权限。日志 `tmp/groups-alignment-languages.log`、`tmp/groups-alignment-mobile.log` 及上述中文桌面日志 |
| 补充宽度 | 中文 320 / 640 / 1024 / 1440px 4 组通过，表格内部横向滚动，弹窗窄屏单列，页面无横向溢出；日志 `tmp/groups-alignment-responsive.log` |
| 构建与扫描 | 前端生产构建 / TypeScript、586 键国际化扫描、Go build/vet 和最终含前端资源构建通过；日志 `tmp/groups-alignment-build-final.log`、`tmp/groups-alignment-i18n.log`、`tmp/groups-alignment-go-build.log`、`tmp/groups-alignment-go-vet.log`、`tmp/groups-alignment-go-frontend-final.log`。本轮未运行 Go 全量，仍有既有大分包提示 |

1920px 下主容器 1540px、卡片 1460px、起点 y=150px、工具栏 60px、普通行 66px；普通编辑弹窗实际为 600px 宽、约 552px 高，与参考图保持一致的尺寸和字段节奏。背景模糊仅作用于该弹窗的遮罩，没有修改公共弹窗布局。已查看最终中文列表 / 编辑弹窗、英文手机、320px 深色及阿语手机弹窗。

汇总证据为 `web/test-results/groups-alignment-20261221/report-combined.json`，其中保留各原始报告路径及同一资源哈希。原始证据分别位于 `groups-alignment-20261221/`、`groups-alignment-mobile-20261221/`、`groups-alignment-languages-20261221/` 和 `groups-alignment-responsive-20261221/`，均在 `web/test-results/` 下。共 12 组页面、3 类权限，零页面脚本异常、零严重 / 致命无障碍失败；7 次写入全部由隔离夹具接收，包含一次模拟版本冲突，不代表远程配置发生变化。

最终 `web/dist/index.html` SHA-256 为 `C5322BEAD1B1C18F5F1A8A6E5EC86027D9B0BD34BEF83A4936974C2E24E6AFC4`。本轮未执行 Git 提交、部署、重启或修改远程分组 / 价格 / 账号数据。当前按真实账号名单控制可见性、倍率必须大于 0 的后端差异仍保留；未宣称已支持参考站等级范围或零倍率免费分组。

## 第十一轮：渠道资源主列表红框对齐（2026-12-21）

### 1. 差异分析与实施方案

本轮范围为 `/console/system/channels`。参考图包含标题、资源 / 路由来源说明、两种视图、搜索 / 分组 / 状态筛选，以及每行展开、测试、启停和更多操作。当前紧凑页主列表读取导入资源快照，实际网关渠道的新增、测试、资源启停和编辑另在后台渠道管理页，两类渠道身份并不可以凭名称或数字 ID 混用。

主列表调整为真实网关渠道，使用已有 `/api/channel` 的脱敏信息与权威资源状态，按渠道 / 按模型展示，支持查询、分组与状态筛选、展开和双层分页。顶部增加来源说明，路由快照状态读取现有路由观测接口；无观测或失效时显示未确认，不写死“本地优先级与权重”。导入资源的同步、映射、发布、详情及故障管理保留在下方管理区，不据此自动绑定或改写网关授权。

列表按 1460px 卡片、约 68px 工具栏、约 69px 渠道行排列。右侧展开图标控制资源展开，测试图标仅打开现有连接测试弹窗，状态开关打开现有逐资源 / 全部启停管理，不因点击图标就发送测试或整渠道变更。新增和编辑直接打开已有真实渠道编辑器；更多操作支持复制渠道编号 / 上游地址和确认删除，不复制密钥，不展示模拟成功提示。现有账号角色、托管路由边界、资源发布版本保护和上游费用说明保留。

### 2. 验证计划与业务边界

参考的“自建 / 云平台 / 原厂”等业务来源分类没有当前字段，展示实际渠道协议 / 供应商类型；分组名称从真实配置读取，缺失时回退原 ID。启用实例使用权威资源状态，未知和真实零保持区别。当前路由仅展示观测能证明的状态，不将目录存在或渠道启用等同于托管路线已经发布。

验证两种视图、搜索和筛选、无资源渠道、真实零与未知状态、展开 / 收起、双层分页、刷新保留输入、复制成功 / 失败、测试弹窗取消与测试请求、逐资源启停、删除确认及失败恢复、新增 / 编辑入口和权限。覆盖四语、深浅主题及补充宽度，使用本地生产资源与隔离接口，未调用真实付费上游、未写入远程配置。

### 3. 实施结果

主列表新增独立网关渠道目录，读取真实渠道和权威逐模型资源状态；旧导入快照列表、映射、同步、发布及故障管理保留在下方折叠区。两者不凭名称或数字编号推测关联，也不自动发布托管路线。来源栏展示本地网关及实际路由观测，未加载、待同步和未确认分别呈现。

按渠道 / 按模型视图、词项搜索、分组 / 状态筛选、资源展开、20 条父级及子级分页、刷新后输入保留均在原页面操作。分组标签优先使用真实名称，协议 / 厂商类型来自渠道配置；未知或不一致的资源状态显示“—”，真实无资源显示 `0 / 0`，不能将模型声明数量当作已启用数量。

行内操作包括资源展开、连接测试、资源状态管理及更多菜单。测试保留实际模型 / 协议选择与费用说明，图片 / 视频入口位于测试弹窗；点击图标本身不请求上游。状态入口复用既有逐资源和全部启停管理，部分启用单独显示。新增 / 编辑经受控 URL 动作打开既有后台表单，编辑初始密钥为空，不回填脱敏密钥；动作消费后刷新或取消不会再次打开。更多菜单支持真实异步剪贴板反馈、编辑和确认删除；失败不会显示复制成功。

菜单样式抽为共享文件，保留原模型页键盘 / 焦点行为，渠道可提供自己的无障碍名称。普通网关渠道新增、编辑、状态及删除沿用现有接口；本轮没有为这些接口新增修订号并发控制。导入与托管发布的原版本保护保持不变。

### 4. 最终验证与交付边界

| 验证 | 结果与证据 |
|---|---|
| 定向单元 | 5 文件 / 50 项通过，覆盖真实资源与声明元数据的区别、未知 / 零 / 部分启用、非法资源状态、搜索与分组、跨渠道模型汇总、编号安全范围、原渠道状态 / 媒体模型及模型表渲染；日志 `tmp/channels-alignment-unit-final.log` |
| 中文完整交互 | 1920px 浅色通过实际测试请求与成功结果、逐资源及批量启停、失败保留状态、复制成功 / 失败、新增 / 编辑深链与空密钥初始化、删除取消 / 确认、四类相关数据刷新、失败隐藏旧数据、筛选值保留、导入源与网关数据隔离、未知 / 非法状态及父子分页；日志 `tmp/channels-alignment-browser-zh.log` |
| 多语言主矩阵 | 中 / 英 / 阿 / 韩 × 1920px 浅色 / 390px 深色共 8 组及普通 / 财务 / 管理员 3 类权限通过。包括视图切换、搜索 / 分组、刷新保留输入、22 条资源分页、菜单键盘与焦点、复制、测试和资源管理取消、无障碍及行内按钮不超出卡片；韩语采用既有部分英文回退。日志 `tmp/channels-alignment-languages.log`、`tmp/channels-alignment-mobile.log` 及中文桌面日志 |
| 补充宽度与共享组件 | 中文 320 / 640 / 1024 / 1440px 4 组通过，窄屏完整保留操作并无页面横向溢出；日志 `tmp/channels-alignment-responsive.log`。另完成模型页中文 390px 共享菜单 / 定价入口回归，零写入、零脚本异常，日志 `tmp/channels-shared-menu-models.log` |
| 构建与扫描 | 前端生产构建 / TypeScript、586 键国际化扫描、Go build/vet 及最终含前端资源构建通过；日志 `tmp/channels-alignment-build-final.log`、`tmp/channels-alignment-i18n.log`、`tmp/channels-alignment-go-build.log`、`tmp/channels-alignment-go-vet.log`、`tmp/channels-alignment-go-frontend-final.log`。本轮未运行 Go 全量，仍有既有大分包提示 |

最终桌面主容器 1540px、卡片 1460px、卡片起点 y=190px、工具栏 67px、渠道行 69px。视觉复核发现旧测试组件固定 320px 宽度挤出开关和省略号，已在紧凑行中限制为 32px，并加入按钮边界检查；测试结果和媒体说明留在弹窗内，不将已完成测试的文字卡片插入窄操作区。已实际查看最终中文桌面、320px 深色及阿语手机；资源状态弹窗与模型视图截图保存在相应证据目录。

汇总证据为 `web/test-results/channels-alignment-20261221/report-combined.json`，保留同一资源哈希及全部原始报告路径；原始报告分别在 `channels-alignment-20261221/`、`channels-alignment-mobile-20261221/`、`channels-alignment-languages-20261221/` 和 `channels-alignment-responsive-20261221/`。共享菜单回归位于 `web/test-results/channels-shared-menu-models-20261221/`。主任务共 12 组页面、3 类权限，零页面脚本异常、零严重 / 致命无障碍失败。

浏览器记录 6 次隔离请求：1 次连接测试、1 次逐资源启停、3 次批量状态请求（含 1 次模拟失败）、1 次删除。全部由本地夹具响应，未访问真实上游、未创建远程渠道、未更改远程状态；剪贴板使用隔离适配器，没有覆盖用户系统剪贴板。新增 / 编辑入口验证了实际表单打开和取消，未提交真实凭据。

最终 `web/dist/index.html` SHA-256 为 `B2E1529EB904B966221BC4234227C4F67AA0384322E1CC060F289EC9C4E03A30`。本轮未执行 Git 提交、部署或重启，现有本地提交 `b7a7fb1` 保留。参考站业务来源分类与精确路由名称无对应字段时，继续展示真实渠道协议 / 厂商及路由观测；未将导入资源状态或渠道启用冒充实际托管授权。

## 第十二轮：请求与尝试列表及可展开统计对齐（2026-12-21）

### 1. 差异与实施方案

本轮按用户的默认态及“统计详情”展开态两张截图调整 `/console/system/requests`。当前已具备十二列管理表格、真实分页和筛选，但日期与其他控件分散，搜索即时触发，六项统计默认展开，表格尚未利用日志中已存在的首内容耗时、模式、密钥名和冻结倍率。导出按钮原本只打开本人独立 UTC 导出任务，并不导出管理页当前筛选。

管理页采用单独组件，个人调用页保持原流程。桌面按 1460px 内容区布局：标题右侧成本开关 / 刷新 / 导出，单行带标签的筛选栏，紧凑统计条及可点击的统计详情，随后是固定比例十二列表格。展开显示六项卡片与四类比例，支持键盘及折叠；窄屏筛选换行、指标降列、表格内部滚动。

搜索与日期使用本地草稿，点击搜索 / 应用后才提交 URL 并重置分页，刷新保留当前查询；保留报表绝对时间边界和未展示的精确筛选。补充终止阶段筛选，继续采用真实状态、准入、HTTP 与统一展示时区。行点击及时间 / 编号按钮打开原详情，完整编号、时间及金额保留可访问文本或提示。

### 2. 数据与功能边界

新增当前筛选全部匹配日志的精确客户实扣合计，沿用现有整数及 BigInt 金额聚合，不能用当前页合计冒充全量。管理页批量投影当前账号 / 渠道名称并标明非历史名称；保留原 ID，并使用规范字符串表示大整数编号。已采集的首内容耗时和请求模式直接适配，不拿总耗时假充 TTFT；流式速度只在相关测量有效时计算。缓存与倍率来自原计费证据，不从实时价格反推。

当前接口没有正在处理请求计数、独立执行终态、客户端交付状态、结算完成状态及上游采购成本。相关项保持“—”并说明口径；正常结束率按匹配日志的成功数 / 总数计算，不伪造 0 或 100%。成本开关可展示成本列，但无采购记录时仍为未知，不把客户费用复制为上游成本。

管理导出在现有日志接口增加只读 CSV 格式，沿用相同权限和筛选，并使用既有导出行数上限与 CSV 注入防护；普通账号和 `scope=mine` 仍强制本人范围。管理搜索可匹配账号 / 渠道当前名称、密钥名 / 编号及资源诊断，普通用户不能借这些条件探测隐藏渠道；不改账务、授权或日志采集契约。

### 3. 验证计划

验证折叠 / 展开、六卡 / 四比例及未知口径，12 / 13 列、真实零值、TTFT / 模式 / 缓存 / 冻结倍率、精确全量金额、大整数编号、搜索与应用、日期边界与报表绝对范围保留、清空 / 刷新 / 分页、详情及焦点、导出过滤 / 权限 / CSV 安全及错误恢复。覆盖四语、主题、桌面 / 手机与补充宽度；使用本地生产资源和隔离 API，无真实上游调用或远程写入。

### 4. 实施结果与统计口径

管理请求页使用独立组件，标题操作、筛选卡、紧凑汇总、十二列表格及分页按参考排列；“统计详情”初始收起，点击或空格键展开六张指标卡与四类比例，再次操作收起，按钮同步 `aria-expanded` 和箭头方向。小屏保留全部控件，表格在卡片内部横向滚动；原个人调用明细及独立 UTC 导出入口保持原流程。

搜索 / 状态 / 终止阶段 / 日期先保留草稿，点击搜索或应用才更新 URL 并回到第一页。仅修改搜索等条件时保留报表原始 `from/until` 和精确模型 / 分组条件，日期真正改变后才使用展示时区完整日历日重新计算边界；结束时间不包含。清空移除当前筛选但保留本人范围。刷新和分页沿用已应用条件，时间 / 编号按钮及行点击打开原详情。统计区下方保留可展开的 UTC 查询边界、入口 / 拒绝 / 尝试 / 历史记录、429 及缺少日志审计计数。

日志接口新增全部匹配记录的 `charged_nano`，在同一读取快照中沿用既有逐行大整数聚合，保留纳美元余数，避免当前页求和和 SQL 整数求和溢出。账号 / 渠道当前名称按页批量查询，仅管理员获得；列表显示当前名称并标明不是历史快照。日志、账号、密钥及渠道规范引用均保留 int64 字符串，旧安全整数仍兼容；普通账号的渠道信息及跨账号记录继续隐藏。搜索新增密钥名称 / 编号，管理账号可查询当前账号 / 渠道名称及资源路由证据；`log_` 引用保持日志编号语义，不扩展成同号账号或密钥。

表格按实测 `first_content_ms`、响应耗时和请求模式显示 TTFT、流式及首内容之后的平均输出速度；速度采用参考图对应的 `(输出词元数 − 1) / 首内容后的响应秒数` 估算，输出不足 2 个词元时不显示速度；没有相关测量时显示“—”。TTFT 是入口开始到上游首内容，不证明客户端已收到内容。缓存读写来自冻结计费证据，倍率读取历史分组倍率，缺失不补零、不引用当前价格。客户费用按四位摘要及非零下限显示，标题保留九位精确金额，继续使用实际 USD。

新增 `/api/log?format=requests_csv` 只读下载，复用列表的全部条件、本人 / 管理员权限、既有导出上限和 CSV 转义。前端使用统一 HTTP 客户端的 CSV 响应模式，保留预期账号请求头、返回身份校验、会话变化丢弃和取消信号；旧后端返回 JSON 时提示导出失败，不将 JSON 冒充 CSV 下载。厂商、调用类型、请求模式等文本字段一并做公式转义。此入口不创建导出任务，也不改账务。

当前未提供处理中计数、独立执行完成、客户端交付、结算完成和上游采购成本的可信统计，界面保留对应卡片及“—”说明。正常结束率仅表示当前全部匹配最终日志中的成功比例；零分母仍为未知。上游成本开关可打开附加列和口径说明，但不会复制客户费用作为采购成本。当前“终止原因”选择对应后端 `failure_stage`，按实际终止阶段筛选，不虚构另一套终止原因枚举。新增汇总会读取匹配日志的金额字段，大窗口仍有与匹配记录数相关的读取成本；本轮没有做大规模日志性能压测。

### 5. 最终验证与交付边界

| 验证 | 结果与证据 |
|---|---|
| 前端定向及全量 | 定向 6 文件 / 77 项通过、2 项既有跳过；全量 134 文件 / 1392 项通过、4 项既有跳过。覆盖 UTC 精确边界、夏令时完整日历日、查询条件一致、零分母、规范大整数、缺失 / 实测零耗时、速度估算、缓存、金额及 HTTP 身份保护。日志 `tmp/requests-alignment-unit-final.log`、`tmp/requests-alignment-unit-all.log` |
| 后端日志专项 | controller / model 共 8 个顶层测试通过，另含 5 个 CSV 子场景。验证分页前精确合计、超 int64 金额合计、纳美元余数、名称 / 大整数引用、管理员与本人范围、普通用户隐藏渠道、转义搜索、日志引用不扩展匹配、组合筛选、空结果零额及 CSV 文本公式转义。日志 `tmp/requests-alignment-go-tests.log` |
| 四语主矩阵 | 中 / 英 / 阿 / 韩 × 1920px 浅色 / 390px 深色共 8 组通过。逐组验证统计展开 / 收起及空格键、六卡 / 四比例、12 / 13 列、有效与未知测量、冻结倍率 / 缓存、微小非零金额、筛选草稿 / 应用、刷新 / 分页、原详情、CSV 下载 / 不支持恢复、绝对报表边界保留、无效 / 完整日期、清空 / 本人范围、汇总缺失、读取失败隐藏旧数据和空数据。韩语沿用部分英文回退。日志 `tmp/requests-alignment-browser-main-final.log` |
| 补充宽度及权限回归 | 中文 320 / 640 / 1024 / 1440px 4 组通过，控件可操作，表格内部滚动且页面无横向溢出；普通 / 财务 / 管理员 3 类角色边界及个人调用明细的原导出 / 详情入口通过。日志 `tmp/requests-alignment-browser-responsive-final.log` |
| 构建及扫描 | 前端生产构建 / TypeScript、586 键国际化扫描、Go build / vet 和最终含前端资源构建通过。日志 `tmp/requests-alignment-build-final.log`、`tmp/requests-alignment-go-frontend-final.log`。本轮未运行 Go 全量；仍有既有前端大分包提示及服务端渲染测试中的 useLayoutEffect 提示 |

最终 1920px 内容宽 1460px，标题 y=92 / h=36，筛选卡 y=140 / h=88，统计条 y=240 / h=47；展开六卡 h=94，四比例外卡 h=188，表格 y=605，表头 h=56、普通行 h=62。已实际查看中文桌面、320px 深色和阿语手机截图；修复旧通用 small 样式增加行高、未知说明撑高卡片及阿语页码颠倒的问题，速度修正后按参考图显示 132.4 token/s 的对应估算。未宣称全站逐像素一致。

首次并行启动主矩阵时，本地夹具浏览器导航超时，保留在 `web/test-results/requests-alignment-20261221/report-initial-timeout.json`；随后单独复测通过，最终两组矩阵按顺序执行，使用相同最终资源。主矩阵 / 补充宽度原始报告分别位于 `web/test-results/requests-alignment-20261221/` 和 `web/test-results/requests-alignment-responsive-20261221/`；汇总为前者的 `report-combined.json`。最终共 12 组页面配置，零页面脚本异常、零严重 / 致命无障碍失败，零意外写请求；全部接口及 CSV 由隔离夹具响应。

最终 `web/dist/index.html` SHA-256 为 `30130EA4C03ACAA031D8847BD4FCF22B2A4F252E1B94A9B961B6F6A65ACA24DD`。本轮未执行 Git 提交、部署、重启、真实收费上游调用或远程数据修改；本地基点 `8522f478` 保留。上线需同步发布 Go 后端和前端，否则新增金额 / 名称字段及当前筛选 CSV 不会由旧服务提供；旧字段缺失继续显示未知，CSV 不支持会明确提示失败。独立交付 / 执行 / 结算统计、处理中计数与上游采购成本仍待后端采集契约，未伪造参考站数值。

## 第十三轮：模型广场卡片红框对齐（2026-12-21）

### 1. 差异分析与实施方案

本轮范围为工作台的 `/console/models?view=cards`（现有路由会进入带工作台状态的 `/models?view=cards`）。参考包含居中的约 1216px 内容、标题与创建密钥、全部 / 收藏切换、搜索及调用类型 / 输入模态 / 输出模态 / 用途、厂商胶囊、分组 / 数量 / 排序 / 视图工具栏，以及四列约 292 × 260px 的紧凑模型卡片。现有模型页为公共目录共用布局，卡片较大，价格对照 / 说明和状态占据多行，缺少收藏、模型间对比、模态筛选与可选报价分组。

工作台采用独立紧凑组件，公共目录及价格对照保留。复用真实模型广场 API、创建密钥入口、模型详情、复制反馈、报价解释和弹窗焦点管理；URL 保留所有筛选与视图，详情返回恢复原条件。卡片将厂商标识、截断名称、复制和真实可用性排在同一行，依次展示调用类型 / 已知上下文、输入输出模态、当前分组报价或明确参考价、收藏 / 对比及 12 小时公开质量入口。未知元数据和未公开的质量数据保持未确认，不补造 128K、接入状态或成功率。

### 2. 功能与安全边界

分组选择必须由后端筛选当前账号可使用的实际分组，返回仅编号 / 名称；报价继续使用原账号组与所选使用组的倍率矩阵，浏览不变更账号组、密钥分组或授权。列表、筛选、详情共用分组校验，旧服务忽略分组时前端拒绝错组报价。调用类型来自已发布模型类型，输入 / 输出模态仅使用有效且与已发布类型一致的已有官方采集快照；过期、冲突或缺失保持未知。

新增筛选在服务端分页前执行，收藏 ID 用有界 JSON 数组传递，保留标识中的斜线 / 逗号等字符，空收藏不能退化成全部模型。收藏按当前已确认账号保存在本机浏览器，限 50 项并明确本机保存范围；存储失败不冒充持久保存。对比最多 4 项，打开后按当前身份与分组重新读取真实模型及报价，不沿用另一分组的卡片快照。12 小时公开分段质量接口当前不存在，仅显示灰色未知段并可进入原详情查看已有质量信息，不以个人日志或七日调用数伪造公开 12 小时统计。

### 3. 验证计划

覆盖四列尺寸与卡片节奏、全部 / 收藏、跨页收藏过滤、复制原始模型标识、调用类型 / 双模态 / 用途 / 厂商 / 高级条件、分组权限与倍率矩阵、排序 / 分页 / 视图和刷新 / 返回恢复、对比添加 / 上限 / 移除 / 弹窗 / 错误恢复、创建密钥及详情入口、未知 / 真零 / 微小价格 / 条件计价 / 参考价、旧接口与错误缓存隐藏。使用本地生产构建及隔离接口验证四语、主题和多尺寸；不进行远程写入或真实付费调用。

### 4. 实施结果与接口兼容

工作台模型页采用独立紧凑组件，公共目录的价格对照、说明和排行榜保留，并提供固定进入链接。直接访问 `/console/models` 时补齐工作台上下文，重定向保留查询 / 哈希，刷新后继续显示工作台；普通 `/models` 公共入口保持公共页面。主布局采用 1296px 外容器 / 1216px 内容，标题、收藏切换、筛选卡、分组工具栏及四列卡片按参考排列。窄屏降列，列表视图复用同一模型数据，布局切换不丢筛选和排序。

列表 API 增加调用类型、输入 / 输出模态和有界模型 ID 集合筛选，先筛选后排序 / 分页；空 ID 集合返回空结果，斜线 / 逗号等标识原样匹配，极大页码不会导致索引乘法溢出。搜索同时支持已发布能力标签及中 / 英 / 阿 / 韩常用名称。新增 facets 返回调用类型 / 双模态计数与当前账号获准使用的分组编号 / 名称。列表、facets、详情和原排名入口共用分组校验，报价使用账号原组与所选使用组矩阵，不改变账号、密钥或价格设置。

输入 / 输出模态仅投影已经保存、来源校验通过、30 天内且与当前已发布类型一致的 complete / manual 官方快照；待采集、陈旧、失败、重绑定或类型冲突不补造。卡片保留实际上下文单位与原始模型标识；复制真实标识，复制失败可使用原全局手动复制弹窗。厂商标识使用当前厂商的彩色字母图标，名称单行省略但完整名称 / 标识仍可访问。可用性显示真实当前分组状态，不冒充用户已创建密钥或成功调用。

收藏按已确认账号的本机存储键隔离，最多 50 项，浏览器拒绝写入时保留原状态并提示。收藏页说明本机保存范围；更多筛选中的管理弹窗支持移除已下架或不再可见的收藏标识，避免旧收藏占满后无法操作。对比最多四项，打开时绕过过期缓存，按当前身份与分组重新读取；未上架 / 隐藏的模型、读取失败及未知价格分别显示，弹窗支持横向滚动、键盘关闭与焦点返回。

卡片及对比继续使用实际 USD，不把参考图人民币数值写入当前账本。有效平台报价、独立维护的参考价与暂无当前分组报价区分展示，真实零与微小非零金额保持区别，条件计价不冒充固定词元价格；分时说明及独立缓存价格在原详情中继续可查。12 小时质量条显示未知灰段及明确的未提供公开数据说明，点击进入原模型详情的已有质量区域，不用七日调用或个人成功率代替公开分组统计。

新增 API 能力标记 `browse_controls_v1`，客户端对收藏 / 对比 ID 集合及调用类型 / 模态筛选要求后端确认支持；不把旧服务返回的未筛选全部列表当成成功。显式分组报价必须与请求分组一致，否则隐藏旧数据并提示重试。分组校验失败时仍可从独立读取的本人获准分组切回有效范围。旧公共目录查询键和默认接口行为保持兼容，没有新增数据库表、付费调用或网关授权写入。

交互补测修复了连续快速筛选时 URL 更新覆盖前一次条件的问题，事件导航同步衔接，初始化视图写入仍使用普通导航，避免在生命周期中同步刷新。账号原分组已经停用或不再位于可选范围时，界面明确展示原编号及不可用状态，允许切回获准分组，不把实际报价误标为 Default。另修复工作台及公共目录的创建密钥链接参数：由密钥页不识别的 `new=1` 改为其实际支持的 `create=1`，点击后进入密钥页并直接打开创建表单。

### 5. 最终验证与交付边界

前端全量 136 文件、1411 项通过，4 项既有跳过；本轮新增 19 项纯逻辑 / 查询契约测试，覆盖收藏账号隔离、字面 ID、空集合、真实零 / 微小价格、条件价、旧服务拒绝、分组一致及对比强制刷新。原公共目录渲染测试继续通过，增加创建密钥链接断言。Go 广场与快速接入目录专项共 15 个顶层测试通过，包含原有行为及新增分组权限 / 报价矩阵、模态来源、分页前筛选、旧快照隐藏和异常参数场景。生产构建、586 项翻译键检查、Prettier / gofmt / diff 检查、`go build ./...`、`go vet ./...` 及 `go build -tags frontend ./...` 均通过；Go 全量本轮未运行。

最终生产资源在隔离接口下完成中 / 英 / 阿 / 韩四语 × 1920 / 390px 共 8 组，以及中文 320 / 640 / 1024 / 1440px 共 4 组检查；三类权限均可浏览目录，普通角色未得到管理入口。1920px 实测内容宽 1216px、卡片 292 × 260px、列间距 16px，标题 / 页签 / 筛选 / 工具栏 / 首行卡片纵向位置与参考节奏一致；已人工查看桌面、手机深色、RTL 手机及对比弹窗截图。

浏览器覆盖全部 / 收藏、跨页与字面 ID、组合筛选、服务分组切换及无效范围恢复、排序 / 视图 / 返回恢复、实际报价刷新、2–4 模型对比及上限、账号收藏隔离、被拒绝存储、下架收藏管理、复制和手动复制降级、创建密钥自动打开表单、公共目录入口，以及旧服务 / 读取失败 / 空状态恢复。所有最终批次均无页面脚本异常或写请求。统一证据为 `web/test-results/model-plaza-alignment-20261221/report-combined.json`，含生产首页及源码 SHA-256、各批次结果与截图位置；浏览器脚本为 `web/tests/model-plaza-alignment-browser.mjs`，使用本地生产资源和隔离数据，不代表远程服务已更新。

实现现已保存在本地提交 `b3549700`，最终验证及交接记录随后补充。本轮未部署或修改远程账号 / 密钥 / 服务分组 / 价格，没有真实付费上游调用。新增筛选能力、分组选择及模态投影依赖新增后端字段，发布时需同时更新前后端；本机收藏、当前实际 USD 及尚未提供的公开 12 小时质量数据边界保持明确。

## 第十四轮：模型广场小时状态弹窗（2026-12-21）

### 1. 参考差异与实施方案

用户补充的截图明确了质量色块的交互：点击应保留当前模型广场，并打开居中弹窗，展示模型与日期、服务分组、统计日期选择、成功率图例、24 个小时柱、被选中的时段说明以及“查看我的调用明细”入口。上一轮卡片灰段仅链接到模型详情的质量锚点，本轮替换为原位弹窗；普通模型名称 / 卡片详情导航、收藏、对比与当前列表条件继续保留。

弹窗宽度按参考设为 850px，采用统一遮罩、圆角、关闭按钮和焦点返回；主体依次为日期与汇总、每格一小时说明、绿 / 黄 / 红 / 灰斜纹图例、事件记录边界、24 小时图表和浅底时段详情。小时柱支持点击、键盘左右 / Home / End 切换，当前选择显示品牌色描边；窄屏保留居中弹窗、内部滚动及图表横向滚动，兼容深浅主题及 RTL。

### 2. 真实统计与数据边界

核查发现，既有 `/api/status/overview` 公开状态接口已经提供跨公开资源范围的小时观测；但没有所选分组和任意日期的切片，不能直接贴到某分组的卡片。上一轮“未提供当前分组公开 12 小时序列”的边界仍适用于旧接口，本轮新增只读 `GET /api/plaza/quality?model=...&group=...&date=YYYY-MM-DD` 补齐模型 / 分组 / 日期统计，不以个人调用量或全站混合结果代替所选分组结果。

接口沿用广场会话、服务分组可见性与真实目录校验，不给予管理员越过分组范围的特殊读取。日期限制为服务器当前 UTC 日期及前 89 天；只返回该日 24 个连续小时和汇总。按日志记录时间 `created_at` 归档，过滤历史 `request_group`、实际模型、当前资源授权的渠道和上游终态；只统计完整结束的小时。无分组证据的旧记录、其他分组 / 模型 / 未授权资源、取消 / 未尝试上游和没有完成响应的纯计费错误不混入。响应已完成而账务恢复失败的记录继续按既有公开统计口径识别响应成功。

成功率取真实成功数 / 请求总数，零样本为空值；≥99.9% 为绿，99% 至不足 99.9% 为黄，低于 99% 为红，已结束但无样本为灰斜纹。当天未结束的小时不显示色块或虚构样本。没有可验证的模型 / 分组事件映射，明确展示“暂未提供按模型与分组确认的事件记录；没有公告不等于没有异常”，不把缺少公告说成没有事故。统计日期及小时明确标注 UTC，调用明细入口携带精确 Unix 起止、实际模型、历史分组和本人范围。

### 3. 缓存、错误及交互实现

按身份 / 模型 / 分组 / 日期隔离查询缓存，前端验证版本标记、完整作用域、24 小时边界、已结束状态、样本计数 / 比率和汇总一致性。读取失败、旧服务缺少接口、错误日期或错组响应均显示可重试错误，隐藏旧图表。弹窗按分钟刷新；卡片只观察已经读取的有效缓存，首次浏览不为每张卡片发起统计请求。点击灰块后可读取对应 UTC 日与小时；已有缓存能使对应卡片方块显示真实状态，尚未读取的部分保持灰色。

“查看我的调用明细”使用既有个人请求页，只携带当前时段和精确模型 / 分组条件，管理员点击同样进入本人范围。新增端点不返回用户、密钥、请求编号、渠道编号或费用字段；使用私有且禁止缓存的响应头，无数据库表变更、配置修改或付费上游调用。

### 4. 最终验证与交付

前端全量 138 文件、1427 项通过，4 项既有跳过；新增 16 项测试覆盖成功率分档边界、零样本 / 未结束时段、日期与模型 / 分组作用域、连续小时、汇总一致性、非法数值、UTC 午夜、精确本人明细链接与惰性查询缓存。Go 小时统计、广场分组及既有公开状态相关 12 个顶层测试通过，覆盖历史分组 / 渠道 / 模型隔离、公开与获准私有分组、日期边界、取消 / 上游 / 计费口径和数据库读取失败。生产构建、翻译键检查、格式与 diff 检查、Go build / vet 及含前端构建通过；Go 全量本轮未运行。

使用本地生产资源和隔离接口完成中 / 英 / 阿 / 韩四语 × 1920 / 390px 共 8 组、320 / 640 / 1024 / 1440px 额外 4 组、中文 / 阿拉伯文手机深色 2 组检查。末次仅调整图例中的双向文本隔离后，再以最终构建复测中 / 阿双语 × 1920 / 390px 深色 4 组。另对原广场的桌面 / 手机操作及三类权限进行回归，收藏、对比、筛选、分组、复制与创建密钥保持可用。

已人工查看桌面空数据与有样本图表、320 / 390px 手机、深色 RTL 画面；1920px 弹窗实测约 850 × 553px，贴合参考约 850 × 550px 的大小与分区。事件提示不假定没有事故；零样本显示“数据不足”，当天未结束小时空白；灰柱、绿 / 黄 / 红分档、所选描边、日期 90 项、错误重试 / 错组响应隐藏、键盘左右 / Home / End、Esc / 关闭按钮、焦点返回及本人明细跳转均通过。补测修复了明细链接携带 `range=custom` 但没有日期输入值的问题，改用规范个人地址 `/console/usage/logs`、`range=all` 和精确 `from / until`，避免落地页面误报日期未填。

统一证据为 `web/test-results/model-quality-dialog-final-20261221/report-combined.json`，分别记录完整矩阵、末次双向文本修订及原广场回归所用资源 SHA-256，避免把较早截图标成末次构建证据。自动化脚本为 `web/tests/model-quality-dialog-browser.mjs`；所有批次无页面脚本异常或写请求，未调用真实付费服务。

改动保存在当前项目。尚未部署或修改远程服务；发布时需要同时更新前后端，旧后端缺少小时接口时弹窗会明确提示读取失败并支持重试。本轮不新增数据库表，不回填或推断旧日志的分组，不修改实际计费、密钥授权或服务分组配置。

## 第十五轮：开发文档三栏对齐（2026-12-21）

### 1. 差异分析与布局方案

用户参考为工作台中的 `/docs`：左侧搜索及分组文章导航、中央阅读正文、右侧本页内容目录；快速开始采用四步说明，第二步提供 cURL / Python / Node.js 页签、语法着色和复制。原页虽有文章路由和目录跟随，但导航为带图标的平铺按钮、首屏带额外说明卡，快速开始仅两步且 cURL / Python 分开；正文搜索实际使用人工维护的摘要，无法覆盖全部已显示内容。

沿用原文档页面与工作台 / 公共页面上下文，采用约 1344px 外容器、220px 导航、768px 正文和 180px 目录，首屏内容距 64px 顶栏再留 68px。分组为接入、接口、规则、工具配置及更多说明，使用真实链接保留打开新页、地址栏与刷新 / 返回。窄屏改为可展开的文档导航和本页目录；正文与代码可独立横向滚动，避免撑宽整页。

### 2. 实施与原有功能保留

快速开始统一为创建接入密钥、替换基础地址与密钥、准备余额并验证调用、查看用量与费用四步。创建按钮使用密钥页实际支持的 `create=1`，不创建或提交真实密钥。示例继续从既有广场接口读取可用且支持 Chat Completions 的实际模型；加载中、失败或无模型时保留明确的 `<MODEL_ID>`，不硬填参考截图中的模型。三种语言共用同一模型、示例地址、环境变量和非流式 256 token 上限，模型标识的引号、反斜线与换行按语言转义；示例域名仍要求替换为实际网关。

提取稳定的代码组件，避免正文状态变化导致示例重复卸载；提供语义化页签、键盘切换、适应主题的着色及复制按钮。复制复用现有账号 / 操作归属检查及手动复制弹窗，代码只在用户点击时复制，不读取真实密钥或发起请求。原有接口、授权、计费、错误码、限流等技术说明保留；既有 Codex 配置另设固定文章入口，Responses 原说明仍在。

新增 Gemini CLI 文章，依据官方配置和认证文档说明 `GEMINI_API_KEY`、`GOOGLE_GEMINI_BASE_URL`、`GOOGLE_GENAI_API_VERSION` 与模型变量，提供 Bash / PowerShell 示例及原生 Gemini 指南链接；明确网关模型授权及真实 CLI 工具 / 多模态 / 完整会话尚未验收，不把配置示例视为兼容性承诺。核对来源为 Google Gemini CLI 仓库的 `docs/reference/configuration.md`、`docs/get-started/authentication.mdx`，页面提供直接来源链接；没有安装或运行外部客户端。

### 3. 搜索、路由与目录

正文抽为单一渲染函数，搜索从同一 JSX 文章树读取实际段落、标题、代码及各语言示例；不执行组件、不挂载隐藏文章、不增加后台接口。搜索统一大小写、全半角和空白；保留关键词作为补充，但去掉“长查询只要包含任意短关键词就匹配”的误命中。条件存入 URL 的 `doc_q`，刷新可恢复；输入时仅筛选导航，点击结果或 Enter 才切换文章，避免打字时自动抢走当前阅读位置。支持 Escape / 清空、无结果反馈及向下键进入结果。

右侧与窄屏目录共用真实 h2、锚点及当前节状态；定位留出顶栏空间，并监听正文尺寸和窗口变化以适应代码页签重排。保留旧 `?article=`、`claudeCode` 别名、查询参数、哈希与工作台状态。更新依赖旧“导航按钮位置”的浏览器断言，改用文章标识选择，避免分组后依赖固定序号。

### 4. 最终验证与交付

前端全量 139 文件、1431 项通过，4 项既有跳过；新增 4 项实质性测试覆盖三语言请求参数一致、复杂模型标识转义、占位模型、真实 JSX 正文 / 代码索引及搜索规范化。用 TypeScript AST 比较迁移前后的文本与代码字面量，确认除重写的快速开始外，原有 15 篇文章正文保持一致。生产构建、586 项翻译键检查、格式与 diff 检查、Go build / vet 及含前端构建均通过；本轮不涉及 Go 业务逻辑，Go 全量未运行。

最终生产资源完成中 / 英 / 阿 / 韩四语 × 1920 / 390px 共 8 组，中文 320 / 640 / 1024 / 1440px 额外 4 组，以及 1 组加强交互复测。已查看桌面、手机深色和 RTL 截图；1920px 实测导航宽 220px、正文 / 代码宽 768px、右目录宽 180px，搜索与内容起点为 y=132px，第一步 h2 起点 y=276px、代码面板 y=580px，与参考首屏节奏接近。横向约 7px 的位置差来自无占位滚动条的本地浏览器环境，未用额外偏移破坏居中布局。

浏览器验证 18 篇规范文章路由与当前状态、四步目录 / 锚点 / 返回 / 刷新、窄屏导航与目录展开、代码三页签及键盘切换、复制当前原文与手动复制降级、正文及错误码搜索、无结果 / 清空 / Enter / 向下键、查询刷新和阅读位置保持，以及真实创建密钥表单入口。模型目录失败、重试与空结果保留显式占位；不会冒充有可调用模型。修正了代码色彩对比度及全局滚动留白叠加：h2 复用全局 88px 顶栏留白，不再额外叠加 88px。

证据汇总 `web/test-results/docs-alignment-20261221/report-combined.json`，含全部 13 次页面检查、同一生产资源与源码 SHA-256、文章保留核对及截图位置；脚本为 `web/tests/docs-alignment-browser.mjs`。所有最终批次无页面脚本异常或写请求。

改动仅保存在当前项目，未部署或修改远程服务，没有创建真实密钥、运行外部客户端或发起付费模型调用。本轮使用原有广场接口，没有新增后端接口或数据库表；真实客户端兼容性边界沿用各指南说明。


---

## 第十六轮：远程逐页复核、运行版本差异与统一样式修正（2026-12-21）

### 16.1 本轮结论与证据边界

**3008 当前仍未与 18443 完全对齐，而且远程运行界面与当前工作区代码不同。** 不能把前十五轮“本地已实现 / 已验证”直接解释为“远程已上线”。本轮实际登录两个站点，在同一个浏览器视口中交替检查了下列 17 个共有入口；桌面比较采用 1920 × 911。数据加载中的中间帧、不同数据量带来的滚动条以及不同账号记录，不用来判定最终布局是否一致。

本轮开始时工作区干净，源码提交为 `0f088a05`。3008 页面实际引用的入口脚本为 `/assets/index-BrCuAtam.js`；修改前本地生产包入口为 `/assets/index-DPQQKahr.js`。哈希不同本身不足以定位部署故障，但同时出现下列可见功能差异，足以确认正在比较的不是当前源码对应的同一份界面：

- 远程请求列表没有本地代码已实现的“统计详情”按钮，默认展示旧版六卡。
- 远程服务分组没有本地代码已实现的数量 / 刷新栏及常驻文字编辑。
- 远程模型列表仍使用图标编辑和旧式价格摘要。
- 远程 `/console/models?view=cards` 实际显示公共模型页，控制台侧栏丢失；本地已实现工作台上下文恢复。
- 远程文档仍是“两步快速上手”；本地第十五轮已改为四步快速开始和语言页签。

尚未读取远程容器的镜像 ID、构建提交、挂载目录或反向代理配置，**不能断定**具体是旧构建上下文、未重建镜像、旧容器、静态文件缓存还是入口指向错误。本轮未部署、重启容器或改写远程配置。

3008 登录额外要求同意协议；在用户本轮明确确认后才勾选并登录。除该登录流程外，远程仅查看、切换视图、展开统计及打开后取消表单，没有保存配置、调整余额、创建密钥、删除记录、支付或发送付费模型请求。未将真实口令、密钥、联系方式或业务金额写入本节或截图文件。

### 16.2 17 个共有入口逐页结果

“本地已具备”表示已核对本轮当前源码及前轮实现记录；不表示该版本已在 3008 上线，也不表示本轮重新执行了该页全部写操作。

| 页面 / 入口 | 本次远程实际差异 | 本地处理与验收状态 |
| --- | --- | --- |
| 工作台概览 `/console` | 主结构接近；3008 标题 28px / 650，参考为 32px / 600，指标图形仍有细节差异 | 本轮统一问候标题为 32px / 600；保留真实日期、UTC 和账本指标。已查看本地桌面结果 |
| API Key `/console/keys` | 工具栏、行间距、分组显示及统计列仍是旧布局；点击调用次数后远程列标题仍为消费 | 第六轮已有调用次数展示和统计列实现，需部署新版验证；不以两站密钥数不同判失败 |
| 调试台 `/console/playground` | 三栏分界与空态位置基本接近；表单说明、默认参数及代码面板细节有差异 | 第五 / 六轮已有三栏和四种代码示例。参数上限、真实授权及报价继续取本站数据，不复制参考站某个模型的限制 |
| 用量 `/console/usage` | 3008 标题 24px，使用面积折线；参考为 30px 和柱状图。默认工具栏多一项厂商筛选 | 本轮改为柱状图，标题 30px / 600；默认按密钥、模型、分组、类型排列，厂商保留在“更多”；统计说明移至页尾，UTC 仍在图表和精确范围中可见 |
| 服务质量 `/console/quality` | 3008 的容器为 1600px、标题 26px，顶部说明将指标卡向下推；参考容器为 1540px | 修正真实内部 section 名 `service-quality` 的容器规则；标题、卡片圆角 / 阴影、间距及表格桶布局统一。日期移到“统计单元”下，统计口径保留 |
| 余额与充值 `/console/billing` | 钱包 / 充值 / 趋势 / 资金布局基本一致；3008 有模拟充值提示及真实账本区 | 保留现有布局及实际 USD 口径。模拟充值与 API 余额不得为贴图而合并；本轮未执行支付或调账 |
| 账号中心 `/console/account` | 标题被旧规则压成 26px；头像、资料 / 安全说明和右侧安全摘要不同 | 本轮修复标题覆盖，桌面 30px、手机 24px，头像采用参考的彩色渐变。保留本站真实安全能力，未伪造完成度或邮箱登录状态 |
| 运营概览 `/console/system` | 远程指标仍为 4 + 3 两行，图例和下半区有差异；参考本次还出现统一终态口径区 | 第七轮已有七卡、堆叠图及排名布局。当前后端缺少部分执行 / 交付 / 结算终态字段，不可补造 100% 口径值；仍需同版本远程复验 |
| 账号管理与对账 `/console/system/accounts` | 远程缺少系统管理眉题，表头、筛选和操作仍为旧版 | 第八轮已实现主表布局、双行指标、筛选与分页。真实等级 / 权限字段与参考并非同一模型，按已有契约展示 |
| 标准模型与价格 `/console/system/models` | 远程定价仍为简短输入 / 输出摘要，编辑为图标；参考为两行价格、计费标签及文字编辑 / 更多 | 第九轮已实现两行定价、常驻刷新、文字编辑和更多操作。保留真实币种、待定价和时段价格，不复制参考报价 |
| 服务分组 `/console/system/groups` | 远程没有数量 / 刷新栏，列宽、操作样式及更多设置位置不同 | 第十轮已实现六列表格与约 600px 编辑弹窗。本轮重新打开参考弹窗核对名称 / 倍率 / 类型 / 描述 / 启用及底部操作，未保存 |
| 渠道资源 `/console/system/channels` | 远程仍以导入资源目录为主，顶部按钮、来源信息及渠道操作与参考不同 | 第十一轮已改为真实网关渠道主列表，导入目录管理保留为下方管理区；需前后端同时更新后验收 |
| 请求与尝试 `/console/system/requests` | 远程仍是旧筛选、两行统计卡、旧表格；没有统计详情折叠 | 第十二轮已有紧凑统计及可展开六卡。本轮验证参考“统计详情”展开后 `aria-expanded=true`，再次收起为 false；没有执行导出任务或修改记录 |
| 运维与系统设置 `/console/system/sync` | 五个主入口接近；参考首屏为重试 / 权限 / 会话保持等配置，3008 为请求限流等四个子页签 | 主导航复用，本站独有的限流、重试保护与配置流程保留；这属于设置能力 / 信息架构差异，尚不能宣称整个面板逐项一致 |
| 模型广场 `/console/models?view=cards` / 工作台侧栏模型入口 | 远程旧入口会显示公共壳层；卡片、筛选、收藏 / 对比及报价布局与参考差异较大 | 第十三 / 十四轮已有 1216px 内容、四列卡片、收藏 / 对比和小时状态弹窗；本次参考小时弹窗为约 850 × 551px，24 小时灰斜纹 / 时段说明符合前轮目标。新增接口也需上线 |
| 开发文档 `/docs` | 远程仍为旧导航和两步内容，代码不是新的三语言页签 | 第十五轮已实现三栏、四步、18 篇入口、搜索 / 锚点及代码页签。远程仍未体现该实现 |
| 服务状态 `/status` | 基本为概览 / 历史块结构，但顶部间距、图例、类型筛选、分组及采样状态口径不同 | 保留本站公开资源范围；参考的按组统计不能用跨组公开数据冒充。小时详情已有前轮真实接口实现，分组与公开范围的差异仍需按接口契约分别验收 |

### 16.3 本轮新增修正及统一原则

1. **消除跨页标题覆盖。** `console-redesign.css` 原来用高优先级 `!important` 将嵌套页面标题强制为 26px。改为低优先级 `:where(...)` 默认规则，由页面自身字号生效；手机默认规则同样收窄。实际看到账号与质量标题恢复到 30px，而不是仅在源码里写了 30px。
2. **统一共有壳层。** 顶栏间距为 12px；调试台 / 渠道用方框终端图标，运营概览 / 账号 / 分组对应同一套参考图标。侧栏仍为 224px，顶栏 64px，正文按共有容器与响应式边距计算。
3. **修正质量页遗漏。** URL 为 quality，但组件内部 section 实际是 `service-quality`。仅写 URL 名的 CSS 选择器不会命中；本轮使用真实属性名，将正文恢复为 1540px 上限及 28px 顶部 / 40px 桌面内边距。指标卡与参考首行位置接近，五种真实输入桶仍保留，不伪造参考的三种分桶。
4. **用量布局与图形一致。** 主筛选缩为四项并保留厂商筛选能力；柱宽最多 36px，不再用平滑面积线暗示离散日期之间的连续消耗。费用 / 调用 / 用量、小时 / 天、精确金额和明细入口仍使用原数据与查询。
5. **统一额外管理入口的标题默认值。** `refinement.css` 中旧管理页默认标题从 26px 统一为桌面 30px / 手机 24px；保留已独立对齐的 system-aligned 与 extension 页面规则。账务对账远程实际仍为 26px，是本轮确认的旧规范实例。

额外管理入口（账务对账、事件公告、地区档案、审计、兑换码、任务插件、网关配置）不能因参考侧栏没有一项同名入口就删除。它们通过共用标题、卡片、按钮及表单基础规范保持一致；本轮未完成这七页全部交互的远程重验。追加检查在账务对账导航时一度超时，恢复后已读取其标题与无溢出状态，不将中断检查写成七页通过。

公共首页和登录也存在信息架构 / 文案差异：首页示意图、模型目录区及协议示例与参考不同；登录存在帐号方式和协议确认差异。本轮以用户指定的工作台 / 系统页为主要范围，没有为视觉相同而改动登录义务、认证方式或重写公共首页。

### 16.4 发布版本需要如何核实

先核对交付源码与实际构建上下文，再构建运行产物。当前 Dockerfile 的正确路径是：前端安装并构建 → 将该 stage 的 dist 复制到 Go stage → 带 `frontend` 标签构建嵌入式后端。只执行容器启动或只替换宿主机 dist，不能证明正在运行的二进制已嵌入新版页面。

发布后至少用这四个可见标记核验版本：请求页出现可开关的统计详情；分组页出现数量 / 刷新栏与文字编辑；旧模型广场入口保留侧栏；文档快速开始有四步和三语言页签。同时核对镜像提交标签、页面当前引用资源和相关新增 GET 接口，前后端一起更新。没有这些证据之前，本表中“本地已具备”的页面仍为远程待验收。

### 16.5 本轮验证记录

- 前端全量单元：139 文件、1431 项通过、4 项既有跳过；后续布局整理后又执行用量 / 导航 / 概览专项，4 文件、25 项通过。没有将历史浏览器脚本结果计作本轮新验收。
- 生产构建、i18n 586 键及更改文件格式检查通过；本轮仅前端，已执行含前端 Go 构建。最终补充检查结果见下方收尾记录。
- 通过本地合成数据 HTTP 服务实际查看新版页面，未访问真实付费上游。用量费用 / 调用切换后仍显示柱状图，厂商筛选可展开且 URL 保留选中值；质量说明可打开 / 关闭，手机改用单元卡片。
- 已查看 1920px 桌面用量 / 质量 / 账号，以及 390px 深色用量 / 质量 / 账号；另查看阿拉伯语 RTL 质量、英文和韩文用量。所查页面无整页横向溢出；韩文有既有英文回退文案，未将其写成完整韩文翻译验收。
- 调整视口后需要重新导航或刷新再读取样式；本轮曾观察到宽度值先更新、媒体查询样式稍后才生效，未使用该中间帧作最终证据。真实远程含私有行数据的画面只在会话内查看，未保存成截图文件。

**本轮完成的是逐页复核和上述本地修正，不是“远程全站已达到 100% 一致”。** 远程运行版本更新、设置面板信息架构、公开 / 按组状态范围和部分终态字段，仍需按上表分别处理及复验。

#### 16.5.1 最终收尾

- 最终生产构建及 `go build -tags frontend ./...` 通过；本次本地入口为 `/assets/index-unMMsJWi.js`。该值只标记本地构建，不能用来断言远程已更新。
- 更改的 10 个前端源文件格式检查和 `git diff --check` 通过。全项目 `format:check` 报 `src/components/product-shell.tsx`、`src/tokens/theme.css` 两处既有格式问题；两文件本轮均未修改，没有为掩盖检查结果而格式化无关文件。
- 额外查看本地账务对账错误态，桌面标题确认为 30px / 36px 行高，无整页横向溢出；其合成接口未提供财务核对记录，不计作真实账务功能验收。
- 临时浏览器视口已恢复，临时检查页已关闭，本地合成数据服务已停止。未执行 Go 全量测试，未提交、推送或部署。

## 第十七轮：远程更新后的细分界面差异清单（2026-12-28，仅分析）

已重新走查 3008 与 18443 的 17 个共有入口，重点打开新增、编辑、详情、导出、对比及小时趋势等二级界面。渠道八项高级设置、调试台三栏与代码页签、文档四步流程及请求统计折叠均已在 3008 出现，不能继续用第十六轮“远程旧版”作为当前结论。

本轮确认并整理 22 项界面差异，另区分倍率 0、模拟支付、UTC/自然日、资源实例和公开状态范围等业务契约差异。参考站一条密钥详情因日期/时区错误无法作为稳定基准；未执行付费调用、探测、创建、发布或资金调整。对比过程还核实：实际从控制台点击进入模型详情时侧栏保留，直接地址重载的公共壳层不能误报为点击链路缺陷。

具体触发路径、两站形态、优先级、已对齐项、未验收边界及逐页覆盖见 [ui-detail-alignment-audit-2026-12-28.md](ui-detail-alignment-audit-2026-12-28.md)。本轮仅分析记录，没有修改业务代码或远程配置。
