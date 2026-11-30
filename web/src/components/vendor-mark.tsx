import { useState } from "react";
import "./vendor-mark.css";

const aliases: [RegExp, string][] = [
  [/openai|chatgpt/i, "openai"],
  [/anthropic|claude/i, "anthropic"],
  [/google|gemini/i, "google"],
  [/deepseek|深度求索/i, "deepseek"],
  [/智谱|zhipu|z[.\s]?ai|glm/i, "zai"],
  [/moonshot|kimi|月之暗面/i, "moonshot"],
  [/qwen|通义|千问/i, "qwen"],
  [/alibaba|阿里/i, "alibaba"],
  [/meta|llama/i, "meta"],
  [/mistral/i, "mistral"],
  [/cohere/i, "cohere"],
  [/xai|x\.ai|grok/i, "xai"],
  [/baidu|百度|文心/i, "baidu"],
  [/bytedance|字节|doubao|豆包|火山/i, "bytedance"],
  [/hunyuan|混元/i, "hunyuan"],
  [/tencent|腾讯/i, "tencent"],
  [/azure|微软/i, "azure"],
  [/amazon|aws|亚马逊/i, "aws"],
  [/minimax|海螺/i, "minimax"],
  [/stepfun|阶跃/i, "stepfun"],
  [/零一|01[.]?ai|^yi$/i, "yi"],
  [/siliconflow|siliconcloud|硅基/i, "siliconcloud"],
];

export function VendorMark({ vendor }: { vendor: string }) {
  const [failed, setFailed] = useState(false);
  const icon = aliases.find(([pattern]) => pattern.test(vendor))?.[1];
  return (
    <span className="vendor-mark" aria-hidden="true">
      {icon && !failed ? (
        <img
          src={`/vendor-logos/${icon}.svg`}
          alt=""
          width={24}
          height={24}
          onError={() => setFailed(true)}
        />
      ) : (
        vendor.trim().slice(0, 1) || "?"
      )}
    </span>
  );
}
