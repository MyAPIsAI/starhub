import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut, MoreHorizontal, UserRound, Wallet } from "lucide-react";
import { toast } from "sonner";
import { ConsoleTimeZone } from "./console-time";
import { usePreferences } from "../lib/preferences";
import {
  isAdmin,
  ROLE_ROOT,
  sessionUsername,
  useSystemAccess,
} from "../lib/system-access";
import { useProductPreview } from "../lib/product-preview";
import { logoutUser } from "../lib/api/auth";
import { navigationText } from "../lib/workspace-navigation";

export function WorkspaceAccountMenu({ footer = false }: { footer?: boolean }) {
  const language = usePreferences((s) => s.language);
  const session = useSystemAccess((s) => s.session);
  const role = useSystemAccess((s) => s.role);
  const username = sessionUsername(session) ?? "—";
  const text = (zh: string, en: string, ar: string, ko: string) =>
    navigationText([zh, en, ar, ko], language);
  const roleName =
    role === ROLE_ROOT
      ? text("超级管理员", "Super admin", "المسؤول الرئيسي", "최고 관리자")
      : isAdmin(role)
        ? text("管理员", "Administrator", "المسؤول", "관리자")
        : text("账号中心", "Account center", "مركز الحساب", "계정 센터");
  const ref = useRef<HTMLDetailsElement>(null);
  const [pending, setPending] = useState(false);
  const query = useQueryClient();
  const navigate = useNavigate();
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (
        ref.current &&
        event.target instanceof Node &&
        !ref.current.contains(event.target)
      )
        ref.current.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  const close = () => {
    if (ref.current) ref.current.open = false;
  };
  return (
    <details
      ref={ref}
      className={`workspace-account-menu${footer ? " is-footer" : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          close();
          ref.current?.querySelector("summary")?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <summary
        aria-label={text(
          "账号菜单",
          "Account menu",
          "قائمة الحساب",
          "계정 메뉴",
        )}
      >
        <span className="xy-profile-avatar">
          {Array.from(username).slice(0, 2).join("").toUpperCase()}
        </span>
        {footer && (
          <>
            <span className="workspace-profile-text">
              <strong>{username}</strong>
              <small>{roleName}</small>
            </span>
            <MoreHorizontal size={16} />
          </>
        )}
      </summary>
      <div className="workspace-account-popover">
        <strong>{username}</strong>
        <small>{roleName}</small>
        <Link to="/console/account" onClick={close}>
          <UserRound size={15} />
          {text("账号中心", "Account center", "مركز الحساب", "계정 센터")}
        </Link>
        <Link to="/console/billing" onClick={close}>
          <Wallet size={15} />
          {text(
            "余额与充值",
            "Balance and top-up",
            "الرصيد والشحن",
            "잔액 및 충전",
          )}
        </Link>
        <div className="workspace-account-time">
          <ConsoleTimeZone />
        </div>
        <button
          type="button"
          disabled={pending}
          onClick={async () => {
            if (pending) return;
            setPending(true);
            const epoch = session.epoch;
            try {
              await logoutUser();
              if (useSystemAccess.getState().session.epoch !== epoch) return;
              useProductPreview.getState().logout();
              useSystemAccess.getState().setSession(null);
              query.clear();
              close();
              navigate("/login", { replace: true });
            } catch {
              toast.error(
                text(
                  "退出失败，请重试",
                  "Unable to sign out. Retry",
                  "تعذر تسجيل الخروج",
                  "로그아웃 실패",
                ),
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <LogOut size={15} />
          {text("退出登录", "Sign out", "تسجيل الخروج", "로그아웃")}
        </button>
      </div>
    </details>
  );
}
