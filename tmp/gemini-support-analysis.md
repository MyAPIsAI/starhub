# 结论:已支持 Gemini(渠道类型 25),无需为"能不能用"做更改

## 当前支持范围

**1. 原生 Gemini 入站(客户端直接讲 Gemini 协议)**
- `POST /v1beta/models/{model}:generateContent` 和 `:streamGenerateContent?alt=sse`(internal/router/router.go:313);`GET /v1beta/models` 模型目录(controller/gemini_catalog.go)
- 请求体字节级透传,`x-goog-api-key` 鉴头(relay/channel/gemini/gemini.go:46),但仅允许路由到 Gemini 渠道(controller/relay_gemini.go:40)
- 完整计费链路:预扣费(EstimateGeminiPreConsumeQuota)、按 usageMetadata 分类计费(prompt/candidates/tools/thoughts/cached,relay/dto/gemini_usage.go)、流式逐帧核算(controller/relay_gemini.go:146)

**2. 跨协议转换(OpenAI / Claude 入站 → Gemini 渠道)**
- IR → `BuildGeminiChatRequest`(relay/dto/gemini.go:42),含 system→systemInstruction、工具声明、functionCall、base64 内联图、temperature/topP/stopSequences
- 响应回转 IR 再序列化为入站协议(dto/gemini.go:155)

## 与 new-api 相比的差距(如需增强,可参考其改法)

| 差距点 | 现状(StarHub) | 参考 new-api 做法 |
|---|---|---|
| Gemini 入站 → 非 Gemini 渠道 | 不支持:`parseInboundChat` 只解析 OpenAI/Claude(controller/relay.go:1400),Gemini 入站被锁死在 Gemini 渠道 | 补一个 Gemini→IR 的解析器即可复用全部转换矩阵 |
| functionResponse.name | 用 OpenAI 的 `tool_call_id`(`call_xxx`)填函数名(relay/dto/gemini.go:99),Gemini 要求真实函数名,跨协议工具循环会失败 | new-api 按 tool_call_id 回查前一条 assistant 消息中的函数名;给 IR 的 ChatMessage 加 ToolName 字段 |
| URL 图片 | 转换路径只透传 base64,URL 图片被丢弃(relay/dto/gemini.go:65) | new-api 转 fileData/inlineData 并校验 MIME |
| thinking 映射 | IR 无 thinking 字段,OpenAI reasoning_effort 不会映射成 thinkingConfig | new-api `relayconvert/reasoning/gemini.go` 按模型能力映射 budget/level |
| 嵌入 / 图像生成 | `ModeURL` 直接返回不支持(gemini.go:38) | new-api 支持 embedContent/batchEmbedContents 与 Imagen `:predict`(adaptor.go:161) |
| 原生请求限制 | cachedContent、fileData、googleSearch 等内建工具、非 TEXT 多模态输出、candidateCount≠1 均明确拒绝(relay/dto/gemini_request.go:87-114) | new-api 均放行并计费(grounding、图像输出) |
| Vertex AI | 不支持(仅 AI Studio API Key) | new-api 有独立 vertex 渠道(service_account.go,OAuth JWT) |
| v1/v1beta 版本 | 硬编码 `/v1beta`(gemini.go:35) | new-api 按模型配置切换 |

**扩展方式**(StarHub 架构本就为此设计,README.md:13):新渠道/新能力只需实现 `relay/channel.ChatAdaptor` 并在 relay/relay_adaptor.go:29 注册一个 case;放开限制时需同步调整 smart requirements 的 capability 标签(middleware/gemini.go:24)与计费不变量。注:new-api 也未实现 `countTokens`(router/relay-router.go:194 显式按未注册路由处理),此项非差距。

---

# 完成(main-gemini 分支实现报告)

## 1. 分析文档
原样写入 `tmp/gemini-support-analysis.md`。

## 2. 在 `main-gemini` 分支上实现的更改(基于上述建议)

**跨协议正确性(最小改动集)**
- **functionResponse.name 修复**:IR 新增 `ToolName`(relay/dto/chat.go:54),OpenAI/Claude 解析器按 `tool_call_id`/`tool_use_id` 回查函数名(`resolveToolNames`);`BuildGeminiChatRequest` 用函数名而非 `call_xxx` 填 name —— 跨协议工具循环可用
- **URL 图片不再丢弃**:转为 Gemini `fileData` part(relay/dto/gemini.go:64)
- **Gemini 入站 → 任意渠道**:新增 `ParseGeminiChatRequest`(含 snake_case 规范化、工具调用/响应确定性配对 ID)+ `BuildGeminiChatResponse`/`BuildGeminiStreamChunk`;controller/relay_gemini.go 解除「仅 Gemini 渠道」限制(Gemini 渠道仍走字节级透传,其余渠道走 IR 转换);smart requirements 同步放开自动选模

**功能扩展(参考 new-api)**
- **thinking 映射**:新增 `relay/dto/gemini_thinking.go` —— OpenAI `reasoning_effort` / Claude thinking budget / Gemini thinkingConfig 三方互转,按模型家族选择 budget(2.5,Google 官方 low 1024/medium 8192/high 24576)或 level(Gemini 3/4)
- **v1/v1beta 版本钉定**:base URL 以 `/v1` 或 `/v1beta` 结尾即钉定,默认 `v1beta`(relay/channel/gemini/gemini.go:30)

**测试**:新增 dto 单测(工具循环/URL 图片/thinking/入站解析/响应封套/流帧)、adaptor 版本钉定测试、controller 跨协议 e2e(OpenAI 渠道非流+流、Claude 渠道),并更新两处旧行为断言。`go build`/`go vet` 干净;所有相关包测试通过 —— 残余失败已用 `git stash` 基线比对确认为 main 上的既有问题(claude stream EOF、controller 指标/亲和、e2e 环境类)。

**未实现(计费不变量牵动较大,见分析文档)**:embeddings/Imagen(`ModeURL`)、cachedContent/googleSearch/多模态输出限制放开、Vertex AI 渠道。README/README_CN 已同步更新。


---

# main 当前未提交 Gemini 改动复核分析（2026-12-01，原样补充）

**已实现 Gemini 的基础协议支持，也补上了部分跨协议转换，但目前不能认定为“完整支持、没有问题”。** 文档中“跨协议工具循环可用”“thinking 三方互转”等结论偏强，当前代码存在已复现的问题。

本次检查基于 `main` 的当前工作区，包含未提交和未跟踪的 Gemini 文件。

目前实际支持的范围如下：

| 能力 | 当前状态 |
|---|---|
| Gemini 原生 `generateContent`、SSE `streamGenerateContent` | 已实现，Gemini 渠道走原始请求透传 |
| OpenAI Chat / Claude 请求转 Gemini 渠道 | 已实现基础转换 |
| Gemini 请求转 OpenAI / Claude 等聊天渠道 | 本轮已补上，普通文本场景可用 |
| 上游 `/v1`、`/v1beta` 版本钉定 | 已实现；不代表网关对外新增了 `/v1/models/...` 原生入口 |
| embeddings、Imagen、Vertex AI，以及文档列出的缓存、内建工具等扩展 | 仍未实现或仍被明确拒绝 |

以下问题需要修复。其中部分来自原有公共 IR 的能力缺口，本轮开放 Gemini 跨协议后也会受影响；原生 Gemini 透传路径不一定有相同问题。

1. **P1：跨协议流式工具调用会丢失。**  
   [ChatStreamEvent](/D:/Workspace/StarHub/relay/dto/chat.go:91) 没有工具调用增量字段，[Gemini 流输出器](/D:/Workspace/StarHub/relay/chat_writer.go:109) 也只发送文本。探针输入包含函数名和参数的工具调用后，输出只有 `finishReason: STOP`，客户端收不到工具调用。  
   建议补齐工具开始、参数增量和结束事件；完成前，工具请求应限制到能够保真的路径。复杂度中高。

