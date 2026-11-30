import { useEffect, useMemo } from "react";
import { cancelCopyOwner, type CopyOwner } from "./clipboard";

/** Cancel sensitive copies when their owning surface changes or unmounts. */
export function useCopyOwner(scope: unknown) {
  const owner = useMemo<CopyOwner>(() => ({ active: true }), [scope]);
  useEffect(() => {
    owner.active = true;
    return () => cancelCopyOwner(owner);
  }, [owner]);
  return owner;
}
