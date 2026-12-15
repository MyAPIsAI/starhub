import { Link, type To } from "react-router-dom";
import "./page-tabs.css";

export function PageTabs({
  label,
  items,
}: {
  label: string;
  items: { id: string; label: string; to: To; active: boolean }[];
}) {
  return (
    <nav className="workspace-tabs" aria-label={label}>
      {items.map((item) => (
        <Link
          key={item.id}
          to={item.to}
          aria-current={item.active ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
