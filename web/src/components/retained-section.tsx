import { useEffect, useState, type ReactNode } from "react";

// Defer requests until first use, then keep independent form drafts mounted.
export function RetainedSection({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  return <div hidden={!active}>{(active || visited) && children}</div>;
}
