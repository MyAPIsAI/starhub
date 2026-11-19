import { message as translatedMessage } from "../../i18n/messages";
import { apiPost } from "./http";
import { usePreferences } from "../preferences";

export interface StaffAccount {
  platform_admin: boolean;
  id: number;
  username: string;
  role: number;
  status: number;
  version: number;
  must_change_password: boolean;
  two_factor_bound: boolean;
}
export const staffAuth = {
  logout: () =>
    apiPost<null>("/api/user/logout", undefined, {
      handleUnauthorizedLocally: true,
    }),
};
export function useStaffText() {
  const language = usePreferences((s) => s.language);
  return (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
}
export function staffRoleName(
  role: number,
  text: (zh: string, en: string, ar: string) => string,
): string {
  return role === 100
    ? text(...translatedMessage("super_administrator_c8b532a265"))
    : role === 10
      ? text(...translatedMessage("operations_2c62b6e82e"))
      : role === 5
        ? text(...translatedMessage("finance_dfaa8d1e15"))
        : role === 20
          ? text(...translatedMessage("technical_13cb7de7bb"))
          : text(...translatedMessage("unknown_role_5f2402e586"));
}
