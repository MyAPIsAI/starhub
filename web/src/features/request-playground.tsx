import {
  readGatewayStream,
  type StreamSnapshot,
} from "../lib/playground-stream";
import {
  boundedConversation,
  conversationMessages,
  conversationStorageKey,
  readConversation,
  type ConversationTurn,
} from "../lib/playground-conversation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Terminal,
  SlidersHorizontal,
  ArrowUp,
  Settings2,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Field, Input } from "../components/ui/primitives";
import { TierBadge } from "../components/tier-badge";
import { VendorMark } from "../components/vendor-mark";
import { formatMoney } from "../lib/money";
import { keyQuotaSummary } from "../lib/key-quota-summary";
import type { PreviewRequest } from "../lib/product-preview";
import { useBackendKeys } from "../lib/api/key-adapter";
import { keyChoiceGroups, useTokenChoices } from "../lib/api/token-choices";
import { useSpendableWallet } from "../lib/api/money-wallet";
import {
  sessionQueryIdentity,
  useSessionQueryIdentity,
  useSystemAccess,
  isAdmin,
} from "../lib/system-access";
import { resolveVendor, type LogsResponse } from "../lib/api/usage";
import { apiGet } from "../lib/api/http";
import { findClientModel } from "../lib/client-config";
import { readResponsesGatewayResponse } from "../lib/responses-response";
import {
  usePlaygroundGrant,
  unlockPlaygroundKey,
  sendPlaygroundRequest,
} from "../lib/api/playground";
import { readGeminiGatewayResponse } from "../lib/gemini-response";
import { type DemoRequest, type DemoProtocol } from "../lib/request-contract";
import { PlaygroundRequestCode } from "./playground-request-code";
import { isVideoModelId } from "./channel-media-models";
import "../components/request-playground.css";
import {
  useRegionRuntime,
  readStoredContent,
  writeStoredContent,
} from "../lib/region-runtime";
import { requestReplayStorageKey } from "../lib/request-replay";
import {
  requestFailureReason,
  requestFailureDestination,
} from "../lib/request-failure";

