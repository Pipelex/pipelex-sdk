import type { ReactNode } from "react";
import type { ShellProps } from "@/lib/design";

// The template's plain page. `npm run design` writes the page shell the app was
// published with over this file, unless it was edited.

/** The page's structure, drawn around the methods. */
export function Shell({ header, title, description, children }: ShellProps) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-16">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">{title}</h1>
        <p className="mt-2 text-sm text-ink-muted">{description}</p>
      </div>
      {header}
      {children}
    </div>
  );
}

/** The frame the shell draws around a method's form, and around nothing else. */
export function ComposerFrame({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
