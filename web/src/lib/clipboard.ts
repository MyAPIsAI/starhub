import { create } from "zustand";
import { sessionQueryIdentity, useSystemAccess } from "./system-access";

export interface CopyOwner {
  active: boolean;
}
export interface CopyOptions {
  owner?: CopyOwner;
  expiresAt?: number;
  isCurrent?: () => boolean;
  returnFocus?: () => HTMLElement | null;
}
interface ManualCopyRequest {
  value: string;
  options: CopyOptions;
  identity: string;
  operation: number;
}
let generation = 0;
const currentIdentity = () =>
  JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()));
export const useManualCopy = create<{ request: ManualCopyRequest | null }>(
  () => ({ request: null }),
);
export function validCopy(
  request: Pick<ManualCopyRequest, "identity" | "options">,
) {
  return (
    request.identity === currentIdentity() &&
    request.options.owner?.active !== false &&
    (request.options.expiresAt === undefined ||
      request.options.expiresAt > Date.now()) &&
    (request.options.isCurrent?.() ?? true)
  );
}
export function closeManualCopy() {
  useManualCopy.setState({ request: null });
}
export function cancelCopyOwner(owner: CopyOwner) {
  owner.active = false;
  if (useManualCopy.getState().request?.options.owner === owner)
    closeManualCopy();
}
useSystemAccess.subscribe(() => {
  const request = useManualCopy.getState().request;
  if (request && !validCopy(request)) closeManualCopy();
});
export class ManualCopyRequired extends Error {
  constructor() {
    super("Manual copy required");
  }
}

/** Copy from a user action, including browsers without the async clipboard API. */
export async function copyToClipboard(
  value: string,
  options: CopyOptions = {},
): Promise<void> {
  const identity = currentIdentity();
  const operation = ++generation;
  closeManualCopy();
  const current = () =>
    operation === generation && validCopy({ options, identity });
  if (!current()) throw new Error("Copy operation expired");
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      if (!current()) throw new Error("Copy operation expired");
      return;
    }
  } catch {
    // A denied async write can still allow a synchronous user-initiated copy.
  }
  if (!current()) throw new Error("Copy operation expired");
  const previous = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = value;
  field.readOnly = true;
  field.style.cssText =
    "position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none";
  const host =
    [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document.body;
  host.append(field);
  field.focus();
  field.select();
  let copied = false;
  try {
    copied =
      typeof document.execCommand === "function" &&
      document.execCommand("copy");
  } catch {
    // Fall through to an explicit manual copy when both browser APIs fail.
  } finally {
    field.value = "";
    field.remove();
    previous?.focus();
  }
  if (copied) return;

  if (!current()) throw new Error("Copy operation expired");
  useManualCopy.setState({ request: { value, options, identity, operation } });
  throw new ManualCopyRequired();
}
