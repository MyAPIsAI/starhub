import { useState } from "react";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import { useSettingsText } from "./settings-text";
import { Input } from "../components/ui/primitives";

export function ChannelGroupPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { text } = useSettingsText();
  const query = useServiceGroupCatalog(true);
  const [search, setSearch] = useState("");
  const selected = value
    .split(",")
    .map((group) => group.trim())
    .filter(Boolean);
  const catalog = query.isError ? undefined : query.data;
  const groups = [
    ...new Set([...Object.keys(catalog?.group_ratios ?? {}), ...selected]),
  ];
  return (
    <fieldset style={{ border: 0, padding: 0, minWidth: 0 }}>
      <legend>
        {text(
          "分组（可多选）",
          "Groups (multiple)",
          "المجموعات (اختيار متعدد)",
        )}
      </legend>
      <Input
        aria-label={text(
          "搜索渠道分组",
          "Search channel groups",
          "البحث في مجموعات القنوات",
        )}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {query.isError && (
        <p role="alert">
          {text(
            "无法读取分组，请刷新重试。",
            "Groups could not be loaded. Refresh and retry.",
            "تعذر تحميل المجموعات. حدّث وأعد المحاولة.",
          )}
        </p>
      )}
      {groups
        .filter(
          (id) =>
            id !== "auto" &&
            id.toLowerCase().includes(search.trim().toLowerCase()),
        )
        .map((id) => {
          const group = catalog?.groups.find((entry) => entry.group_id === id);
          const exists = catalog && Object.hasOwn(catalog.group_ratios, id);
          const available = exists && group?.enabled !== false;
          return (
            <label
              key={id}
              style={{
                display: "flex",
                gap: 8,
                padding: "8px 0",
                alignItems: "center",
                overflowWrap: "anywhere",
              }}
            >
              <input
                type="checkbox"
                checked={selected.includes(id)}
                disabled={!catalog || (!available && !selected.includes(id))}
                onChange={(event) =>
                  onChange(
                    (event.target.checked
                      ? [...selected, id]
                      : selected.filter((item) => item !== id)
                    ).join(","),
                  )
                }
              />
              <span>
                <bdi>{group?.name || id}</bdi> · <bdi>{id}</bdi> ·{" "}
                {exists ? `${catalog.group_ratios[id]}×` : "—"} ·{" "}
                {group?.visibility === "custom"
                  ? text("专用", "Private", "خاصة")
                  : text("通用", "Common", "عامة")}
                {!available &&
                  ` · ${text("暂不可用", "Unavailable", "غير متاحة")}`}
              </span>
            </label>
          );
        })}
      {!selected.length && (
        <p role="alert">
          {text(
            "至少选择一个启用的分组。",
            "Select at least one enabled group.",
            "اختر مجموعة مفعلة واحدة على الأقل.",
          )}
        </p>
      )}
    </fieldset>
  );
}
