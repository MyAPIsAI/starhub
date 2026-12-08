看过 [rr2.png](D:/Workspace/resource/rr2.png) 红框中的 **Azure OpenAI**。结论：**上级 resource 已实现该类型的录入和连接测试，但当前 StarHub 不支持它的资源导入及原生转发。**

resource 中该类型的编号为 `3`，实现位于 [managed_catalog_profiles.go](D:/Workspace/resource/service/managed_catalog_profiles.go:98)。它与当前 StarHub 的普通 OpenAI 通道有以下差异：

| 项目 | resource 的 Azure OpenAI | StarHub 当前 OpenAI |
|---|---|---|
| 请求路径 | `/openai/deployments/{部署名}/chat/completions` | `/v1/chat/completions` |
| API 版本 | URL 携带 `api-version`，默认 `2025-04-01-preview` | 未实现该配置 |
| 密钥请求头 | `api-key` | `Authorization: Bearer …` |
| 模型配置 | 填 Azure 部署名称 | 按普通 OpenAI 模型处理 |

当前有两层阻碍：

- **导入层不支持。** [类型映射](D:/Workspace/StarHub/model/resource_entry_contract.go:73)没有 Azure 的 `typeCode=3`，导入会报 `unsupported provider typeCode 3`；同时[参数校验](D:/Workspace/StarHub/model/resource_entry_contract.go:225)明确拒绝非空 `apiVersion`。
- **转发层不支持。** 当前没有 Azure 专用适配器，普通 OpenAI 适配器固定使用上述 OpenAI 路径和鉴权方式，见 [openai.go](D:/Workspace/StarHub/relay/channel/openai/openai.go:32)。因此仅修改 BaseURL 或增加类型映射，仍无法支持截图里的 Azure 模式。

需要注意：当前导入会先校验整份数据，**只要导出中包含一个 Azure 通道，整次导入就会失败**，其他通道也不会在此次更新，已有配置保留。

若后续实现，需要补齐 Azure 类型及 API 版本存储、部署路径与鉴权适配，再接入导入映射、探测和相关测试。

本次仅分析，未修改文件，也未发起真实 Azure 请求。
