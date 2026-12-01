import type { Language } from "../config/placeholders";

export type RegistrationField = "username" | "password" | "confirm";
export type RegistrationIssue =
  "username" | "password" | "weak" | "confirm" | "taken";
export type RegistrationErrors = Partial<
  Record<RegistrationField, RegistrationIssue>
>;

// Keep these rules aligned with controller/user.go; the server remains authoritative.
const weakPasswords = new Set([
  "password1",
  "abc12345",
  "qwerty12",
  "12345678",
  "11111111",
  "00000000",
  "abcd1234",
  "test1234",
  "admin123",
  "letmein1",
  "welcome1",
  "monkey12",
]);

export function validateRegistration(
  username: string,
  password: string,
  confirm: string,
): RegistrationErrors {
  const errors: RegistrationErrors = {};
  if (!/^[a-zA-Z0-9_.-]{2,24}$/.test(username.trim()))
    errors.username = "username";
  const bytes = new TextEncoder().encode(password).length;
  if (
    bytes < 8 ||
    bytes > 64 ||
    !/[a-zA-Z]/.test(password) ||
    !/[0-9]/.test(password)
  )
    errors.password = "password";
  else if (weakPasswords.has(password.toLowerCase())) errors.password = "weak";
  if (!confirm || password !== confirm) errors.confirm = "confirm";
  return errors;
}

const messages = {
  zh: {
    username: "用户名须为 2–24 位英文字母、数字、下划线、短横线或点号。",
    password:
      "密码须为 8–64 个 UTF-8 字节，至少包含一个英文字母和一个数字，不能使用常见弱密码。",
    weak: "该密码属于常见弱密码，请设置更难猜测的密码。",
    confirm: "两次输入的密码不一致，请再次输入相同的密码。",
    taken: "该用户名已被使用，请换一个。",
    placeholder: "8–64 字节，含英文字母和数字",
  },
  en: {
    username:
      "Use 2–24 ASCII letters, digits, underscores, hyphens or dots for your username.",
    password:
      "Use 8–64 UTF-8 bytes with at least one ASCII letter and one digit. Common weak passwords are not allowed.",
    weak: "This is a common weak password. Choose a harder-to-guess password.",
    confirm: "Passwords do not match. Enter the same password again.",
    taken: "This username is already taken. Choose another.",
    placeholder: "8–64 bytes, with a letter and digit",
  },
  ar: {
    username:
      "استخدم 2–24 حرفًا لاتينيًا أو رقمًا أو شرطة سفلية أو شرطة أو نقطة لاسم المستخدم.",
    password:
      "استخدم 8–64 بايت UTF-8 مع حرف لاتيني ورقم على الأقل. كلمات المرور الشائعة والضعيفة غير مسموحة.",
    weak: "كلمة المرور هذه شائعة وضعيفة. اختر كلمة مرور يصعب تخمينها.",
    confirm: "كلمتا المرور غير متطابقتين. أدخل كلمة المرور نفسها مجددًا.",
    taken: "اسم المستخدم مستخدم بالفعل. اختر اسمًا آخر.",
    placeholder: "8–64 بايت مع حرف لاتيني ورقم",
  },
  ko: {
    username:
      "사용자 이름은 영문자, 숫자, 밑줄, 하이픈 또는 마침표 2–24자로 입력하세요.",
    password:
      "비밀번호는 UTF-8 기준 8–64바이트이며 영문자와 숫자를 하나 이상 포함해야 합니다. 흔하고 취약한 비밀번호는 사용할 수 없습니다.",
    weak: "흔하고 취약한 비밀번호입니다. 추측하기 어려운 비밀번호를 설정하세요.",
    confirm: "비밀번호가 일치하지 않습니다. 같은 비밀번호를 다시 입력하세요.",
    taken: "이미 사용 중인 사용자 이름입니다. 다른 이름을 선택하세요.",
    placeholder: "8–64바이트, 영문자와 숫자 포함",
  },
};

export function registrationCopy(language: Language) {
  return messages[language];
}

export function registrationServerField(
  status: number,
  message: string,
): RegistrationErrors | null {
  if (
    status === 400 &&
    message ===
      "username must be 2-24 characters of letters, digits, '_', '-', '.'"
  )
    return { username: "username" };
  if (
    status === 400 &&
    message ===
      "password must be 8-64 characters with at least one letter and one digit"
  )
    return { password: "password" };
  if (status === 409 && message === "username already exists")
    return { username: "taken" };
  return null;
}