function readDraft(draftKey: string | null, ttl: number) {
  if (!draftKey) return {};
  try {
    return (readStoredContent(sessionStorage.getItem(draftKey), ttl) ??
      {}) as Record<string, any>;
  } catch {
    return {};
  }
}
export default function Playground(
  props: Parameters<typeof PlaygroundView>[0],
) {
  const location = useLocation();
  const replayIntent = new URLSearchParams(location.search).get("replay") ?? "";
  const resolved = useRegionRuntime((s) => s.resolved),
    identity = useSessionQueryIdentity(),
    { i18n } = useTranslation();
  return resolved ? (
    <PlaygroundView
      key={`${JSON.stringify(identity)}:${replayIntent}`}
      {...props}
    />
  ) : (
    <p role="status">
      {i18n.language === "zh"
        ? "正在读取地区存储策略…"
        : i18n.language === "ar"
          ? "جارٍ قراءة سياسة التخزين…"
          : "Reading regional storage policy…"}
    </p>
  );
}
function PlaygroundView({
  onCreate,
  initialModel,
  initialKey,
  initialProtocol,
  embedded = false,
  onRelayComplete,
  balanceNano,
}: {
  onCreate: () => void;
  initialModel?: string;
  initialKey?: string;
  initialProtocol?: DemoProtocol;
  embedded?: boolean;
  onRelayComplete?: () => void;
  balanceNano?: string;
}) {
  const { i18n } = useTranslation();
  const c = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const identity = useSessionQueryIdentity();
  const policy = useRegionRuntime((s) => s.policy);
  const contentAllowed = policy?.browser_content_allowed === true;
  const retention = policy?.browser_retention_seconds ?? 60;
  const scope = JSON.stringify(identity);
  const owner = identity[1];
  const replayRequested = params.has("replay");
  const replayKey = requestReplayStorageKey(owner, params.get("replay"));
  const draftKey = replayRequested
    ? replayKey
    : owner !== null && Number.isSafeInteger(owner) && owner > 0
      ? "veyra-request-draft-v5:" + owner
      : null;
  const [draft] = useState(() =>
    contentAllowed ? readDraft(draftKey, retention) : {},
  );
  const {
    keys,
    loading: keysLoading,
    error: keysError,
    refetch: refreshKeys,
  } = useBackendKeys();
  const choicesQuery = useTokenChoices();
  const walletQuery = useSpendableWallet();
  const availableBalance =
    balanceNano ??
    (walletQuery.isError ? undefined : walletQuery.data?.balance_nano);
  const homeEntry = params.get("entry") === "home";
  const [keyId, setKeyId] = useState(
    initialKey || params.get("key") || (homeEntry ? "" : draft.keyId) || "",
  );
  const [model, setModel] = useState(
    initialModel || params.get("model") || (homeEntry ? "" : draft.model) || "",
  );
  const [protocol, setProtocol] = useState<DemoProtocol>(
    (initialProtocol ||
      params.get("protocol") ||
      draft.protocol ||
      "OpenAI") as DemoProtocol,
  );
  const [prompt, setPrompt] = useState<string>(draft.prompt ?? "");
  const [system, setSystem] = useState<string>(draft.system || "");
  const [temperature, setTemperature] = useState<number>(
    draft.temperature ?? 0.7,
  );
  const [maxTokens, setMaxTokens] = useState<number>(draft.maxTokens || 512);
  const [capability, setCapability] = useState<
    NonNullable<DemoRequest["capability"]>
  >(draft.capability || "text");
  const [chainId, setChainId] = useState<string>(draft.chainId || "");
  const [sessionId, setSessionId] = useState(
    () =>
      draft.sessionId ||
      `playground-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const ordinaryConversationKey = conversationStorageKey(
    owner,
    keyId,
    model,
    protocol,
  );
  const conversationKey = replayRequested
    ? replayKey && ordinaryConversationKey
      ? conversationStorageKey(
          owner,
          keyId,
          model,
          protocol,
          params.get("replay")!,
        )
      : null
    : ordinaryConversationKey;
  const storedConversation = useMemo(() => {
    try {
      if (
        replayRequested &&
        contentAllowed &&
        keyId === draft.keyId &&
        model === draft.model &&
        protocol === draft.protocol &&
        Array.isArray(draft.history)
      )
        return readConversation(JSON.stringify(draft.history));
      return readConversation(
        contentAllowed && conversationKey
          ? JSON.stringify(
              readStoredContent(
                sessionStorage.getItem(conversationKey),
                retention,
              ) ?? [],
            )
          : null,
      );
    } catch {
      return [];
    }
  }, [conversationKey, contentAllowed, retention]);
  const [conversation, setConversation] = useState<{
    key: string | null;
    turns: ConversationTurn[];
  }>({ key: conversationKey, turns: storedConversation });
  const turns =
    conversation.key === conversationKey
      ? conversation.turns
      : storedConversation;
  const [includeHistory, setIncludeHistory] = useState(
    replayRequested &&
      storedConversation.length > 0 &&
      draft.includeHistory !== false,
  );
  const initialConversationKey = useRef(conversationKey);
  const updateConversation = (next: ConversationTurn[]) => {
    const limited = boundedConversation(next);
    setConversation({ key: conversationKey, turns: limited });
    try {
      if (conversationKey && contentAllowed)
        sessionStorage.setItem(conversationKey, writeStoredContent(limited));
    } catch {
      /* Keep this session usable when browser storage is full. */
    }
  };
  useEffect(() => {
    if (conversationKey !== initialConversationKey.current)
      setIncludeHistory(false);
    setRelayResult(null);
  }, [conversationKey]);
  const [stream, setStream] = useState(false);
  const [streamState, setStreamState] = useState<StreamSnapshot | null>(null);
  useEffect(() => setStreamState(null), [conversationKey]);
  const [busy, setBusy] = useState(false);
  const [settlement, setSettlement] = useState<
    "checking" | "unconfirmed" | null
  >(null);
  const [password, setPassword] = useState("");
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [relayResult, setRelayResult] = useState<PreviewRequest | null>(null);
  const last = relayResult;
  const operation = useRef(0);
  const pending = useRef(false);
  const controller = useRef<AbortController>();
  const currentKey =
    keys.find((k) => k.id === keyId) ??
    (!keyId
      ? (keys.find(
          (key) =>
            key.active &&
            choicesQuery.data?.choices.some(
              (choice) =>
                keyChoiceGroups(key).includes(choice.group) &&
                choice.protocols.includes(protocol) &&
                !(choice.video_task ?? isVideoModelId(choice.model)) &&
                (key.modelAccess === "all" ||
                  key.allowedModels?.includes(choice.model)),
            ),
        ) ??
        keys.find((key) => key.active) ??
        keys[0])
      : undefined);
  const options: { id: string; name: string; kind: "specified" | "smart" }[] =
    [];
  let videoSelected = isVideoModelId(model);
  let hasVideoChoice = false;
  let hasRestrictedChoice = false;
  let restrictedModel = false;
  if (currentKey && !choicesQuery.isError) {
    for (const choice of choicesQuery.data?.choices ?? []) {
      if (!keyChoiceGroups(currentKey).includes(choice.group)) continue;
      const video = choice.video_task ?? isVideoModelId(choice.model);
      if (choice.model === model) videoSelected = video;
      if (
        currentKey.modelAccess !== "all" &&
        !currentKey.allowedModels?.includes(choice.model)
      ) {
        if (!video && choice.protocols.includes(protocol)) {
          hasRestrictedChoice = true;
          if (choice.model === model) restrictedModel = true;
        }
        continue;
      }
      if (video) {
        hasVideoChoice = true;
        continue;
      }
      if (
        choice.protocols.includes(protocol) &&
        !options.some((option) => option.id === choice.model)
      )
        options.push({
          id: choice.model,
          name: choice.model,
          kind: "specified",
        });
    }
    if (currentKey.smartAccess && options.length)
      options.push({ id: "myapis-auto", name: "MyAPIs Auto", kind: "smart" });
  }
  const showVideoHint =
    videoSelected || (!model && !options.length && hasVideoChoice);
  const blocked = showVideoHint || restrictedModel;
  const manageGrants = (
    <Link to="/console/keys">
      {i18n.language === "ko"
        ? "모델 권한 관리"
        : c("管理模型授权", "Manage model access", "إدارة أذونات النماذج")}
    </Link>
  );
  const restrictedHint =
    i18n.language === "ko"
      ? "다른 키를 선택하거나 키 관리에서 이 모델을 허용하세요."
      : c(
          "请选择其他密钥，或在密钥管理中勾选此模型并保存。",
          "Choose another key or select this model in key settings and save.",
          "اختر مفتاحًا آخر أو حدّد هذا النموذج في إعدادات المفتاح واحفظ التغييرات.",
        );
  const videoHint =
    i18n.language === "ko"
      ? "채팅 모델을 선택하세요. 동영상을 생성하려면 요금 설정을 확인한 후 /v1/video/generations 로 작업을 제출하세요."
      : c(
          "请选择支持对话的模型。要生成视频，请确认已配置视频任务价格，然后通过 /v1/video/generations 提交任务。",
          "Choose a chat model here. To generate a video, check that pricing is configured and submit a task to /v1/video/generations.",
          "اختر نموذج محادثة هنا. لإنشاء فيديو، اضبط تسعير الفيديو أولاً ثم أرسل مهمة إلى /v1/video/generations.",
        );
  const selectedModel = findClientModel(options, model);
  const grant = usePlaygroundGrant(
    currentKey ? Number(currentKey.id) : undefined,
    currentKey?.managementRevision,
  );
  const unlocked =
    currentKey?.active && !grant.isError && grant.data?.unlocked === true;
  const isCurrentSession = () =>
    scope === JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()));
  useEffect(() => {
    if (!keyId && currentKey && !choicesQuery.isPending)
      setKeyId(currentKey.id);
    if (!model && options.length) setModel(options[0].id);
  }, [keyId, model, currentKey, options, choicesQuery.isPending]);
  useEffect(() => {
    operation.current++;
    setPassword("");
    setUnlockOpen(false);
    setUnlockError("");
    setUnlocking(false);
  }, [keyId]);
  const request: DemoRequest = {
    stream:
      stream &&
      ["OpenAI", "Anthropic", "Responses", "Gemini"].includes(protocol),
    model,
    messages: [
      ...(system ? [{ role: "system" as const, content: system }] : []),
      ...(includeHistory ? conversationMessages(turns) : []),
      { role: "user", content: prompt },
    ],
    temperature,
    max_tokens: maxTokens,
    protocol,
    capability,
    ...(chainId ? { chainId } : {}),
    sessionId,
  };
  const [detailsTab, setDetailsTab] = useState<"result" | "code">("result");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [submittedPrompt, setSubmittedPrompt] = useState("");
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  useEffect(() => {
    if (!promptInput.current) return;
    promptInput.current.style.height = "auto";
    promptInput.current.style.height = `${Math.min(promptInput.current.scrollHeight, 160)}px`;
  }, [prompt]);
  useEffect(() => {
    if (messages.current && followLatest.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [turns, streamState, last, busy]);
  useEffect(() => {
    if (!draftKey || !isCurrentSession() || !contentAllowed) return;
    try {
      sessionStorage.setItem(
        draftKey,
        writeStoredContent({
          keyId,
          model,
          protocol,
          prompt,
          system,
          temperature,
          maxTokens,
          capability,
          chainId,
          sessionId,
          ...(replayRequested ? { history: turns, includeHistory } : {}),
        }),
      );
    } catch {}
  }, [
    keyId,
    model,
    protocol,
    prompt,
    system,
    temperature,
    maxTokens,
    capability,
    chainId,
    sessionId,
    draftKey,
    contentAllowed,
    replayRequested,
    turns,
    includeHistory,
  ]);
  useEffect(() => {
    if (!owner) return;
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const key = sessionStorage.key(i);
        if (!key) continue;
        let ownLegacyDraft = false;
        if (key.startsWith("veyra-request-draft-v3:")) {
          try {
            const scope = JSON.parse(
              key.slice("veyra-request-draft-v3:".length),
            );
            ownLegacyDraft = Array.isArray(scope) && scope[1] === owner;
          } catch {}
        }
        const ownDraft =
          ownLegacyDraft ||
          key === `veyra-request-draft-v4:${owner}` ||
          key === `veyra-request-draft-v5:${owner}`;
        const ownReplay = key.startsWith(`veyra-request-replay-v1:${owner}:`);
        const ownConversation = key.startsWith(
          `myapis-conversation-v1:[${owner},`,
        );
        if (
          (ownDraft || ownReplay || ownConversation) &&
          (!contentAllowed ||
            readStoredContent(sessionStorage.getItem(key), retention) === null)
        )
          sessionStorage.removeItem(key);
      }
    } catch {}
  }, [owner, contentAllowed, retention]);
  useEffect(
    () => () => {
      operation.current++;
      controller.current?.abort();
    },
    [],
  );
  const unlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !currentKey?.active ||
      !password ||
      unlocking ||
      pending.current ||
      !isCurrentSession()
    )
      return;
    const attempt = ++operation.current;
    const input = password;
    setPassword("");
    setUnlocking(true);
    setUnlockError("");
    try {
      await unlockPlaygroundKey(Number(currentKey.id), input, identity);
      const confirmed = (await grant.refetch()).data?.unlocked === true;
      if (attempt !== operation.current || !isCurrentSession()) return;
      if (!confirmed)
        setUnlockError(
          c(
            "验证失败，请检查当前账号密码、登录状态及密钥状态后重试。",
            "Verification failed. Check your account password, session and key status, then retry.",
            "فشل التحقق. تحقق من كلمة مرور الحساب والجلسة وحالة المفتاح ثم أعد المحاولة.",
          ),
        );
    } catch {
      if (attempt === operation.current && isCurrentSession())
        setUnlockError(
          c(
            "暂时无法解锁密钥，请重试。",
            "The key could not be unlocked. Please retry.",
            "تعذر فتح المفتاح. أعد المحاولة.",
          ),
        );
    } finally {
      if (attempt === operation.current && isCurrentSession())
        setUnlocking(false);
    }
  };
  const send = async () => {
    if (
      blocked ||
      !currentKey?.active ||
      !prompt.trim() ||
      !selectedModel ||
      !unlocked ||
      pending.current ||
      !isCurrentSession()
    )
      return;
    pending.current = true;
    setBusy(true);
    setSettlement(null);
    setRelayResult(null);
    setStreamState(null);
    let partial: StreamSnapshot | null = null;
    const snapshot = structuredClone(request);
    setSubmittedPrompt(snapshot.messages[snapshot.messages.length - 1].content);
    followLatest.current = true;
    const credential = currentKey.id;
    const attempt = ++operation.current;
    const started = performance.now();
    let trace = "";
    let actualModel: string | undefined;
    controller.current = new AbortController();
    const active = () => attempt === operation.current && isCurrentSession();
    try {
      const res = await sendPlaygroundRequest(
        Number(credential),
        snapshot,
        identity,
        controller.current.signal,
      );
      trace =
        res.headers.get("X-Request-Id") ??
        res.headers.get("X-StarHub-Request-Id") ??
        "";
      actualModel = res.headers.get("X-Actual-Model") ?? undefined;
      if (res.ok && snapshot.stream) {
        const streamed = await readGatewayStream(
          res,
          snapshot.protocol,
          (state) => {
            partial = state;
            if (active()) setStreamState(state);
          },
        );
        if (!active()) return;
        if (streamed.complete && streamed.content) {
          updateConversation([
            ...turns,
            {
              user: snapshot.messages[snapshot.messages.length - 1].content,
              assistant: streamed.content,
            },
          ]);
          setPrompt("");
        }
        setRelayResult({
          source: "api",
          trace_id: trace,
          time: new Date().toISOString(),
          model: snapshot.model,
          requested_model: snapshot.model,
          actual_model: actualModel,
          upstream_model: streamed.actualModel,
          request_id: trace || undefined,
          protocol: snapshot.protocol,
          vendor: resolveVendor(snapshot.model),
          status:
            streamed.complete || streamed.truncated ? "success" : "failed",
          response_truncated: streamed.truncated === true,
          cost_nano: "0",
          key_id: credential,
          duration_ms: Math.round(performance.now() - started),
          input_tokens: streamed.inputTokens ?? 0,
          output_tokens: streamed.outputTokens ?? 0,
          response_text: streamed.content,
          error_code:
            streamed.complete || streamed.truncated ? "" : "stream_incomplete",
          error_message:
            streamed.complete || streamed.truncated
              ? ""
              : c(
                  "响应未完整结束，请查看日志。",
                  "Response was incomplete. Check request logs.",
                  "الرد غير مكتمل. راجع السجلات.",
                ),
        } as PreviewRequest);
        return;
      }
      const data = await res.json();
      if (!active()) return;
      if (!res.ok) {
        const errMsg =
          data?.error?.message ??
          (data?.message === "playground_unlock_required"
            ? c(
                "密钥需要重新解锁，请验证当前账号密码。",
                "Unlock this key again with your current account password.",
                "افتح المفتاح مجددًا بكلمة مرور حسابك الحالية.",
              )
            : data?.message) ??
          `HTTP ${res.status}`;
        setRelayResult({
          source: "api",
          trace_id: trace,
          request_id: trace || undefined,
          actual_model: actualModel,
          time: new Date().toISOString(),
          model: snapshot.model,
          vendor: resolveVendor(snapshot.model),
          status: "failed",
          cost_nano: "0",
          duration_ms: Math.round(performance.now() - started),
          key_id: credential,
          input_tokens: 0,
          output_tokens: 0,
          error_code: data?.error?.code ?? `http_${res.status}`,
          error_message: errMsg,
          requested_model: snapshot.model,
          response_text: "",
        } as PreviewRequest);
        return;
      }
      const gemini =
        snapshot.protocol === "Gemini"
          ? readGeminiGatewayResponse(data)
          : undefined;
      const responses =
        snapshot.protocol === "Responses"
          ? readResponsesGatewayResponse(data)
          : undefined;
      const content = responses
        ? responses.content
        : gemini
          ? gemini.content
          : snapshot.protocol === "Anthropic"
            ? (data?.content ?? [])
                .filter((block: { type: string }) => block.type === "text")
                .map((block: { text: string }) => block.text)
                .join("")
            : (data?.choices?.[0]?.message?.content ?? "");
      const inputTokens =
        gemini?.inputTokens ??
        data?.usage?.prompt_tokens ??
        data?.usage?.input_tokens ??
        0;
      const outputTokens =
        gemini?.outputTokens ??
        data?.usage?.completion_tokens ??
        data?.usage?.output_tokens ??
        0;
      const complete =
        snapshot.protocol === "OpenAI"
          ? data?.choices?.[0]?.finish_reason === "stop"
          : snapshot.protocol === "Anthropic"
            ? ["end_turn", "stop_sequence"].includes(data?.stop_reason)
            : snapshot.protocol === "Gemini"
              ? data?.candidates?.[0]?.finishReason === "STOP" &&
                !data?.error &&
                (!data?.promptFeedback?.blockReason ||
                  data.promptFeedback.blockReason ===
                    "BLOCK_REASON_UNSPECIFIED")
              : responses?.status === "success";
      const truncated =
        snapshot.protocol === "OpenAI"
          ? data?.choices?.[0]?.finish_reason === "length"
          : snapshot.protocol === "Anthropic"
            ? data?.stop_reason === "max_tokens"
            : snapshot.protocol === "Gemini"
              ? data?.candidates?.[0]?.finishReason === "MAX_TOKENS" &&
                gemini?.status === "success"
              : data?.status === "incomplete" &&
                !data?.error &&
                data?.incomplete_details?.reason === "max_output_tokens";
      if (complete && typeof content === "string" && content) {
        updateConversation([
          ...turns,
          {
            user: snapshot.messages[snapshot.messages.length - 1].content,
            assistant: content,
          },
        ]);
        setPrompt("");
      }
      setRelayResult({
        source: "api",
        trace_id: trace,
        time: new Date().toISOString(),
        model: snapshot.model,
        vendor: resolveVendor(snapshot.model),
        status: truncated
          ? "success"
          : (responses?.status ?? gemini?.status ?? "success"),
        response_truncated: truncated,
        cost_nano: "0",
        duration_ms: Math.round(performance.now() - started),
        key_id: credential,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        error_code: truncated
          ? ""
          : (responses?.errorCode ?? gemini?.errorCode ?? ""),
        error_message:
          responses?.errorMessage ||
          (gemini?.errorCode ? `Gemini: ${gemini.errorCode}` : ""),
        requested_model: snapshot.model,
        actual_model: actualModel,
        upstream_model: gemini ? gemini.actualModel : data?.model,
        request_id: trace || undefined,
        protocol: snapshot.protocol,
        response_text: content,
      } as PreviewRequest);
    } catch {
      if (!active()) return;
      const stopped = controller.current?.signal.aborted;
      const lastPartial = partial as StreamSnapshot | null;
      // A real request may have executed; never retry it as a simulation.
      setRelayResult({
        source: "api",
        trace_id: trace,
        time: new Date().toISOString(),
        model: snapshot.model,
        requested_model: snapshot.model,
        status: "failed",
        cost_nano: "0",
        key_id: credential,
        vendor: resolveVendor(snapshot.model),
        duration_ms: Math.round(performance.now() - started),
        input_tokens: 0,
        output_tokens: 0,
        response_text: lastPartial?.content,
        actual_model: actualModel,
        upstream_model: lastPartial?.actualModel,
        request_id: trace || undefined,
        error_code: stopped ? "user_cancelled" : "network_error",
        error_message: stopped
          ? c(
              "已停止接收；上游可能已执行，请查看日志确认用量和结算。",
              "Receiving stopped; the upstream may have executed. Check logs for usage and settlement.",
              "توقف الاستقبال؛ ربما نُفذ الطلب. راجع السجلات للاستخدام والتسوية.",
            )
          : c(
              "调用结果未知，请先查看调用日志再决定是否重试。",
              "Request outcome unknown. Check request logs before retrying.",
              "نتيجة الطلب غير معروفة. راجع السجلات قبل إعادة المحاولة.",
            ),
      } as PreviewRequest);
    } finally {
      if (active()) {
        setSettlement("checking");
        void grant.refetch();
        let confirmed = false;
        try {
          // A response can finish before the server commits settlement and its log.
          for (const delay of [0, 250, 500, 1000, 2000]) {
            if (delay)
              await new Promise((resolve) => setTimeout(resolve, delay));
            if (!active()) break;
            if (trace) {
              const search = new URLSearchParams({
                scope: "mine",
                query: trace,
                token_id: credential,
              });
              const logs = await apiGet<LogsResponse>(
                `/api/log?${search}`,
                AbortSignal.timeout(3000),
                { handleUnauthorizedLocally: true },
              ).catch(() => undefined);
              if (!active()) break;
              const record = logs?.items?.find(
                (row) =>
                  row.request_id === trace &&
                  String(row.token_id) === credential &&
                  row.user_id === owner,
              );
              if (record?.actual_model) {
                setRelayResult((current) =>
                  current?.request_id === trace
                    ? { ...current, actual_model: record.actual_model }
                    : current,
                );
              }
              confirmed = Boolean(
                record &&
                (record.billing_recovery_status === "recovered" ||
                  (!record.billing_recovery_status &&
                    record.error_code !== "settlement_failed")),
              );
            }
            const [keysResult, walletResult] = await Promise.all([
              refreshKeys(),
              walletQuery.refetch(),
            ]);
            if (confirmed && !keysResult.isError && !walletResult.isError)
              break;
            confirmed = false;
          }
        } catch {
          confirmed = false;
        } finally {
          if (active()) {
            setSettlement(confirmed ? null : "unconfirmed");
            setBusy(false);
            onRelayComplete?.();
          }
        }
      }
      pending.current = false;
    }
  };
  const error = last?.status === "failed";
  const truncated = last?.response_truncated === true;
  const truncationHint =
    i18n.language === "ko"
      ? "최대 출력 토큰에 도달해 응답이 잘렸습니다. 추론 토큰도 한도에 포함됩니다. 출력 한도를 늘리거나 프롬프트를 줄인 후 직접 다시 보내세요. 이 응답은 완전한 대화로 저장되지 않으며, 요금은 호출 로그를 확인하세요."
      : c(
          "已达到最大输出词元，回答被截断；推理词元也占用该上限。可提高输出上限或缩短提示后手动重试。此回答未作为完整会话保存，费用请查看调用日志。",
          "The output token limit was reached, so the answer was truncated. Reasoning tokens also count toward this limit. Increase the limit or shorten the prompt before retrying manually. This answer was not saved as a complete turn; check request logs for charges.",
          "بلغ الرد حد رموز الإخراج فاقتُطع. تُحتسب رموز التفكير ضمن الحد أيضًا. ارفع الحد أو اختصر الطلب قبل إعادة المحاولة يدويًا. لم يُحفظ الرد كدور مكتمل؛ راجع السجلات للرسوم.",
        );
  const upstreamFailure =
    requestFailureDestination(last?.error_code) === "upstream";
  const failureReason =
    requestFailureReason(last?.error_code, i18n.language) ??
    last?.error_message;
  const canManageChannels = isAdmin(identity[3]);
  const quota = currentKey ? keyQuotaSummary(currentKey) : null;
  const clearConversation = () => {
    updateConversation([]);
    setRelayResult(null);
    setStreamState(null);
    setSubmittedPrompt("");
    setIncludeHistory(false);
    setSessionId(
      `playground-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    );
  };
  const latestSaved = Boolean(
    last &&
    !error &&
    !truncated &&
    turns.length &&
    turns[turns.length - 1].user === submittedPrompt &&
    turns[turns.length - 1].assistant === last.response_text,
  );
  const presets = [
    c(
      "用一句话介绍你自己",
      "Introduce yourself in one sentence",
      "عرّف بنفسك في جملة واحدة",
    ),
    c(
      "写一个 Python 函数，检查字符串是否为回文",
      "Write a Python function to check whether a string is a palindrome",
      "اكتب دالة Python للتحقق من النص المتناظر",
    ),
    c(
      "把“我们下周二上线新功能”翻译成英文和阿拉伯文",
      "Translate ‘We launch the new feature next Tuesday’ into Chinese and Arabic",
      "ترجم «سنطلق الميزة الجديدة الثلاثاء القادم» إلى الصينية والإنجليزية",
    ),
    c(
      "解释一下什么是指数退避重试",
      "Explain exponential backoff retries",
      "اشرح إعادة المحاولة بتراجع أُسّي",
    ),
  ];
  return (
    <section
      className={`verify-workspace playground-studio${embedded ? " is-embedded" : ""}`}
      aria-label={c("调试台", "Playground", "بيئة التجربة")}
    >
      <aside className="playground-settings">
        <header className="playground-settings-heading">
          <h1>{c("调试台", "Playground", "بيئة التجربة")}</h1>
          <span className="verify-demo-label">
            {c("文本对话", "Text chat", "محادثة نصية")}
          </span>
          <button
            type="button"
            className="playground-settings-toggle"
            aria-expanded={settingsOpen}
            aria-controls="playground-settings-body"
            onClick={() => setSettingsOpen(!settingsOpen)}
          >
            <Settings2 size={15} />
            {c("配置", "Settings", "الإعدادات")}
          </button>
        </header>
        <div
          id="playground-settings-body"
          className="playground-settings-body"
          data-open={settingsOpen}
        >
          <fieldset disabled={busy} className="playground-fields">
            {keysLoading || keysError ? (
              <div className="verify-empty" role="status">
                <p>
                  {keysError
                    ? c(
                        "无法读取密钥，请刷新页面重试。",
                        "Keys could not be loaded. Refresh to retry.",
                        "تعذر تحميل المفاتيح. حدّث الصفحة وأعد المحاولة.",
                      )
                    : c(
                        "正在读取密钥…",
                        "Loading keys…",
                        "جارٍ تحميل المفاتيح…",
                      )}
                </p>
              </div>
            ) : !keys.length ? (
              <div className="verify-empty" hidden={busy}>
                <h3>
                  {c(
                    "先创建一把密钥",
                    "Create a key first",
                    "أنشئ مفتاحًا أولاً",
                  )}
                </h3>
                <p>
                  {c(
                    "可在接入中心选择工具，再用这里验证。",
                    "Choose your tool in the connection center, then validate here.",
                    "اختر أداتك في مركز الاتصال ثم تحقق هنا.",
                  )}
                </p>
                <Button variant="primary" onClick={onCreate}>
                  {c("创建密钥", "Create key", "إنشاء مفتاح")}
                </Button>
              </div>
            ) : (
              <>
                <div className="playground-key-field">
                  <Field
                    id="verify-key"
                    label={c("API Key（访问密钥）", "API key", "مفتاح API")}
                  >
                    <select
                      id="verify-key"
                      className="select-trigger"
                      value={keyId}
                      disabled={busy}
                      onChange={(e) => {
                        setKeyId(e.target.value);
                      }}
                    >
                      {!currentKey && (
                        <option value={keyId}>
                          {c("请选择有效密钥", "Select a key", "اختر مفتاحًا")}
                        </option>
                      )}
                      {keys.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.id} · {k.name}
                          {k.active
                            ? ""
                            : c(" · 已停用", " · Disabled", " · معطل")}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {currentKey && (
                    <div className="playground-key-meta">
                      <TierBadge id={currentKey.tier} />
                      {unlocked ? (
                        <span className="playground-key-verified">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          {c("已验证", "Verified", "تم التحقق")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="playground-key-unlock"
                          aria-expanded={unlockOpen}
                          aria-controls={
                            unlockOpen ? "playground-key-unlock" : undefined
                          }
                          disabled={
                            busy ||
                            unlocking ||
                            grant.isPending ||
                            !currentKey.active
                          }
                          onClick={() => {
                            setUnlockOpen(!unlockOpen);
                            setPassword("");
                            setUnlockError("");
                          }}
                        >
                          {c("验证并使用", "Verify and use", "تحقق واستخدم")}
                        </button>
                      )}
                    </div>
                  )}

                  {currentKey && grant.isPending && (
                    <p role="status" className="verify-hint">
                      {c(
                        "正在确认解锁状态…",
                        "Checking key unlock…",
                        "جارٍ التحقق من فتح المفتاح…",
                      )}
                    </p>
                  )}
                  {currentKey &&
                    !unlocked &&
                    !grant.isPending &&
                    unlockOpen && (
                      <form
                        id="playground-key-unlock"
                        className="verify-unlock"
                        onSubmit={unlock}
                      >
                        <Field
                          id="verify-password"
                          label={c(
                            "当前账号密码",
                            "Current account password",
                            "كلمة مرور الحساب الحالية",
                          )}
                        >
                          <Input
                            id="verify-password"
                            type="password"
                            autoFocus
                            autoComplete="current-password"
                            value={password}
                            onChange={(event) =>
                              setPassword(event.target.value)
                            }
                            disabled={busy || unlocking || !currentKey.active}
                            aria-invalid={Boolean(unlockError)}
                            aria-describedby={
                              unlockError ? "verify-unlock-error" : undefined
                            }
                            required
                          />
                        </Field>
                        <Button
                          type="submit"
                          disabled={
                            busy || unlocking || !password || !currentKey.active
                          }
                          aria-busy={unlocking}
                        >
                          {unlocking
                            ? c("正在验证…", "Verifying…", "جارٍ التحقق…")
                            : c("解锁密钥", "Unlock key", "فتح المفتاح")}
                        </Button>
                        {unlockError && (
                          <p
                            id="verify-unlock-error"
                            className="verify-unlock-error"
                            role="alert"
                          >
                            {unlockError}
                          </p>
                        )}
                      </form>
                    )}
                  {choicesQuery.isError && (
                    <p role="alert" className="verify-hint">
                      {c(
                        "无法读取可用模型，请刷新页面重试。",
                        "Available models could not be loaded. Refresh to retry.",
                        "تعذر تحميل النماذج المتاحة. حدّث الصفحة وأعد المحاولة.",
                      )}
                    </p>
                  )}
                </div>
                <Field
                  id="verify-protocol"
                  label={c("请求协议", "Protocol", "البروتوكول")}
                >
                  <select
                    id="verify-protocol"
                    className="select-trigger"
                    value={protocol}
                    onChange={(e) =>
                      setProtocol(e.target.value as DemoProtocol)
                    }
                  >
                    <option value="OpenAI">
                      {c(
                        "OpenAI Chat（兼容对话）",
                        "OpenAI Chat (compatible)",
                        "OpenAI (المحادثة)",
                      )}
                    </option>
                    <option value="Anthropic">
                      {c(
                        "Anthropic（消息协议）",
                        "Anthropic (messages)",
                        "Anthropic (الرسائل)",
                      )}
                    </option>
                    <option value="Responses">
                      OpenAI Responses (/v1/responses)
                    </option>
                    <option value="Gemini">
                      {c(
                        "Gemini（内容生成）",
                        "Gemini (content generation)",
                        "Gemini (إنشاء المحتوى)",
                      )}
                    </option>
                  </select>
                </Field>
                <Field
                  id="verify-model"
                  label={c("模型", "Request model", "نموذج الطلب")}
                >
                  <div
                    className={`playground-model-select${selectedModel ? " has-vendor" : ""}`}
                  >
                    {selectedModel && (
                      <VendorMark vendor={resolveVendor(model)} />
                    )}
                    <select
                      id="verify-model"
                      className="select-trigger"
                      value={selectedModel?.id ?? model}
                      onChange={(e) => setModel(e.target.value)}
                    >
                      {!selectedModel && (
                        <option value={model}>
                          {model && `${model} · `}
                          {showVideoHint
                            ? i18n.language === "ko"
                              ? "동영상 작업"
                              : c("视频任务", "Video task", "مهمة فيديو")
                            : c("当前不可用", "Unavailable", "غير متاح")}
                        </option>
                      )}
                      {options.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                          {m.kind === "smart"
                            ? ` · ${c("智能路由", "Smart routing", "توجيه ذكي")}`
                            : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </Field>
                {hasRestrictedChoice && !restrictedModel && !showVideoHint && (
                  <p className="verify-hint">
                    {i18n.language === "ko"
                      ? "일부 모델에 대한 권한이 없습니다."
                      : c(
                          "当前密钥未授权部分模型。",
                          "Some models aren’t enabled for this key.",
                          "بعض النماذج غير مفعّلة لهذا المفتاح.",
                        )}{" "}
                    {manageGrants}
                  </p>
                )}
                {selectedModel?.kind === "smart" && (
                  <p className="verify-hint">
                    {c(
                      "智能路由按成本从已授权且兼容的候选中选择，按实际模型计费。分组倍率只计算一次。",
                      "Cost routing selects an authorized, compatible candidate and charges its rate once.",
                      "يختار التوجيه الأقل تكلفة من النماذج المتوافقة المسموحة ويحسب رسومه مرة واحدة.",
                    )}
                  </p>
                )}
                <Field
                  id="verify-system"
                  label={c(
                    "系统提示（选填）",
                    "System prompt (optional)",
                    "تعليمات النظام (اختياري)",
                  )}
                >
                  <textarea
                    id="verify-system"
                    className="input"
                    rows={3}
                    value={system}
                    onChange={(e) => setSystem(e.target.value)}
                  />
                </Field>
                <div className="playground-temperature">
                  <label htmlFor="verify-temp">
                    {c("温度", "Temperature", "الحرارة")}
                  </label>
                  <output htmlFor="verify-temp">
                    {temperature.toFixed(1)}
                  </output>
                  <input
                    id="verify-temp"
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    value={temperature}
                    onChange={(event) =>
                      setTemperature(Number(event.target.value))
                    }
                  />
                </div>
                <Field
                  id="verify-max"
                  label={c(
                    "最大输出词元",
                    "Max output tokens",
                    "الحد الأقصى للرموز",
                  )}
                >
                  <Input
                    id="verify-max"
                    type="number"
                    min="1"
                    max="16384"
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(Number(e.target.value))}
                  />
                </Field>
                <p className="verify-hint">
                  {c(
                    "最多 16384 个词元，计费按实际输出计算。",
                    "Up to 16,384 tokens; charges use actual output.",
                    "حتى 16384 رمزًا؛ تُحسب الرسوم حسب الإخراج الفعلي.",
                  )}
                </p>
                {["OpenAI", "Anthropic", "Responses", "Gemini"].includes(
                  protocol,
                ) && (
                  <label className="verify-stream-toggle">
                    <input
                      id="verify-stream"
                      type="checkbox"
                      checked={stream}
                      disabled={busy}
                      onChange={(event) => setStream(event.target.checked)}
                    />{" "}
                    {c("流式输出", "Stream output", "إخراج متدفق")}
                  </label>
                )}

                <p className="playground-privacy">
                  {c(
                    "请求经由本网关发送，使用所选密钥的授权与额度。按实际用量计费。",
                    "Requests use this gateway and the selected key’s access and quota. Usage charges apply.",
                    "تُرسل الطلبات عبر هذه البوابة بصلاحيات وحصة المفتاح المحدد. تُطبق رسوم الاستخدام.",
                  )}
                </p>
                <details className="verify-advanced">
                  <summary>
                    <SlidersHorizontal size={14} />
                    {c(
                      "高级参数与会话",
                      "Advanced parameters and history",
                      "المعاملات المتقدمة والسجل",
                    )}
                  </summary>
                  <Field
                    id="verify-capability"
                    label={c(
                      "能力要求",
                      "Required capability",
                      "القدرة المطلوبة",
                    )}
                  >
                    <select
                      id="verify-capability"
                      className="select-trigger"
                      value={capability}
                      onChange={(e) =>
                        setCapability(e.target.value as typeof capability)
                      }
                    >
                      <option value="text">
                        {c("文本对话", "Text chat", "محادثة نصية")}
                      </option>
                      <option value="code">{c("代码", "Code", "برمجة")}</option>
                      <option value="vision">
                        {c("视觉", "Vision", "رؤية")}
                      </option>
                      <option value="reasoning">
                        {c("推理", "Reasoning", "استدلال")}
                      </option>
                    </select>
                  </Field>
                  <p className="verify-hint">
                    {c(
                      "用于校验模型与资源匹配。这里发送真实请求，按实际用量计费。",
                      "Checks model and resource compatibility. Requests are real and usage charges apply.",
                      "للتحقق من توافق النموذج والموارد. الطلبات فعلية وتُحتسب رسوم الاستخدام.",
                    )}
                  </p>
                  <Field
                    id="verify-chain"
                    label={c(
                      "工具链编号（选填）",
                      "Tool chain ID (optional)",
                      "معرّف سلسلة الأدوات",
                    )}
                  >
                    <Input
                      id="verify-chain"
                      value={chainId}
                      onChange={(e) => setChainId(e.target.value)}
                      placeholder={c(
                        "同编号保持实际模型",
                        "Pin actual model per ID",
                        "يثبت النموذج حسب المعرّف",
                      )}
                    />
                  </Field>{" "}
                  <Field
                    id="verify-custom-model"
                    label={c(
                      "自定义模型标识（验证错误用）",
                      "Custom model ID (error checks)",
                      "معرّف نموذج مخصص",
                    )}
                  >
                    <Input
                      id="verify-custom-model"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                    />
                  </Field>
                  <section
                    className="verify-conversation"
                    aria-label={c(
                      "对话历史",
                      "Conversation history",
                      "سجل المحادثة",
                    )}
                  >
                    <p>
                      {c(
                        "仅保留当前账号、密钥、模型和协议最近 10 轮完整成功对话（最多 512000 字符），刷新可恢复。勾选后，所列历史与当前系统提示一起发送并计费；失败和未完成响应不加入上下文。",
                        "Keeps up to 10 complete successful turns (512,000 characters) for this account, key, model and protocol, including after refresh. When checked, listed history and the current system prompt are sent and billed. Failed or incomplete responses are excluded.",
                        "يحتفظ بآخر 10 جولات ناجحة مكتملة ضمن 512000 حرف لهذا الحساب والمفتاح والنموذج والبروتوكول. عند التحديد يرسل السجل وتعليمات النظام الحالية وتُحتسب الرسوم. تُستبعد الردود الفاشلة وغير المكتملة.",
                      )}
                    </p>
                    <label>
                      <input
                        id="verify-include-history"
                        type="checkbox"
                        checked={includeHistory}
                        disabled={busy}
                        onChange={(event) =>
                          setIncludeHistory(event.target.checked)
                        }
                      />{" "}
                      {c(
                        "发送上述历史作为上下文",
                        "Send listed history as context",
                        "إرسال السجل كسياق",
                      )}
                    </label>
                    <Button
                      disabled={busy || !turns.length}
                      onClick={() => {
                        updateConversation([]);
                        setRelayResult(null);
                        setIncludeHistory(false);
                        setSessionId(
                          `playground-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
                        );
                      }}
                    >
                      {c("清空对话", "Clear conversation", "مسح المحادثة")}
                    </Button>
                    <details>
                      <summary>
                        {c("查看历史", "View history", "عرض السجل")} ·{" "}
                        {turns.length}
                      </summary>
                      {turns.map((turn, index) => (
                        <article key={index}>
                          <strong>{c("用户", "User", "المستخدم")}</strong>
                          <pre>{turn.user}</pre>
                          <strong>{c("助手", "Assistant", "المساعد")}</strong>
                          <pre>{turn.assistant}</pre>
                        </article>
                      ))}
                    </details>
                  </section>
                </details>
              </>
            )}
          </fieldset>
          <details className="playground-notice">
            <summary>
              {c(
                "真实接口调用说明",
                "About real API calls",
                "حول استدعاءات الواجهة الفعلية",
              )}
            </summary>
            <div className="verify-notice">
              <Terminal size={19} />
              <div>
                <strong>
                  {c("真实接口调试", "API playground", "اختبار الواجهة")}
                </strong>
                <p>
                  {c(
                    "使用已创建的密钥发送真实网关请求，按实际用量计费。每把密钥验证一次账号密码，在当前登录会话内持续可用，刷新或切页无需重复验证；登出、会话过期、改密或密钥变更后需重新解锁。",
                    "Send real gateway requests; usage charges apply. Unlock each key once per login session, including after refresh or navigation. Sign-out, session expiry, password changes or key changes require a new unlock.",
                    "أرسل طلبات فعلية برسوم الاستخدام. افتح كل مفتاح مرة لكل جلسة دخول، حتى بعد التحديث والتنقل. يلزم فتحه مجددًا بعد الخروج أو انتهاء الجلسة أو تغيير كلمة المرور أو المفتاح.",
                  )}
                </p>
              </div>
              {!embedded && (
                <Link
                  to={`/console/connect?key=${encodeURIComponent(keyId)}&model=${encodeURIComponent(model)}`}
                >
                  {c("返回接入中心", "Back to connections", "العودة للاتصال")}
                  <ArrowRight size={14} />
                </Link>
              )}
            </div>
          </details>
        </div>
      </aside>
      <section
        className="playground-chat"
        aria-label={c("对话", "Conversation", "المحادثة")}
      >
        <header className="playground-chat-heading">
          <div>
            {model && <VendorMark vendor={resolveVendor(model)} />}
            <strong>
              {selectedModel?.name ||
                model ||
                (keysLoading || choicesQuery.isPending
                  ? c("正在读取模型…", "Loading models…", "جارٍ تحميل النماذج…")
                  : c("选择模型", "Select a model", "اختر نموذجًا"))}
            </strong>
            <code dir="ltr">{model}</code>
          </div>
          <button
            className="playground-clear"
            type="button"
            onClick={clearConversation}
            disabled={busy || (!turns.length && !last)}
          >
            {c("清空", "Clear", "مسح")}
          </button>
        </header>
        <div
          className="playground-messages"
          role="region"
          aria-label={c("对话记录", "Conversation messages", "رسائل المحادثة")}
          tabIndex={0}
          ref={messages}
          onScroll={(event) => {
            const node = event.currentTarget;
            followLatest.current =
              node.scrollHeight - node.scrollTop - node.clientHeight < 100;
          }}
        >
          {restrictedModel ? (
            <div className="playground-welcome" role="status">
              <span className="playground-welcome-icon">
                <CircleAlert size={21} />
              </span>
              <h2>
                {i18n.language === "ko"
                  ? "현재 키에 이 모델의 권한이 없습니다"
                  : c(
                      "当前密钥未授权此模型",
                      "This key doesn’t have access to this model",
                      "لا يملك هذا المفتاح إذن استخدام النموذج",
                    )}
              </h2>
              <p>
                <bdi>{model}</bdi>
              </p>
              <p>{restrictedHint}</p>
              {manageGrants}
            </div>
          ) : showVideoHint ? (
            <div className="playground-welcome" role="status">
              <span className="playground-welcome-icon">
                <CircleAlert size={21} />
              </span>
              <h2>
                {i18n.language === "ko"
                  ? "텍스트 채팅에서는 동영상을 생성할 수 없습니다"
                  : c(
                      "文本调试台不支持视频生成",
                      "Video generation is unavailable in text chat",
                      "إنشاء الفيديو غير متاح في المحادثة النصية",
                    )}
              </h2>
              <p>{videoHint}</p>
            </div>
          ) : !turns.length && !last && !busy ? (
            <div className="playground-welcome">
              <span className="playground-welcome-icon">
                <Terminal size={21} />
              </span>
              <h2>
                {c(
                  "发送一条消息，验证接入链路",
                  "Send a message to test the flow",
                  "أرسل رسالة لاختبار المسار",
                )}
              </h2>
              <p>
                {c(
                  "选择示例或输入消息，验证密钥后发送。",
                  "Choose a prompt or enter a message, then verify your key to send.",
                  "اختر مثالًا أو أدخل رسالة، ثم تحقق من المفتاح للإرسال.",
                )}
              </p>
              <div className="verify-presets">
                {presets.map((value) => (
                  <button
                    type="button"
                    key={value}
                    onClick={() => {
                      setPrompt(value);
                      promptInput.current?.focus();
                    }}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="playground-turns">
              {turns.map((turn, index) => (
                <article className="playground-turn" key={index}>
                  <div className="playground-user-message">
                    <span className="sr-only">
                      {c("用户", "User", "المستخدم")}
                    </span>
                    {turn.user}
                  </div>
                  <div className="playground-assistant-message">
                    <VendorMark vendor={resolveVendor(model)} />
                    <pre
                      className={
                        !busy &&
                        (!last || latestSaved) &&
                        index === turns.length - 1
                          ? "verify-output"
                          : undefined
                      }
                    >
                      {turn.assistant}
                    </pre>
                  </div>
                </article>
              ))}
              {(busy || (last && !latestSaved)) && (
                <article className="playground-turn">
                  <div className="playground-user-message">
                    {submittedPrompt}
                  </div>
                  {busy ? (
                    <div className="playground-assistant-message">
                      <VendorMark vendor={resolveVendor(model)} />
                      <pre className="verify-output">
                        {streamState?.content ||
                          c(
                            "正在等待响应…",
                            "Waiting for a response…",
                            "بانتظار الرد…",
                          )}
                      </pre>
                    </div>
                  ) : (
                    <>
                      <div className="playground-assistant-message">
                        {last?.response_text && (
                          <pre className="verify-output">
                            {last.response_text}
                          </pre>
                        )}
                      </div>
                      {error && (
                        <p className="playground-chat-error">{failureReason}</p>
                      )}
                      {truncated && <p role="status">{truncationHint}</p>}
                    </>
                  )}
                </article>
              )}
            </div>
          )}
        </div>
        <div className="playground-composer">
          <div className="playground-composer-inner">
            <div className="playground-budget">
              <span>
                {c(
                  "按实际用量计费",
                  "Usage charges apply",
                  "تُطبق رسوم الاستخدام",
                )}
              </span>
              <span>
                {c("可用余额", "Available balance", "الرصيد المتاح")}{" "}
                <bdi dir="ltr">
                  {availableBalance === undefined
                    ? walletQuery.isPending
                      ? c("读取中…", "Loading…", "جارٍ التحميل…")
                      : "—"
                    : formatMoney(availableBalance, "call")}
                </bdi>
              </span>
              <span>
                {c("密钥剩余", "Key remaining", "المتبقي للمفتاح")}{" "}
                <bdi>
                  {!quota
                    ? "—"
                    : quota.remainingNano === null
                      ? c("不限额", "Unlimited", "بلا حد")
                      : formatMoney(quota.remainingNano, "call")}
                </bdi>
              </span>
            </div>
            <div className="verify-send">
              <label htmlFor="verify-prompt" className="sr-only">
                {c("请求内容", "Message", "محتوى الطلب")}
              </label>
              <textarea
                id="verify-prompt"
                ref={promptInput}
                rows={1}
                className="verify-prompt"
                value={prompt}
                disabled={busy}
                placeholder={
                  blocked
                    ? i18n.language === "ko"
                      ? "먼저 채팅 모델을 선택하세요"
                      : c(
                          "请先选择对话模型",
                          "Select a chat model first",
                          "اختر نموذج محادثة أولاً",
                        )
                    : c("输入消息", "Enter a message", "أدخل رسالة")
                }
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing &&
                    event.keyCode !== 229
                  ) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              <Button
                variant="primary"
                disabled={
                  busy ||
                  blocked ||
                  !currentKey?.active ||
                  !prompt.trim() ||
                  !selectedModel ||
                  !unlocked
                }
                onClick={send}
                aria-label={c("发送请求", "Send request", "إرسال الطلب")}
                title={c("发送请求", "Send request", "إرسال الطلب")}
              >
                <ArrowUp size={17} />
                <span className="sr-only">
                  {c("发送请求", "Send request", "إرسال الطلب")}
                </span>
              </Button>
              {busy && (
                <Button
                  data-stop-stream
                  onClick={() => controller.current?.abort()}
                >
                  {c("停止接收", "Stop receiving", "إيقاف الاستقبال")}
                </Button>
              )}
            </div>
            {!blocked && (
              <div className="playground-composer-note">
                <span>
                  {!unlocked
                    ? c(
                        "请先解锁密钥，再发送请求",
                        "Unlock the key before sending",
                        "افتح المفتاح قبل الإرسال",
                      )
                    : c(
                        contentAllowed
                          ? "切换密钥可恢复会话，按地区策略保留"
                          : "离开页面后不保留会话",
                        contentAllowed
                          ? "Switch keys to restore conversations; regional retention applies"
                          : "Conversation is not kept after leaving this page",
                        contentAllowed
                          ? "بدّل المفتاح لاستعادة المحادثات؛ تسري سياسة الاحتفاظ الإقليمية"
                          : "لا تُحفظ المحادثة بعد مغادرة الصفحة",
                      )}
                </span>
                <span>
                  {c(
                    "回车发送，换行请按",
                    "Enter to send, new line with",
                    "Enter للإرسال، وسطر جديد باستخدام",
                  )}{" "}
                  <kbd>Shift+Enter</kbd>
                </span>
              </div>
            )}
          </div>
        </div>
      </section>
      <aside
        className="verify-result playground-inspector"
        aria-label={c(
          "响应与请求代码",
          "Response and request code",
          "الرد وشيفرة الطلب",
        )}
      >
        <div className="playground-inspector-heading">
          <div
            className="playground-inspector-tabs"
            role="tablist"
            aria-label={c("调用详情", "Call details", "تفاصيل الاستدعاء")}
            onKeyDown={(event) => {
              if (
                ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              ) {
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? "result"
                    : event.key === "End"
                      ? "code"
                      : detailsTab === "result"
                        ? "code"
                        : "result";
                setDetailsTab(next);
                event.currentTarget
                  .querySelector<HTMLButtonElement>(`#playground-${next}-tab`)
                  ?.focus();
              }
            }}
          >
            {(["result", "code"] as const).map((tab) => (
              <button
                type="button"
                role="tab"
                id={`playground-${tab}-tab`}
                key={tab}
                aria-selected={detailsTab === tab}
                aria-controls={`playground-${tab}-panel`}
                tabIndex={detailsTab === tab ? 0 : -1}
                onClick={() => setDetailsTab(tab)}
              >
                {tab === "result"
                  ? c("响应详情", "Response details", "تفاصيل الاستجابة")
                  : c("请求代码", "Request code", "شيفرة الطلب")}
              </button>
            ))}
          </div>
        </div>
        <section
          className="playground-response-details"
          id="playground-result-panel"
          role="tabpanel"
          aria-labelledby="playground-result-tab"
          hidden={detailsTab !== "result"}
          tabIndex={0}
        >
          {last ? (
            <>
              <div
                role="status"
                className={`verify-outcome ${error ? "is-error" : truncated ? "is-warning" : ""}`}
              >
                {error || truncated ? (
                  <CircleAlert size={21} />
                ) : (
                  <CheckCircle2 size={21} />
                )}
                <div>
                  <strong>
                    {truncated
                      ? c(
                          "请求已结束 · 输出达到上限",
                          "Request ended · output limit reached",
                          "انتهى الطلب · بلغ الإخراج الحد",
                        )
                      : error
                        ? c(
                            "接口调用未成功",
                            "API call did not succeed",
                            "لم ينجح استدعاء الواجهة",
                          )
                        : c(
                            "接口调用成功 · 费用以调用日志为准",
                            "API call succeeded · see logs for charges",
                            "نجح الاستدعاء · راجع الرسوم في السجلات",
                          )}
                  </strong>
                  <p>
                    {truncated
                      ? truncationHint
                      : error
                        ? failureReason
                        : c(
                            "此处仅显示接口响应。实际结算状态和费用请查看调用日志。",
                            "This shows the API response only. Check request logs for settlement and charges.",
                            "تظهر هنا استجابة الواجهة فقط. راجع السجلات للتسوية والرسوم.",
                          )}
                  </p>
                  {error && <p>{last.recovery_action}</p>}
                  {error && last.error_code && <code>{last.error_code}</code>}
                </div>
              </div>
              <dl className="verify-metrics">
                <div>
                  <dt>{c("请求模型", "Requested model", "النموذج المطلوب")}</dt>
                  <dd>{last.requested_model || last.model}</dd>
                </div>
                <div>
                  <dt>{c("实际模型", "Actual model", "النموذج الفعلي")}</dt>
                  <dd>{last.actual_model || "—"}</dd>
                </div>
                <div>
                  <dt>
                    {c(
                      "响应模型版本",
                      "Response model version",
                      "إصدار نموذج الاستجابة",
                    )}
                  </dt>
                  <dd>{last.upstream_model || "—"}</dd>
                </div>
                <div>
                  <dt>
                    {c(
                      "输入 / 输出词元",
                      "Input / output tokens",
                      "رموز الإدخال / الإخراج",
                    )}
                  </dt>
                  <dd>
                    {streamState
                      ? (streamState.inputTokens ?? "—")
                      : last.input_tokens}{" "}
                    /{" "}
                    {streamState
                      ? (streamState.outputTokens ?? "—")
                      : last.output_tokens}
                  </dd>
                </div>
                <div>
                  <dt>{c("本次费用", "Charge", "الرسوم")}</dt>
                  <dd>
                    <Link to="/console/requests">
                      {c(
                        "查看调用日志",
                        "View request logs",
                        "عرض سجلات الطلبات",
                      )}
                    </Link>
                  </dd>
                </div>
              </dl>

              {!error && !last.response_text && (
                <p className="verify-hint">
                  {c(
                    "接口未返回文本内容，请查看调用日志确认状态与用量。",
                    "The API returned no text. Check request logs for status and usage.",
                    "لم تُرجع الواجهة نصًا. راجع السجلات للحالة والاستخدام.",
                  )}
                </p>
              )}
              <div className="verify-result-actions">
                <Button asChild>
                  <Link to="/console/requests">
                    {c(
                      "查看调用日志",
                      "View request logs",
                      "عرض سجلات الطلبات",
                    )}
                    <ArrowRight size={14} />
                  </Link>
                </Button>
                {error && upstreamFailure ? (
                  <Link
                    to={
                      canManageChannels
                        ? "/console/system/channels"
                        : "/console/account"
                    }
                  >
                    {canManageChannels
                      ? c(
                          "检查上游渠道配置",
                          "Review upstream channels",
                          "مراجعة إعدادات القنوات العليا",
                        )
                      : c(
                          "查看账户与支持信息",
                          "Review account and support",
                          "مراجعة الحساب والدعم",
                        )}
                  </Link>
                ) : error ? (
                  <>
                    <Link to="/console/billing/recharge">
                      {c("充值余额", "Add balance", "إضافة رصيد")}
                    </Link>
                    <Link to="/console/keys">
                      {c(
                        "检查密钥与额度",
                        "Check key and quota",
                        "فحص المفتاح والحصة",
                      )}
                    </Link>
                  </>
                ) : null}
              </div>
              {settlement && (
                <p role="status">
                  {settlement === "checking"
                    ? c(
                        "正在确认结算并刷新额度…",
                        "Confirming settlement and refreshing quota…",
                        "جارٍ تأكيد التسوية وتحديث الحصة…",
                      )
                    : c(
                        "结算或额度刷新尚未确认，请查看调用明细及密钥额度。",
                        "Settlement or quota refresh is unconfirmed. Check request logs and key quota.",
                        "لم يتم تأكيد التسوية أو تحديث الحصة. راجع سجلات الطلبات وحصة المفتاح.",
                      )}
                </p>
              )}
              <small className="verify-trace" dir="ltr">
                {last.request_id ? (
                  <Link
                    to={`/console/usage/logs?scope=mine&query=${encodeURIComponent(last.request_id)}`}
                  >
                    {last.request_id}
                  </Link>
                ) : (
                  "—"
                )}
              </small>
            </>
          ) : (
            <p className="playground-details-empty">
              {c(
                "发送消息后，这里会显示本次调用的模型、耗时与响应信息。",
                "Send a message to see model, timing and response details.",
                "أرسل رسالة لعرض النموذج والمدة وتفاصيل الرد.",
              )}
            </p>
          )}

          {last && (
            <p className="verify-hint">
              {c("耗时", "Duration", "المدة")}{" "}
              <bdi dir="ltr">{last.duration_ms} ms</bdi>
            </p>
          )}
        </section>
        <section
          className="verify-code"
          id="playground-code-panel"
          role="tabpanel"
          aria-labelledby="playground-code-tab"
          hidden={detailsTab !== "code"}
          tabIndex={0}
        >
          {blocked ? (
            <p className="verify-hint">
              {restrictedModel ? restrictedHint : videoHint}
            </p>
          ) : (
            <PlaygroundRequestCode
              request={request}
              baseUrl={
                typeof window !== "undefined"
                  ? (policy?.canonical_origin || window.location.origin) + "/v1"
                  : undefined
              }
            />
          )}
        </section>
      </aside>
    </section>
  );
}
