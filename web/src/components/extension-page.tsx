import type { ReactNode } from "react";
import "./extension-page.css";

export function ExtensionPageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="extension-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children && <div className="extension-heading-actions">{children}</div>}
    </header>
  );
}
