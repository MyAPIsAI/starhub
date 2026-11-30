export function safeAuthReturn(value: string | null | undefined): string {
  if (!value || !/^\/(console|admin|finance)(?:[/?#]|$)/.test(value))
    return "/console";
  try {
    const decoded = decodeURIComponent(value);
    if (/[\\\u0000-\u001f\u007f]/.test(decoded) || decoded.startsWith("//"))
      return "/console";
    const parsed = new URL(value, "https://return.invalid");
    if (
      parsed.origin !== "https://return.invalid" ||
      !/^\/(console|admin|finance)(?:\/|$)/.test(parsed.pathname)
    )
      return "/console";
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return "/console";
  }
}

export function loginReturnURL(target: string): string {
  return `/login?${new URLSearchParams({ returnTo: safeAuthReturn(target) })}`;
}