2. **P1：工具选择策略和参数 Schema 转换不正确。**  
   [工具策略解析](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:108) 将 `NONE` 转成 `{"type":"none"}`，将普通 `ANY` 转成 `{"type":"required"}`。OpenAI 对应的是字符串 `"none"`、`"required"`；转 Claude 时，这两种对象又会被丢弃。已复现生成错误请求。其合法类型可见 [OpenAI 官方 SDK 定义](https://github.com/openai/openai-python/blob/main/src/openai/types/chat/chat_completion_tool_choice_option_param.py)。  
   此外，Gemini Schema 的 `OBJECT`、`STRING` 被直接传给目标 JSON Schema，`parametersJsonSchema` 则没有读取。建议统一策略表示并补齐 Schema 转换，复杂度中等。

3. **P1：并行同名工具调用可能配错结果。**  
   [调用配对逻辑](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:131) 忽略原生 `id`，只按函数名排队。已复现：同一函数分别查询 Paris、London，结果逆序返回后，两个结果被配反。生成的 ID 还可能碰撞，例如第二次 `foo` 和第一次 `foo_2` 都变成 `call_foo_2`。  
   应优先保留原始 ID，缺失时生成全局唯一 ID，并校验配对。Gemini 规范明确要求返回结果与对应调用的 ID 匹配。[协议说明](https://aistudio.google.com/api-reference/generate-content)

4. **P1：thinking 尚未实现完整互转，部分模型映射错误。**  
   [OpenAI 请求构造器](/D:/Workspace/StarHub/relay/dto/openai.go:190) 和 [Claude 请求构造器](/D:/Workspace/StarHub/relay/dto/claude.go:207) 都没有输出 IR 中的 `ReasoningEffort`。因此 Gemini 的 thinking 虽然解析成功，转出去后仍会消失。  
   [模型判断](/D:/Workspace/StarHub/relay/dto/gemini_thinking.go:29) 中，宽泛的 `gemini-2.5-` 分支还会先匹配 image/native-audio，导致后面的排除分支失效；也会为 `gemini-3-pro-preview` 生成不支持的 `medium`。建议修正匹配顺序，按具体模型维护能力，并保留启用状态和原始预算。复杂度中高。[Google thinking 能力表](https://aistudio.google.com/docs/thinking)

5. **P1：跨协议时会静默丢弃原生请求约束。**  
   [Gemini 入站转换器](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:49) 没有表示 `responseMimeType`、`responseSchema` 等字段。探针中的 JSON 输出要求被入口接受，转换后却完全消失，可能返回普通文本。  
   建议建立跨协议可转换性检查：能等价转换的才转换，其余限制到原生渠道或明确报不支持，不能静默删除。复杂度中等。

6. **P1：上游缺失 usage 时，降级计费会漏算工具内容。**  
   [EstimateIRUsage](/D:/Workspace/StarHub/relay/estimate.go:27) 只估算消息文本；工具定义、函数参数以及纯工具输出没有完整纳入。[跨协议结算](/D:/Workspace/StarHub/controller/relay.go:1646) 会使用它。  
   探针中包含 4096 字符工具说明的请求，原生输入估算为 **1041 tokens**，转换路径降级估算却只有 **1 token**。这是缺失 usage 场景的少计费风险。建议按完整已发送请求和响应内容估算，并补结算回归。复杂度中等。

7. **P2：Gemini 响应中的 reasoning token 被重复计入。**  
   [GeminiUsageMetadata](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:357) 将包含 reasoning 的 `CompletionTokens` 全部写入 `candidatesTokenCount`，同时又写入 `thoughtsTokenCount`。  
   已复现：原始 completion 为 **7**、reasoning 为 **5**，转换后按 Gemini 口径读回来变成 **12**。应将可见输出与 reasoning 拆开，并验证总量一致。[Gemini 用量字段定义](https://aistudio.google.com/api-reference/generate-content)  
   **目前确认的是响应计数错误，不能据此认定当前账户已重复扣费。**

8. **P2：合法 snake_case 图片字段会被误标 MIME。**  
   [内联图片解析](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:179) 没有读取嵌套的 `mime_type`。入口能接受 JPEG，但转换时 MIME 丢失，最终生成 `data:image/png;base64,...`。`top_p` 也存在未规范化的问题。  
   建议让验证层和转换层共用字段规范化逻辑。复杂度较低。

9. **P2：模型目录与新增路由范围不一致。**  
   [模型目录查询](/D:/Workspace/StarHub/model/gemini_catalog.go:16) 仍只查询类型 25 的渠道。因此某模型可以通过 Gemini 原生入口转到 OpenAI 渠道调用，却不会出现在 Gemini 模型目录中，影响 SDK 的发现和选择流程。  
   建议按实际协议转换能力查询，同时保留原有授权、地区和资源策略检查。复杂度中等。

10. **P2：部分结束原因不符合 Gemini 枚举。**  
    [GeminiFinishReason](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:345) 会把 OpenAI 的 `content_filter` 等值原样返回，生成无效的 Gemini 枚举。  
    建议补齐明确映射，未知原因使用合适的标准值，不能直接透传其他协议的枚举。复杂度较低。

建议先修复流式工具调用、工具策略与 ID 配对、缺失 usage 的计费估算，再补 thinking 和原生参数保真，最后处理目录及响应格式。

本轮 Gemini 相关六个包的专项测试全部通过，但新增的临时隔离探针复现了上述转换缺陷，说明现有测试覆盖仍不足。没有连接真实 Google 上游验证，也没有修改文档、业务代码或提交更改。


---

# ʣ��ȱ���޸�����(2026-12-01 �ڶ���,���� 0caa782 �ύ�����,ԭ����¼)

## A. Embeddings(embedContent / batchEmbedContents)

**�ṹ��ȱ��**(�� Gemini adaptor ��������):
1. `runPassthroughMode`(controller/relay_passthrough.go:304-326)�� embeddings/rerank/TTS/STT һ��**�ֽڼ�͸�� OpenAI ��ʽ body**,û�а� adaptor ������/��Ӧת������ ���� Gemini �յ� `{"model","input"}` ��ֱ�� 400
2. `ChatAdaptor.ModeURL(baseURL, mode)`(relay/channel/adapter.go:74)**���� model ����**,�� Gemini Ƕ��˵��ǰ�ģ��ƴ��(`:embedContent`)
3. ��Ӧ�� `RelayEmbeddings` ͸����Ӧ�岢�� OpenAI usage ����(relay_passthrough.go:42),Gemini ���� `{"embedding":{...}}` + `usageMetadata`

**�޷�**:�� ChatAdaptor ����ģʽת������(Ĭ�� no-op,OpenAI ����������Ķ�):
```go
ConvertModeRequest(mode, model string, body []byte) ([]byte, error)   // OpenAI��Gemini
ConvertModeResponse(mode, body []byte) (out []byte, usage *Usage, err error)
```
- ����:���� input �� `{"content":{"parts":[{"text":...}]}}`;����(len>1)�� `batchEmbedContents` �� `{"requests":[...]}`(new-api adaptor.go:169-177 ͬ��);`dimensions`��`outputDimensionality`
- ��Ӧ:ת�� OpenAI `{"object":"list","data":[{"embedding":[...],"index":0}]}`;usage �� `usageMetadata.promptTokenCount`(����·�� relay_passthrough.go:46-49 ���������� usage)
- �Ʒ�:�� token �Ʒ�,`settleModeAttempt` ����;smart_requirements.go:221 �� `ModeURL(Embeddings)` ̽���� "embedding" ��ǩ���Զ�·��

## B. Imagen(`:predict` ͼ������)

�� A ͬһ������;`relayImage`(controller/relay_image.go:145-180)ͬ���� verbatim ת�� + `WalkImageResponse` ֻ�� OpenAI `data[].url|b64_json`(relay_image.go:194):
- `ModeURL(ImageGeneration)`:ģ���� `imagen*` ǰ׺ �� `{base}/{version}/models/{model}:predict`(new-api adaptor.go:165)
- ����ת��:prompt��`instances[0].prompt`;`n`��`parameters.sampleCount`(**Ĭ�� 4**,new-api imagenDefaultSampleCount:136 ���� ��Ĭ�ϱ�����**������**����� `imgReq.Count()`,����Ԥ������㲻һ��);`quality` hd/high��imageSize "2K";size��aspectRatio ӳ��;�ܾ� `response_format:"url"`(Imagen ֻ�� base64)
- ��Ӧת��:`predictions[].bytesBase64Encoded` �� `data[].b64_json`,�� `WalkImageResponse` �� ImageBill(�� size��quality��count �Ƽ�)ԭ������
- �� SSE �� ǿ�Ʒ���;ImageEdit ���� `ErrUnsupportedMode`���� Imagen ��ͼ��ģ��(gemini-flash-image)�� C �Ķ�ģ̬·��,��������

## C. ԭ�����Ʒſ�(relay/dto/gemini_request.go)

���������С����:

| ���� | �Ķ� | �Ʒ�/·��ǣ�� |
|---|---|---|
| fileData ͼƬ(:206)| ������ image/* + http(s) URI,�� HasImages | ����Ϊ�� ���� �� IR �������� `BuildGeminiChatRequest` ��֧�� fileData;Files API URI(��Ӧ������)�����ܾ� |
| candidateCount��1(:93)| ɾ��� | ��:usageMetadata �������к�ѡ;outcome/���˹���� candidates[0] �������;body ͸��ԭ�����ѡ |
| cachedContent(:87)| ���� | �����Ѿ���:`ParseGeminiUsage` ��ӳ�� cachedContentTokenCount��CachedTokens,token_rates.go:47 �Ļ�����ۿۼ�ֱ����Ч;��Ԥ�۵͹�(��ʣ�� contents ��),����������continuationToken(��״̬���������)�����ܾ� |
| googleSearch/codeExecution ����(:110)| ���й��� key | ��Ҫ�� capability ��ǩ("grounding"/"code_execution",middleware/gemini.go:47 ���ڰ�һ�й��ߴ�� "function_call");grounding �Ʒ����� `groundingMetadata.webSearchQueries` �������Ƽ���(new-api relay-gemini-native.go:39);��Э��ת���ᶪ����˹��� �� �谴��ǩ���� Gemini ԭ������ |
| responseModalities �� TEXT(:96)| ���� ["TEXT","IMAGE"] | **���**:���ͼ�谴�żƼ� ���� �� relayGeminiJSON/Stream �� candidates �� inlineData ����,������ tokens + ImageBill ����˵�(���� settleNativeUsage ֻ�� token ά��);Ԥ���޷�Ԥ������(�� prompt+1 �ű���);IR �������ͼ �� ��ԭ������ |

## D. Vertex AI ����

��������,�޼Ʒѷ���(usageMetadata �� AI Studio ��ȫһ��):
1. `ChannelTypeVertex = 42`(adapter.go:17,����� new-api Լ��)
2. `relay/channel/vertex` ʵ�� ChatAdaptor:
   - `NativeInboundFormat() = dto.InboundGemini` ���� ԭ�� Gemini ��վ͸����IR ת������Э�����**ȫ���Զ���Ч**(relay_gemini.go �� NativeInboundFormat �ַ�)
   - `ChatURL`:`https://{region}-aiplatform.googleapis.com/v1/projects/{project}/locations/{region}/publishers/google/models/{model}:generateContent`(region/project ��ƾ�ݽ���,�ο� new-api url_builder.go);body ��ͬһ�� protobuf JSON �� ͸��/����ֱ�Ӹ��� dto �� Gemini ����
   - `PrepareRequest`:service-account JSON �� RS256 JWT(scope cloud-platform)�� `oauth2.googleapis.com/token` �� access token �� `Authorization: Bearer`;**�� Go stdlib(crypto/rsa + x509)�����,������ CGO Լ��**;token ������+key ����������(�ο� new-api service_account.go)
   - key ��̬ = �����˺� JSON(�� key),controller/channel.go �� key У����Ӹ�ʽ��֧
3. ע��:relay_adaptor.go ���� switch + controller/channel.go Э����ӳ�� + README ������;������ mock token �˵� + aiplatform �˵�(���� JWT claims,�ο� new-api service_account_test.go)

## ����ʵʩ˳��

1. fileData ͼƬ + candidateCount(����������)�� 2. Vertex(���롢��Ʒѷ���)�� 3. embeddings(һ�νӿ���չ `ConvertModeRequest/ConvertModeResponse` ��� A+B �Ľṹȱ��)�� 4. cachedContent(�����Ѿ���)�� 5. googleSearch(���ȶ� grounding �Ƽ�)�� 6. Imagen + ��ģ̬���(ͼ��Ʒ�����,���������)��


---

# �ڶ���ʵ�ֱ���(2026-12-01,main ������,δ�ύ,ԭ����¼)

## 1. �ĵ�
��һ�֡�ʣ��ȱ���޸���������ԭ��׷�ӵ� `tmp/gemini-support-analysis.md`,�� `---` �ָ��Ķ�������䡸ʣ��ȱ���޸�����(2026-12-01 �ڶ���)����

## 2. ������ʵʩ�ĸ���(δ�ύ,������ 22 �ļ� +793/-131)

**����˳�� 1 ���� ���Ʒſ�**(relay/dto/gemini_request.go)
- `fileData` ���� image/* + http(s) URI;`candidateCount��1`��`cachedContent` ����(�����߼��л�����ۿ�);Files API / continuationToken �Ծܾ�

**����˳�� 2 ���� Vertex ����**(���� `relay/channel/vertex/`)
- `ChannelTypeVertex=42`(�� new-api ���);Ƕ�� gemini.Adaptor ����ȫ�� Gemini �߸�ʽ����;ChatURL �������� `aiplatform` publisher �˵�(֧�� global/us/eu �������� base URL ����);`PrepareRequest` �߷����˺� RS256 JWT��OAuth2 �� token(**�� Go stdlib,�� CGO**),�� key ��ϣ����������ǰ 5 ����;key ��̬Ϊ SA JSON(��ѡ `region`/`token_endpoint` �ֶ�);probe Э�鱣��ԭ�� adaptor(service/channel.go);������֤ JWT ǩ��/claims/����

**����˳�� 3 ���� embeddings + Imagen**(����˳�� 6 �� Imagen һ�����)
- ������ѡ�ӿ� `channel.ModeConverter`(ModeURLForModel/ConvertModeRequest/ConvertModeResponse),OpenAI ����������Ķ�;`runPassthroughMode`/`relayImage`/`smart_requirements`(���� `relay.ModeEndpoint`)��������
- Gemini:`/v1/embeddings`��`batchEmbedContents`(dto/gemini_mode.go,��Ӧ��ת OpenAI ��ʽ�� usage);`imagen*`��`:predict`(n ȱʡ **4** ��Ԥ���ڼ���Ч;quality��imageSize��size��aspectRatio;predictions��b64_json,ImageBill ���żƼ�ԭ������)
- e2e:embeddings/imagen/vertex ȫ��·����(���ƷѶ���)

**���˱���ȱ���޸�**(�ĵ��� 10 ��Ŀ���ز���)
- #2 tool choice �� OpenAI �ַ��� `"none"`/`"required"`;#3 ����ԭ�� `id`��FIFO ��ԡ��ϳ� ID ����ײ;#4 thinking ��ת�� OpenAI/Claude ��վ + 2.5 ��֧˳�� + 3-pro level ǯλ;#7 usage ������(reasoning ���ظ�����);#8 Ƕ�� snake_case MIME/top_p;#9 Ŀ¼��ת��������ѯ���� chat ����(�� Vertex);#10 finish reason ӳ��Ϊ�Ϸ�ö��(unknown��OTHER);#6 �����������빤�߶�������ò���(`FullInputText`)
- **δ��**(������ #1 ��ʽ���ߵ��á�#5 responseMimeType/Schema ����):��Ҫ IR �¼�ģ����չ,������һ�ִ���

**��֤**:`go build`/`go vet` �ɾ�;relay/dto/middleware/internal-router/controller(Gemini ���)ȫ��;e2e �� model/controller �Ĳ���ʧ�ܾ� stash ���߱ȶԾ�Ϊ main �������⡣README/README_CN ��ͬ��(���������� 42)��


---

# main 工作区 Gemini 第二轮修复复核分析（2026-12-01，原样补充）

**目前是“部分修复”，还不能认定 Gemini 相关 bug 已全部解决。** 对照文档的“第二轮实现报告”，此前 10 项问题中，**3 项基本修复、5 项部分修复、2 项未修复**；新增的 Vertex、embeddings、Imagen 路径也存在遗漏。

本次基于 `main` 当前工作区分析，包含未提交及未跟踪文件。

**此前 10 项问题的复核结果**

| 文档编号 | 当前结论 | 实际情况与修复方向 |
|---|---|---|
| #1 流式工具调用丢失 | **未修复** | [ChatStreamEvent](/D:/Workspace/StarHub/relay/dto/chat.go:91) 仍没有工具调用增量字段。应补齐工具开始、参数增量和结束事件；完成前限制到能保真的路径。复杂度中高。 |
| #2 工具选择与 Schema | **部分修复** | `NONE`、`ANY` 的字符串格式已修正，但 Schema 转换和函数白名单仍不完整，详见下文。 |
| #3 工具调用 ID 配对 | **部分修复** | 已保留原生 ID，修复原先忽略 ID 的问题；但合成 ID 仍可能与后续显式 ID 碰撞。 |
| #4 thinking 转换 | **部分修复** | 已补 OpenAI/Claude 出站字段，并调整 Gemini 模型判断；但关闭状态、预算和目标模型兼容性仍有问题。 |
| #5 原生约束静默丢失 | **未修复** | JSON 输出约束仍丢失；本轮放开的缓存引用、多候选参数也会在跨协议转换中丢失。 |
| #6 缺失 usage 时漏算工具内容 | **部分修复** | 输入端已纳入工具定义、历史调用参数；响应端仍只估算文本，纯工具输出会漏算。 |
| #7 reasoning 重复统计 | **部分修复** | 普通情况已修，但全部输出都是 reasoning 时仍重复统计。 |
| #8 snake_case MIME、top_p | **基本修复** | 对此前报告的嵌套字段已补解析和测试。 |
| #9 Gemini 模型目录遗漏转换渠道 | **基本修复** | 已覆盖当前注册的聊天渠道，并保留分组及资源策略过滤。 |
| #10 finish reason 非法枚举 | **基本修复** | 已映射为合法值，未知原因回退 `OTHER`。 |

**仍然存在的具体问题**

1. **工具 Schema 和函数白名单仍会失真。**

   [工具声明解析](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:293) 仍直接传递 Gemini 的 `OBJECT`、`STRING`，没有转换成目标 JSON Schema 的小写类型；`parametersJsonSchema` 完全没有读取。

   探针还确认：声明 `foo/bar/baz` 三个函数，只允许 `foo/bar` 时，转换结果仍保留全部工具并使用 `"required"`，因此没有保留原来的限制。

   建议递归转换 Schema，支持两种参数定义字段，并正确保留允许调用的函数集合。**复杂度中等。**

2. **工具 ID 防碰撞仍不完整。**

   [ID 生成逻辑](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:138) 只避开已经出现的 ID，没有预先保留后续显式 ID。

   已复现：第一个无 ID 的 `foo` 被分配 `call_foo_1`，后面的 `bar` 显式使用同一个 ID，最终产生两个相同 ID。

   建议先收集全部显式 ID，再生成缺失 ID，并校验重复 ID、调用与结果的对应关系。**复杂度中低。**

3. **thinking 仍有语义变化和请求失败风险。**

   已复现：

   - `thinkingBudget: 0` 被映射为 `minimal`，转 Claude 后反而生成 `thinking.enabled`、预算 1024。
   - 指定较强 thinking、`maxOutputTokens: 512` 时，[Claude 构造器](/D:/Workspace/StarHub/relay/dto/claude.go:266) 会直接省略 thinking，没有明确说明无法满足请求。
   - 构造器没有按 Claude 模型判断能力，统一输出旧式 `thinking.enabled`。当前官方文档说明 Claude 4.7 及以后模型拒绝这种配置；手动 thinking 与强制工具调用组合也存在限制。[模型限制](https://platform.claude.com/docs/en/build-with-claude/extended-thinking)、[工具调用限制](https://platform.claude.com/docs/en/build-with-claude/thinking-tool-workflows)

   建议在 IR 中区分“未指定、关闭、开启”，保留原始预算，并按目标模型校验组合参数。无法等价转换时明确报错或限制路由。**复杂度中高。**

4. **usage 和降级计费仍有遗漏。**

   [GeminiUsageMetadata](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:406) 使用 `candidates > reasoning` 才扣除 reasoning。探针输入“输出 7、其中 reasoning 7”，结果得到：

   ```text
   candidatesTokenCount = 7
   thoughtsTokenCount   = 7
   totalTokenCount      = 7
   ```

   再解析时输出变成 **14**。应先限制 reasoning 范围，再计算可见输出，覆盖相等边界。**复杂度低。** 这里确认的是响应统计错误，不能直接认定当前账户已重复扣费。

   此外，[跨协议结算](/D:/Workspace/StarHub/controller/relay.go:1516) 仍只传入 `chatResp.Text`。缺少上游 usage 的纯工具响应，其函数名、参数仍不会计入输出估算。应根据完整响应估算。**复杂度中等。**

5. **缓存、多候选的放开没有完成路由和计费配套。**

   [Gemini 入站转换](/D:/Workspace/StarHub/controller/relay_gemini.go:36) 只有解析失败时才限制原生渠道。以下字段虽然被入口接受，跨协议转换时却消失：

   - `responseMimeType`、`responseSchema`
   - `cachedContent`
   - `candidateCount`

   探针已确认这些字段全部没有出现在转换后的请求中。缓存内容可能因此根本没有参与推理。

   多候选还有独立计费问题：[预扣逻辑](/D:/Workspace/StarHub/relay/gemini.go:21) 没有乘候选数量，[降级估算](/D:/Workspace/StarHub/controller/relay_gemini.go:157) 只计算第一个候选。探针中：

   - 1 个和 2 个候选都只预留 **101**。
   - 两个候选文本合计估算应为 **11 tokens**，实际只估算 **1**。

   因此文档中“删除多候选限制即可、计费无牵动”的判断不成立。建议先限制这些请求到原生路径，再补齐候选数量校验、预扣和所有候选的降级统计。**复杂度中等。**

**新增扩展中的问题**

6. **Vertex 的多行服务账号 JSON 会被拆成多个密钥。**

   [Channel.Keys](/D:/Workspace/StarHub/model/channel.go:297) 仍按换行拆分密钥。直接粘贴格式化的服务账号 JSON 时，探针得到 5 个“密钥”，选择出的任意一行都不是完整 JSON，认证会失败。现有测试使用紧凑单行 JSON，覆盖不到这个场景。

   建议为结构化凭据增加专门的解析路径，将完整服务账号作为一个凭据处理。**复杂度中低。**

7. **模型别名没有适配新增路径。**

   [资源模型改写](/D:/Workspace/StarHub/controller/resource_model.go:23) 只对类型 25 改写模型 URL：

   - Vertex 类型 42：URL 仍使用公开别名，却把真实模型写进请求体，可能请求不存在的模型。
   - Gemini embeddings：URL 已改成真实模型，但 `requests[].model` 仍是公开别名。

   两种情况均已通过隔离探针确认。建议让适配器使用真实上游模型构建 URL 和请求体，授权、价格及日志继续使用公开模型。**复杂度中等。**

8. **embeddings 的响应兼容性不完整。**

   [嵌入转换器](/D:/Workspace/StarHub/relay/dto/gemini_mode.go:40) 存在以下问题：

   - 接受 `encoding_format: "base64"`，实际仍返回数值数组。
   - 响应缺少 `model`。
   - 接受空向量，没有检查结果数量是否与输入数量一致。

   建议把请求格式、模型和预期数量传入响应转换上下文，补齐编码及结果校验；暂不支持的格式明确拒绝。**复杂度中等。**

9. **Imagen 的尺寸、格式和空结果处理有遗漏。**

   [Imagen 转换](/D:/Workspace/StarHub/relay/dto/gemini_mode.go:109) 已复现：

   - `1536x1024` 被接受，却静默转成 `1:1` 方图。
   - `response_format: "url"` 未按建议拒绝，仍返回 `b64_json`。
   - 没有图片数据的预测条目也被当作成功响应；按张计价时，现有结算会回退请求数量，可能出现空结果仍按默认 4 张计费。

   建议严格校验尺寸与格式，并在转换阶段识别无有效图片的响应，明确失败状态及结算策略。**复杂度中等。**

   另外，Google 当前官方文档已标注 **Imagen 在 Gemini API 中关闭**，建议改用原生 `generateContent` 图像生成。现有 mock 测试不能证明默认官方上游仍可用；兼容代理需要单独验证。[Google 官方说明](https://aistudio.google.com/docs/imagen)

**建议修复顺序**：先处理 reasoning 边界、Vertex JSON 和格式校验等小项，再修模型别名、多候选计费、工具 Schema/ID；最后处理流式工具事件及完整 thinking 保真。

验证方面，`go build ./...`、`go vet ./...` 和 Gemini/Vertex 定向测试通过。全量测试未通过，已出现 model、e2e、Claude、service、setting 等失败；controller 运行超过 5 分钟后由我停止。本次没有做干净 HEAD 的基线对照，因此不能确认文档所称“残余失败全部是既有问题”。未实连 Google 上游。

本轮仅分析，未修改源码、文档或提交记录。


---

# �������޸�����(2026-12-01 ������,���� 46a0f7d �ύ�����,ԭ����¼)

�ύ���:`46a0f7d`�����»����ĵ������½�(���ڶ���ʵ�ֱ��桹��δ���� = ���˱��� #1��#5)���մ�����޸�����(������,δ�Ĵ���):

## ���� #1(P1)��Э����ʽ���ߵ��ö�ʧ

**��״��·(������һ��)**:
- �¼�ģ��:`ChatStreamEvent`(relay/dto/chat.go:91)�� TextDelta/FinishReason/Usage,**�޹��ߵ��������ֶ�** ���� ���Ǹ���
- ���ν�������������:OpenAI `ParseOpenAIStreamPayload`(relay/dto/openai.go:342)ֻ�� `delta.content`,tool_calls ����������;Claude `streamReader`(relay/channel/claude/claude.go:186-193)ֻ�� text_delta,`content_block_start(tool_use)`/`input_json_delta` �� continue ����;Gemini `ParseGeminiStreamPayload` �ڲ��ܽ�� functionCall ��ӳ�䵽�¼�ʱ����
- ��վ��:���� emitter(relay/chat_writer.go)ֻ���ı�;ת��ѭ�� convertedChatAttempt(controller/relay.go:1564-1591)Ҳֻ���� TextDelta
- ����ʽת����ԭ��͸����**����** ���� ������ڡ���Э�� �� ��ʽ��

**�޸����� A(����,IR �¼���չ)**:
1. �¼�ģ�ͼ��ֶ�:
```go
// ToolCallDelta carries one streamed tool invocation: OpenAI slices the
// arguments into fragments (Index + fragment), Gemini/Claude deliver one
// complete call per part.
type ToolCallDelta struct {
    Index    int    // OpenAI tool_calls[].index; others assign sequentially
    ID, Name string // set on the first fragment only
    Fragment string // partial JSON (OpenAI) or full arguments (Gemini/Claude)
}
// ChatStreamEvent ���� ToolCalls []ToolCallDelta
```
2. �ĸ� adaptor ������������һ��:OpenAI �� `delta.tool_calls[]`;Gemini �� functionCall part ӳ��Ϊ���� Fragment;Claude/Bedrock ���� `content_block_start` �� block index��(id,name),`input_json_delta.partial_json` ׷�� Fragment
3. ���� emitter:OpenAI ԭ���ط�����;Gemini ��������һ������(Index �л�/finish ���� flush)���� functionCall part;Claude �ϳ� `content_block_start(tool_use)`+`input_json_delta`+`content_block_stop` ����(emitter ��ά�� block index)
4. ���յ�:��֡ǰ���� flush δ��ɵĵ���(OpenAI finish_reason=tool_calls ������֮��Gemini ֱ�� STOP ��ʱ���);Claude ���� message_start �Ѵ� usage(ע����ظ�����֡)
- �������и�,������,�����ı���·��

**���� B(���ڱ���բ��,��������)**:���˱����Լ����顸���ǰ���Ƶ��ܱ����·������ʵ�ֵ㼫С:chatAttempt �� `!passthrough && len(ir.Tools) > 0 && flow.req.stream` ʱ���� `attemptUnsupported`(���� UpstreamError)�� runChannels �Զ���ԭ������;Gemini ��վͬ��(`geminiConvertedAttempt` ǰ���ж�)����ԭ������ʱ�� unsupported_mode 503 ����,�ͻ��˿ɸ�֪���Ǿ�Ĭ��ʧ��**B �� A ����ͻ:B �����,A ������ɾբ�š�**

## ���� #5(P1)ԭ��Լ��(responseMimeType/responseSchema)��Ĭ��ʧ

**��״**:`ParseGeminiChatRequest` �����������ֶ�;IR �޽ṹ�������ʾ;OpenAI ��վҲ������ chat �� `response_format`(�� TTS/image ģʽ��)��JSON �������ת����������ı���

**�޸����**:
1. IR ��չ:`ChatRequest.ResponseFormat json.RawMessage`(��һ��������̬:`{"type":"json_object"}` / `{"type":"json_schema","json_schema":{...}}`)
2. ��վ:OpenAI �� `response_format` ԭ��;Gemini �� `responseMimeType=="application/json"`(+`responseSchema`)ӳ��,**ͬʱ**������ #2 �ᵽ�� Schema ��Сд��ת(OBJECT/STRING ? object/string)
3. ��վ:OpenAI �ط�;Gemini ӳ��� responseMimeType/responseSchema;Claude �޶�Ӧ �� `BuildClaudeChatRequest` ���ش���
4. **fail-closed ����(���˽���Ŀ�ת���Լ��,�ؼ�)**:�����ڱ�����(�� `channel.ErrUnsupportedConversion`),�롸ת�������ϡ�����;chatAttempt �� ConvertChatRequest ���ô��� �� ���� `attemptUnsupported`(��ǰ�� attemptUpstreamError,�� 502 �����ǻ�����,controller/relay.go:1461-1463)�� �Զ� failover ���ܱ���Լ����ԭ������,ȫ������ȷ����
5. ͬ����˳���̵����౻��Ĭ�������ֶ�:safetySettings(IR ���ɱ��� �� ͸��·������Ӱ�졢ת��·�� fail-closed)��topK/seed(��ӳ������� generationConfig/top_k ���� �ͳɱ�����)

## �������Ӻ�����(�����Ʒ����,����� C ��һ��)

- **googleSearch/codeExecution**:���ȶ� grounding �Ƽ�(�� `groundingMetadata.webSearchQueries`,�����Ƽ���)+ capability ��ǩ "grounding";��Э�� fail-closed(����˹��߽� Gemini ԭ��������ִ��)���� ��ֱ�Ӹ��� #5 ���ڱ��������
- **responseModalities ��ģ̬���**:tokens + ImageBill ��Ͻ��㡢Ԥ�� prompt+1 �š�IR �������ͼ �� ��ԭ������

## ����˳��

1. **���� B բ��**(С,����������Ĭ������)�� 2. **#5 IR ResponseFormat + fail-closed �ڱ�����**(��,���Ʊ����������)�� 3. **#1 ���� A �¼���չ**(�и�)�� 4. grounding �Ƽ� + googleSearch(���Ʒ����)��


---

# ������ʵ�ֱ���(2026-12-01,main ������,δ�ύ,ԭ����¼)

## 1. Plan B բ�� �� �ѱ����� A ȡ��
������ˡ���ʽ + ���� + ��Э�� �� attemptUnsupported���ı���բ��,���� A ��ɺ󰴷�������ɾ��,������ʽ���ߵ����������档

## 2. ���� #5:�ṹ�������Լ(fail-closed)
- **IR**:`ChatRequest.ResponseFormat / Seed / TopK`(relay/dto/chat.go)
- **��վ**:OpenAI ���� `response_format`/`seed`;Gemini ���� `responseMimeType`/`responseSchema`(�� ��һ�� json_object/json_schema)��`topK`/`seed`;`safetySettings` �ǿ� �� ����ʧ�� �� ��ԭ������(RelayGemini ���е� irErr ���˼� fail-closed)
- **Schema ���Ի�ת**:���ļ� `relay/dto/gemini_schema.go`(OBJECT/STRING ? object/string,�ݹ� properties/items�����޸����װ�©�ݹ� properties �� bug)
- **��վ**:OpenAI �ط� `response_format`/`seed`;Gemini ӳ��� `responseMimeType`/`responseSchema`/`topK`/`seed`;**Claude �� Bedrock �޷����� �� �����ڱ�����**
- **ʧ�ܹرջ���**:���� `dto.ErrUnsupportedConversion`;chatAttempt/geminiConvertedAttempt ʶ���� �� `attemptUnsupported`(�Զ�������)���� 502 ���� Լ��������Ĭ��ʧ

## 3. ���� #1:��Э����ʽ���ߵ���(���� A)
- **IR**:`ToolCallDelta{Index, ID, Name, Fragment}` + `ChatStreamEvent.ToolCalls`
- **�ĸ����ν�����**:OpenAI(�� `ParseOpenAIStreamEvent`,����Ƭ��);Gemini(`ParseGeminiStreamPayload` ���� functionCall);Claude(`content_block_start(tool_use)`+`input_json_delta`,block�����ӳ��);Bedrock(`contentBlockStart/Delta.toolUse`)
- **���� emitter**:OpenAI �ط� `delta.tool_calls` Ƭ��;Gemini ����һ�������ٷ� functionCall part(��֡�� STOP+usage);Claude �ϳ� `tool_use` ������(�ı����ȹرա�input_json_delta��Finish �ؿ�)
- **ת��ѭ��**:convertedChatAttempt ���ѹ����¼� + JSON-as-SSE ·��������ʽ ToolCalls;�����һ��(Gemini �� STOP + �ѷ����ߵ��� �� �ͻ���Э��� tool_calls/tool_use)

## 4. ��������֤
����:emitter ��������(�� Claude ��˳�����)���ķ����������⡢˫���Э����ʽ���ߵ��� e2e(���Ʒѹ���)��schema/ResponseFormat/fail-closed ���⡣`go build`/`go vet` �ɾ�;relay/dto/middleware/internal-router/controller ���ȫ��;controller ����ʧ����Ϊ main ���л���(claude stream EOF��ָ��/�׺�/������)��README/README_CN ��ͬ����

**��δ��**(�������ַ����� 4 ��,������Ʒ����):grounding �Ƽ� + googleSearch/codeExecution ���С�responseModalities ��ģ̬����Ʒѡ�


---

## main 工作区 Gemini 第三轮修复复核分析（2026-12-01，原样记录）

结论：**目前是部分修复，仍不能认定 Gemini 相关 bug 已全部解决。** 文档最新“第三轮实现报告”中，“流式工具调用完全保真”“约束永不静默丢失”的结论，与当前代码和隔离验证结果不一致。

本次检查基于 `main` 分支、HEAD `b061c7c` 及当前未提交更改，重点对照 `tmp/gemini-support-analysis.md` 最新补充部分。**没有修改文件或提交代码。**

**已经实现的部分**

| 项目 | 当前情况 |
|---|---|
| 流式工具调用基础链路 | 已增加工具调用增量 IR，接入多个上游解析器及输出器，简单场景已有支持 |
| 结构化输出基础转换 | 已支持 `response_format`、Gemini MIME 与基础 Schema 转换 |
| 不支持转换时切换渠道 | 已增加 `ErrUnsupportedConversion` 处理，部分场景可以避免静默降级 |
| 参数透传 | 已补充 Seed、TopK 等 IR 字段，但各目标协议的处理仍不完整 |

这些改动方向正确，但下面的关键问题仍然存在。

**1. Claude 上游的工具参数增量仍然丢失**

位置：[claude.go](/D:/Workspace/StarHub/relay/channel/claude/claude.go:204)。

当前仅在事件包含 `ToolID` 或 `ToolName` 时生成工具调用增量。然而 Claude 的后续 `input_json_delta` 事件只有块索引和参数片段，没有 ID、名称。这与其[官方流式事件格式](https://platform.claude.com/docs/en/build-with-claude/streaming)一致。

隔离验证结果：上游先发送 `lookup` 工具开始事件，再发送 `{"q":"cat"}` 参数，当前读取器只输出工具名称和空参数，参数片段没有继续传出。

修复方式：使用已记录的块索引查找工具调用，允许没有 ID、名称的参数事件继续输出，并处理块结束状态。**复杂度：低至中。**

**2. Gemini 输出器无法正确处理交错的并行工具调用**

位置：[chat_writer.go](/D:/Workspace/StarHub/relay/chat_writer.go:194)、[gemini_inbound.go](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:474)。

当前只保存一个正在拼接的工具调用。一旦工具索引变化，就立即输出之前的调用；如果参数 JSON 尚未完整，构造函数会将其替换成 `{}`。

隔离验证输入：

```text
工具 0：foo，参数片段 {"a":
工具 1：bar，参数片段 {"b":
工具 0：参数片段 1}
工具 1：参数片段 2}
```

预期是两个完整调用，实际输出了 **四个调用，参数全部变成 `{}`，其中两个名称为空**。这不仅会导致请求失败，还可能让客户端执行参数错误的工具调用。

修复方式：按工具索引分别缓存名称、ID、参数和完成状态，确认完整后再输出；不完整或非法参数应报错，不能替换为 `{}`。**复杂度：中至高。**

因此，在此问题解决前，文档中移除临时转换限制、宣称“完全保真”的依据不充分。

**3. Gemini 上游的工具索引和 ID 仍不稳定**

位置：[gemini.go](/D:/Workspace/StarHub/relay/dto/gemini.go:183)、[gemini.go](/D:/Workspace/StarHub/relay/dto/gemini.go:235)。

当前解析没有保留原生 `functionCall.id`，流式索引又在每个 SSE 帧内从零开始。

隔离验证中，两个不同帧分别包含 `foo`、`bar` 调用，最终都变成：

```text
Index: 0
ID: ""
```

转成 OpenAI 流式响应时，客户端无法可靠区分调用，也可能无法关联后续工具结果。Gemini 官方定义中，函数调用可以携带 ID，函数响应需要与相应 ID 对应，参见[官方接口说明](https://aistudio.google.com/api-reference/generate-content)。

修复方式：保留原生 ID，在流读取器中维护整个请求周期的稳定索引；缺少 ID 时生成稳定且唯一的 ID。**复杂度：中。**

**4. Claude 输出器会重复使用内容块索引**

位置：[chat_writer.go](/D:/Workspace/StarHub/relay/chat_writer.go:294)。

工具块使用递增索引，文本块却始终使用 `0`。隔离验证“文本 → 工具 → 文本”时，块开始索引依次为：

```text
0: text
1: tool_use
0: text
```

后面的文本重新使用已经结束的索引，可能造成客户端拼装错误或覆盖内容。Claude 的块索引对应最终内容数组的位置，参见[官方流式协议](https://platform.claude.com/docs/en/build-with-claude/streaming)。

修复方式：文本和工具共用递增索引分配器，统一管理块的开始、增量、结束。**复杂度：中。**

**5. 结构化输出及参数约束仍有静默丢失和误拒绝**

位置：[gemini_inbound.go](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:34)、[gemini.go](/D:/Workspace/StarHub/relay/dto/gemini.go:159)。

已经验证的遗漏包括：

- `responseJsonSchema` 没有被解析。请求同时指定 JSON MIME 时，转换后只剩 `json_object`，具体 Schema 被丢弃。该字段属于 Gemini 当前[官方接口](https://aistudio.google.com/api-reference/generate-content)。
- `safetySettings` 有保护，但 `safety_settings` 未覆盖；当前入口可以接受，转换时却丢失。
- TopK 进入 IR 后，转换到 OpenAI 时没有明确处理；Seed、TopK 转到 Claude/Bedrock 时也可能被忽略。
- `BuildGeminiChatRequest` 没有继续返回结构化输出转换错误，存在退回无约束请求的路径。
- 显式传入 `response_format: null`，会被 Claude/Bedrock 的“长度大于零”判断误认为存在结构化输出要求，导致不必要的拒绝或渠道切换。

修复方式：统一字段别名和默认值，明确每个目标的能力；无法保留的约束必须返回可识别错误，禁止默默省略。**复杂度：中。**

另外，文档中“Claude 协议无法表达结构化输出”的说法需要修正。Claude 当前提供 `output_config.format`；本项目尚未实现映射，属于实现缺口，应按模型能力处理，参见[官方结构化输出文档](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)。

**6. Schema 转换只覆盖简单结构，还会改变数值**

位置：[gemini_schema.go](/D:/Workspace/StarHub/relay/dto/gemini_schema.go:24)。

当前递归主要覆盖 `properties`、`items`，没有完整处理联合类型、`anyOf` 等节点及 nullable 语义。此外，反序列化为 `any` 会把数字变成 `float64`。

隔离验证确认：

```text
anyOf 内的 STRING、INTEGER 转换后仍保持大写
9007199254740993 转换后变成 9007199254740992
```

这意味着 Schema 可能无法被目标服务接受，也可能实际改变约束。

修复方式：使用 `UseNumber` 保留数字；按 Schema 关键字递归转换，补充联合类型和 nullable 映射；无法准确转换时明确拒绝。不能对所有对象盲目递归，以免修改枚举值、示例等普通数据。**复杂度：中。**

**此前的其他遗留问题也不能一并标为完成**

以下相关路径未见对应修复：

| 遗留项 | 当前风险 |
|---|---|
| 工具参数 Schema、`parametersJsonSchema`、多个允许函数名 | 仍可能丢失定义或调用限制 |
| reasoning token 恰好等于 completion token | 原有严格大于判断仍在，计数转换仍不正确 |
| 工具响应缺少上游 usage | 兜底计费主要统计文本，工具参数仍可能漏计 |
| `cachedContent`、`candidateCount` 等原生字段 | 跨协议转换仍可能丢失语义 |
| Vertex、Embedding、Imagen 的此前问题 | 本轮改动未覆盖其主要问题路径，不能视为同步修复 |

Grounding、服务端工具、多模态输出在最新文档中已经明确延期，应继续保留为未支持项。

**建议修复顺序**

1. 先处理小任务：Claude 参数增量丢失、reasoning 等值判断、`response_format: null` 归一化。
2. 补齐 Gemini 调用 ID、稳定索引，以及 Claude 内容块索引。
3. 重做 Gemini 并行工具调用缓存和完成判断，覆盖交错、截断、非法参数场景。
4. 统一约束转换规则，补齐 `responseJsonSchema`、字段别名和 Schema 语义。
5. 再逐项处理计费、Vertex、Embedding、Imagen 遗留问题。

其中流式工具调用的状态管理是本轮最复杂的部分，不适合继续靠单个条件判断修补。

本次 `go build ./...`、`go vet ./...` 和相关定向测试均通过，但上述隔离探针仍能复现问题，说明现有测试覆盖不足。**没有执行完整 `go test ./...`，也没有连接真实 Gemini/Claude 服务验证；目前结论来自代码检查和本地模拟协议验证。**

---

# 当前代码新增复核分析（2026-12-04，原样记录）

结论：**尚未全部修复。** 对照当前 HEAD `7bcb9c9`，文档最新“第三轮修复复核分析”列出的六类问题仍然存在，核心复现结果与文档一致。“流式工具调用完全保真”“约束永不静默丢失”仍不能成立。

本次只做代码检查和本地隔离验证，没有修改仓库源码或文档。

**新增章节六项问题的当前状态**

| 问题 | 当前验证结果 | 建议修法 |
|---|---|---|
| **P1：Claude 工具参数增量丢失** | **未修复，已复现。** 读取器只在事件带 ID 或名称时输出工具增量；后续参数事件只有块索引和 JSON 片段，因此被丢弃。见 [claude.go:210](/D:/Workspace/StarHub/relay/channel/claude/claude.go:210)。 | 根据已登记的块索引识别参数增量，不再要求每帧带 ID、名称；处理块结束状态。 |
| **P1：Gemini 并行工具拼接错误** | **未修复，已复现。** 两个交错调用实际输出四个调用，参数全为 `{}`，后两个名称为空。输出器仍只有一个缓存，切换索引就提前输出。见 [chat_writer.go:203](/D:/Workspace/StarHub/relay/chat_writer.go:203)。 | 按工具索引分别缓存，结束时按顺序输出完整调用；校验参数必须是合法 JSON 对象，禁止将残缺参数替换成 `{}`。 |
| **P1：Gemini 工具 ID、索引不稳定** | **未修复，已复现。** 不同帧中的 `foo`、`bar` 都得到 `Index:0, ID:""`。响应解析不保留原生 ID，索引每帧重新计数。见 [gemini.go:183](/D:/Workspace/StarHub/relay/dto/gemini.go:183)。 | 流读取器维护请求级索引，保留原生 ID，无 ID 时生成唯一值；请求和响应序列化也应保留调用及结果 ID。 |
| **P1：Claude 内容块索引重复** | **未修复，已复现。** “文本→工具→文本”的块索引仍是 `0→1→0`。见 [chat_writer.go:299](/D:/Workspace/StarHub/relay/chat_writer.go:299)。 | 文本、工具共用递增索引分配器；保存当前文本块索引，统一管理块生命周期。 |
| **P1：输出及参数约束丢失、误拒绝** | **部分支持，漏洞未修复。** `responseJsonSchema` 被降成 `json_object`；`safety_settings` 被丢弃；`response_format:null` 被 Claude 误拒绝。TopK、Seed 的目标适配仍不完整。见 [gemini_inbound.go:24](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:24)、[gemini.go:159](/D:/Workspace/StarHub/relay/dto/gemini.go:159)。 | 统一别名和 `null`；补齐 Schema 字段；逐个目标声明参数支持能力，无法保留时返回 `ErrUnsupportedConversion`；转换错误必须向上传递。 |
| **P1：Schema 语义和数字精度损坏** | **未修复，已复现。** `anyOf` 内类型仍是大写；`9007199254740993` 变成 `9007199254740992`；nullable 未转换。见 [gemini_schema.go:24](/D:/Workspace/StarHub/relay/dto/gemini_schema.go:24)。 | 使用 `UseNumber`；按 Schema 关键字递归，处理联合类型和 nullable；不能等价转换时明确拒绝，避免误改 enum、example 等普通数据。 |

其中 Claude 参数增量、Gemini 调用 ID 的判断也符合当前官方协议：[Claude 流式格式](https://platform.claude.com/docs/en/build-with-claude/streaming)、[Gemini 接口定义](https://aistudio.google.com/api-reference/generate-content)。

**另外确认的遗留问题**

1. **工具选择策略双向仍有漏洞。**  
   OpenAI→Gemini 时，`"none"`、`"required"`、指定函数三种 `tool_choice` 均未生成 `toolConfig`，已实际复现。Gemini→OpenAI 时，多个允许函数名被简化成 `"required"`，集合限制消失；`parametersJsonSchema` 未读取，工具参数的 `OBJECT` 等类型也直接透传。见 [请求构造](/D:/Workspace/StarHub/relay/dto/gemini.go:42)、[声明解析](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:314)。  
   应统一工具策略表示；允许集合可通过过滤工具列表保留，不能准确表达的模式应拒绝转换。

2. **工具流截断可能被误标为成功。**  
   这是代码路径检查发现的问题：Gemini 读取器在 EOF 时正常返回；控制器只要看见过工具调用，就可能把空结束原因补成 `tool_calls`，随后绕过“缺失结束标记”的检查。见 [relay.go:1642](/D:/Workspace/StarHub/controller/relay.go:1642)。  
   应单独记录“确实收到上游终止标记”，不能用补出来的结束原因代替完成证据；解析错误也应上传，不能直接跳过。

3. **计数与兜底计费只修了一部分。**  
   - reasoning 恰好等于 completion 时仍未扣除，已复现：输出同时报告 candidates=5、thoughts=5、total=5。应将可见输出算作 `max(completion-reasoning, 0)`。见 [gemini_inbound.go:427](/D:/Workspace/StarHub/relay/dto/gemini_inbound.go:427)。这是响应计数错误，不能据此认定账户重复扣费。
   - 输入估算已通过 `FullInputText()` 纳入工具定义、历史调用，**这部分确实修了**；但输出兜底仍主要累计文本，工具名称及参数没有进入 completion 估算。见 [estimate.go:29](/D:/Workspace/StarHub/relay/estimate.go:29)、[转换循环](/D:/Workspace/StarHub/controller/relay.go:1621)。

4. **原生字段及扩展的旧问题也仍在。**  
   `cachedContent`、`candidateCount:2` 都能通过入口检查，但跨协议后消失，已复现。应先限制到原生渠道，再补候选数映射、预扣及全部候选的兜底统计。  
   此外，代码仍按换行拆 Vertex 凭据、模型别名改写只特殊处理类型 25；Embedding 的编码/结果校验、Imagen 的尺寸及空图片校验也未见对应修复。不能因为已有适配器，就将这些遗留项标成完成。

文档中“Claude 协议无法表达结构化输出”也应修正：当前官方支持 `output_config.format`，本项目尚未映射。应描述为实现缺口，并按目标能力适配。[官方文档](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)

**建议修复顺序**

1. 先修 Claude 参数增量、reasoning 等值边界、`null` 归一化。
2. 统一流式工具状态管理，解决交错调用、ID、块索引及截断完成判定。
3. 补齐工具策略、Schema 和参数保真检查；未支持的转换恢复明确限制。
4. 再处理工具输出估算、多候选及 Vertex/Embedding/Imagen 遗留项。

验证结果：`go build ./...`、`go test ./relay/...`、controller 的 Gemini/跨协议定向测试通过；**测试通过并未覆盖上述缺陷**。`go vet ./...` 被 `tmp/qa-recheck-20261203-210938/overlay` 下已有测试副本的未定义符号错误阻断。本次未执行完整测试，也未连接真实上游。

---

# 本轮逐项修复记录（2026-12-04）

上节保留原始分析，不回写历史结论。本节记录对应修复；每项经过定向验证后提交到本地，未推送远端。

| 任务 | 处理结果 | 本地提交 |
|---|---|---|
| 原样保存分析 | 独立新增完整章节；原有内容保留 | `4945869` |
| Claude 工具参数增量 | 使用内容块索引关联后续参数片段，块结束时清理映射 | `e7be5db` |
| reasoning 等值计数 | 可见输出扣除经过范围校验的 reasoning，包含等值及越界边界 | `8a14dff` |
| response_format 空值 | null、空白 null、显式 text 不再误判为结构化约束 | `745330b` |
| Gemini 并行工具输出 | 按索引独立缓存，在终帧前统一校验并输出完整调用；非法参数明确报错 | `2ea35d4` |
| Gemini ID 与稳定索引 | 保留请求、响应、工具结果的 ID；流索引跨帧递增，无 ID 时生成唯一值 | `dde49c9` |
| 截断流与解析失败 | 缺少终止帧返回 unexpected EOF，错误帧不再跳过；不再通过合成结束原因冒充完成 | `ebca8a0` |
| Schema 语义与精度 | UseNumber 保留精度，转换 anyOf、联合类型和 nullable，仅遍历 Schema 节点；不能等价转换时拒绝 | `c84e3f5` |
| 请求契约检查 | 解析 responseJsonSchema 和 snake_case 安全配置；传播转换错误；TopK、Seed 按目标能力映射或拒绝 | `b4f4799` |
| 工具声明与选择策略 | 解析 parametersJsonSchema，转换参数 Schema；保留允许函数集合及 OpenAI→Gemini toolConfig | `a1459bf` |
| Claude 结构化输出 | 使用 output_config.format 双向映射 JSON 输出契约 | `b806ad4` |
| 工具输出兜底计费 | 非流式、JSON-as-SSE、跨协议流和原生 OpenAI/Claude 路径纳入工具名称及参数；断连前已收到的输出同样累计 | `2d74f02` |
| Vertex 多行凭据 | 完整 JSON 作为单个凭据；支持 JSON 数组凭据池及逐行完整 JSON；普通 API Key 池保持原行为 | `287b236` |
| Google 模型别名 | Vertex/Gemini URL 和嵌入批次内模型统一使用真实上游模型；授权、计价及响应模型仍使用公开模型 | `af7903d` |
| Embedding 编码与校验 | 响应转换获得原请求上下文，支持 float/base64，补 model；验证条数、维度和空向量 | `d100c94` |
| Imagen 请求及图片校验 | 拒绝无法映射的尺寸和 url 格式；检查样本数和图片编码，过滤空预测，全部为空时明确失败 | `c38d9e9` |
| Claude 工具块生命周期 | 工具及后续文本按出现顺序缓存，先完整校验再输出顺序块，避免重叠及索引重用 | `6e40f92` |
| 通用工具策略 | 统一 OpenAI/Claude 工具策略表示，补 Bedrock 映射；不能保留的策略明确拒绝 | `bb90133` |
| 多候选完成及计费 | 校验 candidateCount，预扣乘候选数，兜底统计全部候选；逐候选追踪完成及失败，后续帧不能覆盖失败证据 | `b4f4799`、`64e79f3`、`608ccb7`, `9dc8ab2` |
| 临时文件隔离 | tmp/go.mod 隔离历史临时 Go 测试副本，保留全部原文件，避免根模块验证误扫描 | `84ae7ce` |
| 工具参数数值保真 | Claude、Bedrock 请求保留原始 JSON 参数，避免 float64 改变大整数 | `587430b` |
| Imagen 别名默认数量 | 把已预留数量显式写入转换请求，避免别名隐藏模型家族后默认数量不一致；拒绝未知质量选项 | `b55d217` |
| 结算集成回归 | 覆盖缺少上游 usage 的纯工具输出，验证非流式及流式实际落账均计入工具参数 | `7874d6d` |

## 当前明确的转换边界

- cachedContent 仍可通过 Gemini 原生渠道调用；跨协议转换明确限制，避免丢失缓存上下文。
- candidateCount 不为 1 的请求限制到原生渠道；原生路径已补齐数量校验、预扣、全部候选兜底统计和完成证据。
- OpenAI 无法表达 TopK；Claude 无法表达 Seed；当前 Bedrock 映射无法表达这些采样控制和结构化输出时，返回可识别的 unsupported conversion，由路由选择可保留契约的渠道。
- 复杂 Schema 无法等价转换到旧 Gemini Schema 方言时明确拒绝，不静默删除约束。
- Gemini、Claude 的跨协议工具输出在发出可执行调用前缓存并校验完整参数，因此工具调用可能在上游结束时才到达客户端；普通文本在首个工具事件前仍可实时输出。
- Grounding、googleSearch/codeExecution 和非 TEXT 多模态输出仍属于此前明确延期的能力扩展，本轮没有将其误标为已支持。
- 本轮未连接真实 Google/Claude 上游，协议兼容性结论来自源码检查、本地协议探针及回归测试。

## 最终验证结果

- `go build ./...`：通过。
- `go vet ./...`：通过。
- `go test ./... -count=1 -p 1 -timeout=10m`：全量通过，退出码 0。controller 283.193 秒、e2e 83.513 秒、middleware 57.538 秒、model 184.124 秒，其余包同样通过。
- 最终代码的 Gemini、Claude、Bedrock、跨协议转换、工具、输出格式、Embedding、Imagen、模型别名及计费定向回归：通过。
- 原分析隔离探针重跑：交错调用输出两个完整函数调用；原生 ID 保留且跨帧索引递增；Claude 内容块为 0/1/2；responseJsonSchema 保留；snake_case 安全配置、缓存引用和多候选转换明确限制；null 不再误拒绝；大整数与 anyOf 正确转换；reasoning 等值时可见输出为 0；三种工具选择策略均生成 toolConfig。
- 补充结算回归：无上游 usage 的纯工具非流式及流式输出均实际计入完成 token；多候选请求预扣随输出预算增加。
- `gofmt -l` 检查本轮全部修改 Go 文件：无输出；`git diff --check`：通过。
- 首次短时全量检查的两分钟超时未作为业务缺陷归因；提高超时并串行运行后全量通过。历史 tmp 测试副本的误扫描通过独立模块隔离修复，没有删除原文件。

完整全量日志：`tmp/gemini-repair-full-tests-20261204.log`；最终定向回归日志：`tmp/gemini-repair-regression-tests-20261204.log`。

本轮分析列出的缺陷均已按上述策略处理并本地提交；不支持的转换明确返回错误或限制到原生渠道。此前明确延期的能力扩展继续保持未支持。本轮没有推送远端，也没有纳入用户原有的无关测试报告修改。

---

# 最近 27 次 Gemini 相关提交复核（2026-12-04）

复核范围为 `7bcb9c9..6f6d106`，从 `4945869` 到 `6f6d106` 共 27 次提交，涉及 52 个文件。工具参数分片、候选数预扣等修复已有实现和回归覆盖。复核仍发现三类直接影响用户的问题：上游出错后请求被记为成功，客户端拿到错误的工具参数，以及实际交付的候选数与结算用量不一致。前一节的全量测试通过记录应结合以下未覆盖的场景解读。

## 通过控制器入口复现的 7 个场景

以下结果来自真实请求处理、协议转换和测试数据库结算链路。上游响应由内存模拟提供。日志状态 `1` 表示成功，`2` 表示失败。涉及用量的数字取自对应请求的结算日志。

| 场景 | 上游响应或触发条件 | 客户端结果 | 日志与结算 |
|---|---|---|---|
| 1. Gemini 错误正文转 OpenAI | 上游 HTTP 200，正文只有 `error`，没有候选 | HTTP 200，空答案，`finish_reason:"stop"` | 状态 1，计入 1 个输入 token |
| 2. Gemini 流缺少有效终帧 | 仅有 `FINISH_REASON_UNSPECIFIED`，随后 EOF | OpenAI 客户端收到该枚举和 `[DONE]` | 状态 1，计入 1 个输入 token |
| 3. Gemini 终帧后又报告错误 | 先收到含文本的 `STOP`，再收到含 `error` 的 SSE 帧 | 客户端收到正常结束标记，看不到上游错误 | 状态 1，计入 1 个输入和 1 个输出 token |
| 4. 原生 Gemini 返回重复候选 | 请求 `candidateCount=2`，上游返回两个 `index:0`，均为 `STOP` | 两个重复索引原样返回，缺少候选 1 | 状态 1，计入两个候选的输出 |
| 5. 原生 Gemini 流含损坏帧 | 先收到无法解析的 JSON，再收到正常 `STOP` | 损坏帧直接发给客户端 | 状态 1，后续终帧掩盖了解析失败 |
| 6. OpenAI 工具参数无法转成 Gemini JSON | 非流式工具调用的参数只有一个左花括号 | HTTP 200，正文 **0 字节**，没有错误说明 | 状态 2，仍结算 1 个输入和 2 个输出 token |
| 7. 原生 OpenAI 多候选缺少 usage | `n=2`，两个候选分别返回 `abcd` 和 `abcdefghijkl` | 两个候选均完整交付 | 只记 1 个输出 token。按项目现有规则，两段合计应为 4 个 |

## 完成判定与计费

- **P1 · Gemini 转 OpenAI 的错误响应会被记为成功（场景 1–3）。** 非流式解析遇到空候选会返回空响应，写出时又补成 `stop`。流式读取器把任何非空结束原因视为完成，也没有保留 `STOP` 后的错误证据。本轮修复了没有终帧就断流的常见情况，但这些输入仍会影响客户账单及渠道成功率。[JSON 响应解析](../relay/dto/gemini.go#L246) · [流式终止判断](../relay/channel/gemini/gemini.go#L127)
- **P2 · 原生 Gemini 的完成判定仍有遗漏（场景 4–5）。** 新增的非流式检查只比对候选总数，未核对索引是否唯一、是否覆盖请求的全部候选。原生 SSE 遇到无法解析的数据帧会跳过统计，后续正常终帧仍能把整单记为成功。[非流式候选校验](../controller/relay_gemini.go#L231) · [原生流解析](../controller/relay_gemini.go#L302)
- **P1 · 非流式转换失败时，客户端状态与后台结果不一致（场景 6）。** 本轮新增的工具参数校验能发现错误，但写入器早已发送 HTTP 200，控制器无法再返回有效错误正文。应先成功构造完整响应，再写状态码，并对照客户端交付结果检查失败结算。[响应写入顺序](../relay/chat_writer.go#L16) · [Gemini 工具参数校验](../relay/dto/gemini_inbound.go#L448)
- **P1 · OpenAI 多候选的兜底结算仍会少计（场景 7）。** 本轮把工具名称和参数纳入了估算，但非流式解析仅取 `choices[0]`，流式解析也仅读取每帧的首个 choice。同一响应或同一帧中，后续候选的文本及工具参数都会漏算。已通过控制器验证非流式落账，流式结论来自代码检查。[非流式解析](../relay/dto/openai.go#L329) · [流式解析](../relay/dto/openai.go#L403)

## 工具、结构化输出与模型别名

| 优先级 | 问题 | 证据及影响 |
|---|---|---|
| P1 | Claude 非流式响应改写工具参数 | 本轮修复覆盖了发往 Claude、Bedrock 的请求。返回 Claude 客户端时，工具参数仍解码为 `any`，大整数会经过 `float64`。本地复现中，`9007199254740993` 变成 `9007199254740992`，非法 JSON `{` 变成 `{}` 并作为有效工具调用返回。以订单号或记录 ID 为参数的工具可能操作错误对象。[Claude 响应转换](../relay/dto/claude.go#L607) |
| P1 | Gemini 3 多轮工具调用丢失签名 | 本地往返转换保留了函数 ID，但丢失同一 part 上的 `thoughtSignature`。OpenAI 或 Claude 客户端第一次可以收到工具调用，下一轮提交结果时，要求签名的 Gemini 上游可能返回 400。签名丢失已在本地复现，400 是依据官方协议判断的上游结果。[Gemini 工具结构](../relay/dto/gemini.go#L13) · [Google 对签名回传的说明](https://docs.cloud.google.com/sap/docs/abap-sdk/on-premises-or-any-cloud/latest/vertex-ai-sdk/use-function-calling) |
| P2 | Claude 结构化输出未校验目标 Schema 能力 | `json_object` 被映射为只有 `{"type":"object"}` 的 Schema，无法等价表达允许任意键的对象。现有单测也把带 `maximum` 的 Schema 当作成功样例。Anthropic 对对象键及数值约束有明确限制，真实上游可能拒绝请求，或只能生成比客户端要求更窄的结果。[Claude 格式转换](../relay/dto/claude.go#L314) · [现有回归](../relay/dto/claude_structured_test.go#L9) · [Anthropic 结构化输出规范](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) |
| P2 | Imagen 使用别名时丢弃扩展参数，非图片数据也可能计费 | 使用非 `imagen` 前缀的公开别名并省略 `n` 时，本轮新增的补数量逻辑会重新序列化请求。扩展字段随之消失。本地复现中，`negative_prompt` 被删后转换成功，直接转换原请求则会明确拒绝。响应侧仅检查 Base64 可解码且结果非空；已有用例把解码为文本 `ABC` 的 `QUJD` 作为一张有效图片，因而存在按张计费风险。[别名请求重建](../controller/relay_image.go#L184) · [图片验证用例](../relay/dto/imagen_validation_test.go#L23) |
| P2 | Gemini 聊天别名导致推理预算失效 | 渠道 URL 已改用真实上游模型，正文中的 thinking 配置仍按公开模型名选择。本地传入相同的 `reasoning_effort:"high"`，`gemini-2.5-flash` 生成 `thinkingBudget:24576`，改用公开别名 `public-chat` 后整个 `thinkingConfig` 消失。同一上游模型可能因调用名称不同而采用不同预算。[thinking 参数构造](../relay/dto/gemini.go#L196) |
| P2 | 长工具参数流反复复制缓冲内容 | Gemini 和 Claude 都用字符串 `+=` 累积参数，Claude 还保留原始分片。上游把长参数拆成大量小帧时，反复复制已有字符串会增加 CPU 和内存开销。本项来自源码检查，尚无压测数据。[Gemini 缓冲](../relay/chat_writer.go#L223) · [Claude 缓冲](../relay/chat_writer.go#L337) |

## 处理顺序与验证范围

建议先修正错误帧、终止条件和非流式 HTTP 状态提交时机，以客户端结果、日志状态和结算三者共同验收。随后补齐 Claude 响应参数保真、OpenAI 多候选兜底结算和 Gemini 工具签名续轮。Imagen 别名与图片内容校验、结构化输出和 thinking 别名应按具体上游能力分别验证。长工具流的性能影响应通过分片大小和参数总长度可控的压测量化。

本次采用 7 个控制器入口场景和独立协议转换探针。选定的 Gemini 流读取、候选完成判定和 Vertex 凭据单测通过。常规 `controller` 集成测试受本机回环连接限制，未能完整复验。此次未连接真实 Google 或 Anthropic 上游。

---

# 本轮修复方案与验收标准（2026-12-04）

## 一、把响应、状态和扣费放在同一条请求上核对

Gemini 的原生 JSON、原生 SSE 和跨协议转换应复用候选完成判定。按请求的候选索引确认有效终态，区别安全拦截、缺少终帧、损坏的数据和上游错误。流中出现错误后即使此前收到 STOP，也不能写成功结束标记。允许注释心跳和单独的用量尾帧。非流式先完成校验和编码，再提交 HTTP 状态。流式在首个可交付帧才提交状态，已开始的流通过对应协议报告错误。对已执行但无法交付的响应避免跨渠道重发；完全未交付的转换失败记录失败并退还预扣，已交付的部分响应按已有用量政策处理。

## 二、按候选核算用量，按原值传递工具调用

原生 OpenAI 优先使用上游 usage。没有 usage 时，每个 choice 按索引独立累加文本及工具名和参数，各自取整，再汇总输出 token，输入只估一次。Claude 的工具参数用原始 JSON 对象校验并传递，避免整数经过浮点数或损坏参数变成空对象。对 Gemini 工具调用，保留同一 part 的签名及并行顺序，通过 OpenAI 的 Google 扩展字段往返。不能可靠回传签名的转换路径在请求阶段限制。流式工具参数采用线性追加，在完整对象校验通过后才交付可执行的调用。

## 三、在适配器边界验证参数、模型和图片

Claude 只转换能保留原始约束的结构化输出模式，对自由键对象及无法表达的 Schema 让路由尝试其他兼容渠道。生成 Gemini 请求时根据本次选择的实际模型决定 thinking 参数，授权、日志和计价继续关联公开模型。Imagen 默认张数时保留扩展字段供适配器校验，返回的数据按可解码图像核算，仅对成功交付的有效图片计数。

## 四、回归验收

覆盖上一章的七个入口问题，并补充大整数工具参数、签名续轮、Schema 约束、模型别名、无效或混合图片和长参数碎片。分别检查响应状态、协议终止标记、日志及计费，区分已有用量和估算用量。最终执行代码格式检查、构建、静态检查和 Go 测试，按本轮实际运行结果记录验证边界。


## 五、实际改动和定向验收

| 项目 | 当前行为 | 核对方式 |
|---|---|---|
| Gemini 完成判定 | 原生和转换共用候选状态。请求两个候选时必须完整覆盖索引 0、1。原生 SSE 暂存最后的完成帧，读到 EOF 才交付，先前的文本仍可流式返回。 | 覆盖上游 HTTP 200 错误、未指定结束原因、STOP 后错误、重复索引、首个数据帧损坏，以及完成后的 usage 尾帧。 |
| 转换失败与结算 | 完整 JSON 和 JSON 转 SSE 均先校验工具参数。首个可交付内容产生前失败，返回 502、失败日志和零扣费。已交付文本后才遇到错误，按协议通知中断，按可确认用量结算一次。缺少上游用量时，兜底估算仅计入已写给客户端的部分，已暂存且最终丢弃的工具参数或末帧文本不计费。 | 15 个聊天入口用例通过中间件、控制器和测试数据库核对上游调用次数、响应、请求日志、纳美元精度余额以及消费流水。 |
| OpenAI 多候选 | 无 usage 时分别为每个候选累计字符和工具片段并取整。明确报告的用量优先，空 usage 对象保留估算路径。 | `abcd` 与 `abcdefghijkl` 的 JSON 和流式响应均记 4 个输出 token。流末另报 11 个时按 11 个结算。 |
| 工具参数与签名 | Claude 响应保留原始 JSON 对象与大整数。Gemini 与 OpenAI 工具调用保留同一调用上的签名，同时按调用 ID 整理并行工具结果的顺序。 | 覆盖 `9007199254740993`、损坏参数、两个并行调用中只有第一个带签名，以及工具结果逆序返回的续轮。 |
| Schema 与模型别名 | Claude 转换校验封闭对象以及嵌套属性、数组、基础类型、标量枚举等已实现的子集。Gemini 和 Vertex 依据渠道的实际模型生成 thinking 配置。 | 开放对象和不支持的数值约束在发送前拒绝。公开别名指向 `gemini-2.5-flash` 时，`high` 对应 `thinkingBudget:24576`，原始请求保留公开名。 |
| Imagen | 默认张数分支通过 `MarshalBody` 保留扩展字段。对每一项检查 Base64、PNG/JPEG 格式、声明的 MIME、像素数和完整解码。 | 4 个图片入口场景覆盖指定张数、默认张数、两项中仅一张有效和全部无效。混合返回只扣一张，全部无效返回 502 并退还预扣。 |

**兼容边界。** OpenAI 客户端续轮需要原样回传 `tool_calls[].extra_content.google.thought_signature`。Claude 客户端使用工具且目标 Gemini 模型要求签名时，路由跳过该转换渠道。未实现服务器代存签名。Claude 转换对尚未实现等价校验的 `$ref`、`allOf` 等结构也按不支持处理，原生 Claude 请求继续走原生协议。Imagen 接受 PNG、JPEG，每张图的解码上限为 16,777,216 像素。

协议依据见 [Google 并行与顺序工具调用签名规则](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/thinking/thought-signatures)、[Google 的 OpenAI 扩展示例](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/migrate/openai/examples) 和 [Anthropic 结构化输出限制](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)。

**长工具流基准。** 每片 32 个字符，在同一台 Windows amd64 机器上分别运行两轮。生成一个完整工具响应时，Gemini 的 128 片耗时 47–49 微秒，1024 片耗时 317–347 微秒。Claude 分别为 305–307 微秒和 2.09–2.29 毫秒。基准包含目标协议帧的序列化，Claude 会逐片重放已验证的参数。这些数字衡量本机写出一个响应的成本，未做线上并发压测。


## 六、本次验证结果

- 最终工作树的 `go build ./...`、`go vet ./...`、本次 Go 文件的 `gofmt -l` 及相关文件的 `git diff --check` 均通过。
- `relay/dto`、`relay/channel/gemini`、`relay/channel/openai` 包测试通过。控制器的 15 个聊天入口与 4 个图片入口场景，以及签名续轮、模型别名、流写出和错误通知的定向测试均通过。
- 保留既有断言，把测试上游改接进程内 HTTP 处理器，额外复验了 7 个原有测试函数，包括原生返回字节保真、用量尾帧、工具续轮、纯工具输出计费和中途断流结算，均通过。
- 全库测试未通过。最终全库快速失败运行中，Ark 模型发现返回 `upstream_models_network_error`，E2E 登录访问测试服务器 `127.0.0.1` 被 Windows 拒绝。较早的完整运行中，controller 包也触及 10 分钟超时。本次验收使用模拟上游，未调用真实 Google、Vertex 或 Anthropic 服务。

---

# 最近 27 个 Gemini 相关提交的修复结论（2026-12-04）

原复核中可稳定复现的 7 个问题已通过定向回归。下表按原问题编号列出修复后客户端看到的结果，以及同一请求在日志和账本中的记录。

| 原问题 | 修复后如何判定结果 | 日志与计费 |
|---|---|---|
| 1．上游 HTTP 200 的 JSON 只有 `error` | 转换入口返回 502 和错误正文 | 记失败，退还预扣 |
| 2．流只有 `FINISH_REASON_UNSPECIFIED` 就结束 | 识别为缺少终态。没有可交付内容时返回 502 | 记失败，零扣费 |
| 3．收到 `STOP` 后又收到错误帧 | 已交付文本的 OpenAI 转换流发送一次中断错误，省略 `[DONE]` | 记失败。上游用量可确认时按该用量结算一次，缺少用量时仅估算已交付输出 |
| 4．请求两个候选却重复返回索引 0 | 原生 JSON 校验索引覆盖范围，缺少候选 1 时返回 502 | 记失败，退还预扣 |
| 5．原生 SSE 首个数据帧损坏，随后才收到 `STOP` | 在转发坏帧前终止请求，返回 502 | 记失败，零扣费 |
| 6．OpenAI 工具参数无法转换为 Gemini JSON | 写出 HTTP 状态前校验参数，客户端收到 502 和错误正文 | 即使上游报告用量，完全无法交付的转换也退还预扣 |
| 7．OpenAI 多候选缺少 `usage` | 两个候选分别累计、取整后求和。原例的 4 字符和 12 字符合计 4 个输出 token | 输入只估算一次。流末若明确报告 11 个输出 token，则按 11 个结算 |

**工具续轮与模型兼容。** Claude 响应保留工具参数中大整数的原值。Gemini 与 OpenAI 转换时，签名随对应工具调用回传，并行结果按调用 ID 恢复顺序。Claude 客户端发起工具请求时，路由会跳过要求回传签名的 Gemini 转换渠道。Claude 结构化输出遇到超出已验证子集的 Schema，也会尝试其他兼容渠道。Gemini 和 Vertex 生成推理配置时采用实际渠道模型，客户端授权与计价继续使用公开模型名。

**图片与长参数。** Imagen 别名请求省略张数时仍会校验扩展参数。按张收费以完整解码的有效 PNG 或 JPEG 为准，两项预测中仅一张有效就扣一张，全部无效则返回 502 并退款。流式工具参数改为按分片追加，完整校验后才写出可执行的调用。

**验收范围。** 本轮构建、静态检查、15 个聊天入口场景和 4 个图片入口场景均通过，另有 7 个既有测试函数通过进程内模拟上游复验。全库测试未通过，失败记录包括 Windows 拒绝回环连接，以及较早一次 controller 测试触及 10 分钟超时。真实 Google、Vertex、Anthropic 供应商联调和线上并发能力仍待验证。
