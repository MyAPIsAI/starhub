import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  RefreshCw,
  Search,
  Ticket,
} from "lucide-react";
import { ExtensionPageHeader } from "../components/extension-page";
import { Button } from "../components/ui/button";
import { Badge, Field, Input, Select } from "../components/ui/primitives";
import { ConfirmDialog, Modal } from "../components/ui/overlay";
import {
  useRedemptions,
  useCreateRedemption,
  useDeleteRedemption,
  type Redemption,
  type CreateRedemptionResult,
} from "../lib/api/redemption";
import { quotaMoneyNano } from "../lib/money";
import {
  formatRedemptionValue,
  redemptionBatch,
  redemptionState,
  type RedemptionState,
} from "../lib/redemption-presentation";
import { useSessionQueryIdentity } from "../lib/system-access";
import { copyText } from "./code-example";
import { useSettingsText } from "./settings-text";
import "./redemption-codes.css";

export function RedemptionCodes() {
  const identity = useSessionQueryIdentity();
  return <RedemptionCodesView key={JSON.stringify(identity)} />;
}

function RedemptionCodesView() {
  const consoleClock = useConsoleClock();
  const { text } = useSettingsText();
  const query = useRedemptions();
  const create = useCreateRedemption();
  const remove = useDeleteRedemption();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("10");
  const [quantity, setQuantity] = useState("1");
  const [created, setCreated] = useState<CreateRedemptionResult | null>(null);
  const [deleting, setDeleting] = useState<Redemption | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState("");
  const resultFocus = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const timer = setInterval(
      () => setNow(Math.floor(Date.now() / 1000)),
      30000,
    );
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (created) resultFocus.current?.focus();
  }, [created]);
  const records = query.isError ? [] : (query.data ?? []);
  const term = search.trim().toLowerCase();
  const filtered = records.filter(
    (code) =>
      code.code.toLowerCase().includes(term) &&
      (filter === "all" || redemptionState(code, now) === filter),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const currentPage = Math.min(page, pages);
  const rows = filtered.slice((currentPage - 1) * 20, currentPage * 20);
  const batch = redemptionBatch(value, quantity);
  const labels: Record<RedemptionState, string> = {
    unused: text("未使用", "Unused", "غير مستخدم"),
    used: text("已使用", "Used", "مستخدم"),
    expired: text("已过期", "Expired", "منتهي الصلاحية"),
    unknown: text("状态未知", "Unknown", "غير معروف"),
  };
  const date = (seconds: number) =>
    seconds > 0 ? consoleClock.format(seconds * 1000) : "—";
  const copy = (content: string) =>
    void copyText(
      content,
      text("已复制", "Copied", "تم النسخ"),
      text(
        "复制失败，请手动复制",
        "Copy failed. Copy manually.",
        "تعذر النسخ. انسخ يدويًا.",
      ),
    );
  const startCreate = () => {
    create.reset();
    setCreated(null);
    setValue("10");
    setQuantity("1");
    setOpen(true);
  };
  return (
    <section className="extension-page redemption-codes">
      <ExtensionPageHeader
        title={text("兑换码管理", "Redemption codes", "أكواد الاسترداد")}
        description={text(
          "创建和管理预付费兑换码，查看兑换状态与使用记录。",
          "Create prepaid codes and review redemption status and usage.",
          "أنشئ أكوادًا مسبقة الدفع وراجع حالتها واستخدامها.",
        )}
      >
        <Button variant="primary" onClick={startCreate}>
          <Plus size={15} aria-hidden="true" />
          {text("创建兑换码", "Create codes", "إنشاء أكواد")}
        </Button>
      </ExtensionPageHeader>
      {notice && (
        <p className="extension-feedback" data-tone="success" role="status">
          {notice}
        </p>
      )}
      <div className="redemption-toolbar">
        <div className="redemption-search">
          <Search size={15} aria-hidden="true" />
          <Input
            aria-label={text("搜索兑换码", "Search codes", "البحث عن الأكواد")}
            placeholder={text("搜索兑换码", "Search codes", "البحث عن الأكواد")}
            maxLength={128}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <Select
          label={text("兑换状态", "Redemption status", "حالة الاسترداد")}
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setPage(1);
          }}
          options={[
            {
              value: "all",
              label: text("全部状态", "All statuses", "كل الحالات"),
            },
            ...(["unused", "used", "expired"] as const).map((state) => ({
              value: state,
              label: labels[state],
            })),
          ]}
        />
        <Button
          variant="ghost"
          loading={query.isFetching}
          onClick={() => {
            setNow(Math.floor(Date.now() / 1000));
            void query.refetch();
          }}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {text("刷新", "Refresh", "تحديث")}
        </Button>
      </div>
      {deleteError && (
        <p className="extension-feedback" data-tone="danger" role="alert">
          {deleteError}
        </p>
      )}
      <section
        className="redemption-card"
        aria-label={text("兑换码列表", "Redemption code list", "قائمة الأكواد")}
      >
        <div
          className="redemption-table-scroll"
          tabIndex={0}
          role="region"
          aria-label={text(
            "兑换码表格，可横向滚动",
            "Redemption table, scroll horizontally",
            "جدول الأكواد، قابل للتمرير أفقيًا",
          )}
        >
          <table>
            <thead>
              <tr>
                <th>{text("兑换码", "Code", "الرمز")}</th>
                <th className="redemption-value">
                  {text("面值（USD）", "Value (USD)", "القيمة (USD)")}
                </th>
                <th>{text("状态", "Status", "الحالة")}</th>
                <th>{text("使用记录", "Usage", "الاستخدام")}</th>
                <th>
                  {text(
                    "创建时间 / 有效期",
                    "Created / validity",
                    "الإنشاء / الصلاحية",
                  )}
                </th>
                <th className="redemption-actions-cell">
                  {text("操作", "Actions", "الإجراءات")}
                </th>
              </tr>
            </thead>
            <tbody>
              {query.isPending || query.isError ? (
                <tr>
                  <td colSpan={6}>
                    <div
                      className="extension-empty"
                      role={query.isError ? "alert" : "status"}
                    >
                      <p>
                        {query.isError
                          ? text(
                              "读取失败，请重试。",
                              "Could not load codes. Retry.",
                              "تعذر تحميل الأكواد. أعد المحاولة.",
                            )
                          : text(
                              "正在读取兑换码…",
                              "Loading codes…",
                              "جارٍ تحميل الأكواد…",
                            )}
                      </p>
                      {query.isError && (
                        <Button onClick={() => void query.refetch()}>
                          {text("重试", "Retry", "إعادة المحاولة")}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : rows.length ? (
                rows.map((code) => {
                  const state = redemptionState(code, now);
                  return (
                    <tr key={code.id} data-redemption-id={code.id}>
                      <td>
                        <div className="redemption-code">
                          <code dir="ltr">{code.code}</code>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={text(
                              `复制兑换码 ${code.code}`,
                              `Copy code ${code.code}`,
                              `نسخ الرمز ${code.code}`,
                            )}
                            onClick={() => copy(code.code)}
                          >
                            <Copy size={14} aria-hidden="true" />
                          </Button>
                        </div>
                      </td>
                      <td className="redemption-value extension-mono">
                        {formatRedemptionValue(
                          quotaMoneyNano(code.quota_nano, code.quota),
                        )}
                      </td>
                      <td>
                        <Badge
                          tone={
                            state === "unused"
                              ? "success"
                              : state === "expired"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {labels[state]}
                        </Badge>
                      </td>
                      <td>
                        <span>{code.used_by ? `#${code.used_by}` : "—"}</span>
                        {code.used_at > 0 && (
                          <small>{date(code.used_at)}</small>
                        )}
                      </td>
                      <td>
                        <span>{date(code.created_at)}</span>
                        <small>
                          {code.expired_at > 0
                            ? `${text("到期", "Expires", "ينتهي")}: ${date(code.expired_at)}`
                            : text("长期有效", "No expiry", "بلا انتهاء")}
                        </small>
                      </td>
                      <td className="redemption-actions-cell">
                        {code.status === 1 ? (
                          <Button
                            variant="danger"
                            size="small"
                            disabled={remove.isPending}
                            loading={
                              remove.isPending && remove.variables === code.id
                            }
                            onClick={() => {
                              setDeleteError("");
                              setDeleting(code);
                            }}
                          >
                            {text("删除", "Delete", "حذف")}
                          </Button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6}>
                    <div className="extension-empty">
                      <Ticket size={28} aria-hidden="true" />
                      <strong>
                        {records.length
                          ? text(
                              "没有匹配的兑换码",
                              "No matching codes",
                              "لا أكواد مطابقة",
                            )
                          : text(
                              "暂无兑换码",
                              "No codes yet",
                              "لا توجد أكواد بعد",
                            )}
                      </strong>
                      <p>
                        {records.length
                          ? text(
                              "调整搜索或状态筛选后重试。",
                              "Try another search or status filter.",
                              "جرّب بحثًا أو حالة أخرى.",
                            )
                          : text(
                              "创建兑换码后，可在这里查看面值与兑换记录。",
                              "Create codes to review their value and usage here.",
                              "أنشئ أكوادًا لمراجعة قيمتها واستخدامها هنا.",
                            )}
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="redemption-pagination">
          <span>
            {text(
              `共 ${filtered.length} 条`,
              `${filtered.length} code(s)`,
              `${filtered.length} رمز`,
            )}
          </span>
          <nav
            aria-label={text("兑换码分页", "Code pagination", "صفحات الأكواد")}
          >
            <Button
              size="icon"
              variant="ghost"
              disabled={currentPage <= 1 || query.isError || query.isPending}
              aria-label={text("上一页", "Previous page", "الصفحة السابقة")}
              onClick={() => setPage(currentPage - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </Button>
            <span>
              {currentPage} / {pages}
            </span>
            <Button
              size="icon"
              variant="ghost"
              disabled={
                currentPage >= pages || query.isError || query.isPending
              }
              aria-label={text("下一页", "Next page", "الصفحة التالية")}
              onClick={() => setPage(currentPage + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </Button>
          </nav>
        </footer>
      </section>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        onConfirm={() => {
          if (!deleting || remove.isPending) return;
          const target = deleting;
          setDeleting(null);
          remove.mutate(target.id, {
            onSuccess: () =>
              setNotice(text("兑换码已删除。", "Code deleted.", "حُذف الرمز.")),
            onError: (error) =>
              setDeleteError(
                `${text("删除失败", "Could not delete", "تعذر الحذف")} · ${target.code}: ${error.message}`,
              ),
          });
        }}
        title={text("删除兑换码？", "Delete code?", "حذف الرمز؟")}
        description={
          deleting
            ? `${deleting.code} · ${formatRedemptionValue(quotaMoneyNano(deleting.quota_nano, deleting.quota))} USD. ${text("删除后将无法兑换。", "It cannot be redeemed after deletion.", "لا يمكن استرداده بعد الحذف.")}`
            : ""
        }
        confirmLabel={text("删除", "Delete", "حذف")}
      />
      <Modal
        open={open}
        preventOutsideClose
        className="extension-dialog"
        onOpenChange={(next) => {
          if (!create.isPending) setOpen(next);
        }}
        title={
          created
            ? text("兑换码已创建", "Codes created", "أُنشئت الأكواد")
            : text("创建兑换码", "Create codes", "إنشاء أكواد")
        }
        description={
          created
            ? text(
                `已生成 ${created.count} 个兑换码，可复制后分发。`,
                `${created.count} code(s) generated. Copy them to distribute.`,
                `أُنشئ ${created.count} رمز. انسخها للتوزيع.`,
              )
            : text(
                "指定单个面值与数量，系统将生成随机兑换码。",
                "Choose a face value and count to generate random codes.",
                "حدد قيمة الرمز والعدد لإنشاء أكواد عشوائية.",
              )
        }
        footer={
          created ? (
            <>
              <Button onClick={() => setOpen(false)}>
                {text("关闭", "Close", "إغلاق")}
              </Button>
              <Button
                variant="primary"
                onClick={() => copy(created.codes.join("\n"))}
              >
                <Copy size={14} aria-hidden="true" />
                {text("复制全部", "Copy all", "نسخ الكل")}
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={create.isPending}
                onClick={() => setOpen(false)}
              >
                {text("取消", "Cancel", "إلغاء")}
              </Button>
              <Button
                variant="primary"
                type="submit"
                form="redemption-create-form"
                loading={create.isPending}
                disabled={!batch}
              >
                {text("创建", "Create", "إنشاء")}
              </Button>
            </>
          )
        }
      >
        {created ? (
          <textarea
            className="redemption-generated extension-mono"
            ref={resultFocus}
            aria-label={text(
              "生成的兑换码",
              "Generated codes",
              "الأكواد المنشأة",
            )}
            rows={Math.min(10, Math.max(3, created.codes.length))}
            readOnly
            value={created.codes.join("\n")}
          />
        ) : (
          <form
            id="redemption-create-form"
            className="extension-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!batch || create.isPending) return;
              create.mutate(
                { quota_nano: batch.nano, count: batch.count },
                {
                  onSuccess: (result) => {
                    setCreated(result);
                    setNotice("");
                    setPage(1);
                  },
                },
              );
            }}
          >
            <Field
              id="redemption-value"
              hint={text(
                "支持最多九位小数。",
                "Up to nine decimal places.",
                "حتى تسع خانات عشرية.",
              )}
              label={text(
                "单个面值（USD）",
                "Face value (USD)",
                "قيمة الرمز (USD)",
              )}
              error={
                value && !redemptionBatch(value, "1")
                  ? text(
                      "请输入大于0、最多九位小数的金额。",
                      "Enter a positive amount with up to nine decimal places.",
                      "أدخل مبلغًا موجبًا حتى تسع خانات عشرية.",
                    )
                  : undefined
              }
            >
              <Input
                id="redemption-value"
                inputMode="decimal"
                dir="ltr"
                required
                value={value}
                aria-describedby="redemption-value-help"
                onChange={(event) => {
                  create.reset();
                  setValue(event.target.value);
                }}
              />
            </Field>
            <Field
              id="redemption-quantity"
              label={text("数量", "Count", "العدد")}
              hint={text(
                "每次可创建1–100个。",
                "Create 1–100 codes per batch.",
                "أنشئ من 1 إلى 100 رمز في الدفعة.",
              )}
            >
              <Input
                id="redemption-quantity"
                type="number"
                min={1}
                max={100}
                step={1}
                required
                value={quantity}
                aria-invalid={!redemptionBatch("1", quantity)}
                aria-describedby="redemption-quantity-help"
                onChange={(event) => {
                  create.reset();
                  setQuantity(event.target.value);
                }}
              />
            </Field>
            <div className="redemption-total">
              <span>
                {text("生成总面值", "Total face value", "إجمالي القيمة")}
              </span>
              <strong className="extension-mono">
                {batch ? `${formatRedemptionValue(batch.total)} USD` : "—"}
              </strong>
            </div>
            {create.isError && (
              <p className="extension-feedback" data-tone="danger" role="alert">
                {text(
                  "创建未成功确认，请刷新列表核对后重试。",
                  "Creation was not confirmed. Refresh the list before retrying.",
                  "لم يُؤكد الإنشاء. حدّث القائمة قبل المحاولة مجددًا.",
                )}{" "}
                {create.error.message}
              </p>
            )}
          </form>
        )}
      </Modal>
    </section>
  );
}
