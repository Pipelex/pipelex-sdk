"use client";

import { useCallback, useState } from "react";
import { DESIGN } from "@/design/design";
import { Shell } from "@/design/Shell";
import type { AppDesign } from "@/lib/design";
import { METHODS, type RegisteredMethod } from "@/methods";
import { SITE } from "@/site";
import { BrandBand } from "./BrandBand";
import { MadeWithPipelex } from "./MadeWithPipelex";
import { MethodPage } from "./MethodPage";
import { MethodTabs } from "./MethodTabs";

interface AppPageProps {
  /** The design the app wears. Defaults to the app's own; tests pass their own. */
  design?: AppDesign | null;
  /** The registry to render. Defaults to the app's own; tests pass their own. */
  methods?: readonly RegisteredMethod[];
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The app's one page: its shell (`src/design/Shell.tsx`) around its methods.
 *
 * The shell is the page's structure, and this component fills its places: the
 * name and the description from `src/site.ts`, the methods, and a header holding
 * the methods' tabs when there are several. It also tells the shell whether the
 * form on screen is being filled in or a run of it has started, which each form
 * reports (`useRunStarted`).
 *
 * An app that wears a design (`docs/branding.md`) shows two things more: the
 * organization's band above the tabs, except in an `embed` shell, which has no
 * chrome since it lies on someone else's page, and the "Made with Pipelex"
 * credit at the end. The app's name is always there once as a heading: in the
 * shell, above the form when the shell leaves no place for it, or for assistive
 * technology alone once a run has taken the shell's heading away.
 */
export function AppPage({ design = DESIGN, methods = METHODS }: AppPageProps) {
  // The first entry is the default, so adding a method never has to touch this
  // line and removing the first one cannot leave a dangling id behind.
  const [active, setActive] = useState<string | undefined>(methods[0]?.id);
  const [started, setStarted] = useState(NONE);
  const composing = active === undefined || !started.has(active);

  const onRunStarted = useCallback((id: string, hasStarted: boolean) => {
    setStarted((ids) => {
      if (ids.has(id) === hasStarted) return ids;
      const next = new Set(ids);
      if (hasStarted) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const tabs = methods.length > 1 && active !== undefined && (
    <MethodTabs methods={methods} active={active} onSelect={setActive} />
  );
  const body = (
    <MethodPage methods={methods} active={active} design={design} onRunStarted={onRunStarted} />
  );

  if (design === null) {
    return (
      <Shell
        composing={composing}
        header={tabs ? <div className="mb-6">{tabs}</div> : null}
        title={SITE.title}
        description={SITE.description}
      >
        <main>{body}</main>
      </Shell>
    );
  }

  const band = design.shell !== "embed" && (
    <BrandBand brandName={design.brandName} logos={design.logos} />
  );
  return (
    <div className="flex min-h-dvh flex-col">
      <Shell
        composing={composing}
        header={
          band || tabs ? (
            <>
              {band}
              {tabs && <div className="px-4 pt-2 sm:px-14">{tabs}</div>}
            </>
          ) : null
        }
        title={SITE.title}
        description={SITE.description}
      >
        <main className="flex flex-1 flex-col gap-6 px-4 pt-6 pb-8 sm:px-14 sm:pt-8">
          {!design.shellPlacesTitle && (
            <div className="flex flex-col gap-3">
              <h1 className="shell-display break-words">{SITE.title}</h1>
              <p className="max-w-prose shell-lede break-words">{SITE.description}</p>
            </div>
          )}
          {design.shellPlacesTitle && !composing && <h1 className="sr-only">{SITE.title}</h1>}
          {body}
          <MadeWithPipelex />
        </main>
      </Shell>
    </div>
  );
}
