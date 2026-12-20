"use client";

import { useMemo } from "react";
import type { AppDesign } from "@/lib/design";
import type { RegisteredMethod } from "@/methods";
import { designedPagesOf, MethodSlotProvider, type MethodSlot } from "./MethodSlot";
import { panelId, tabId } from "./MethodTabs";

interface MethodPageProps {
  /** The methods to render, the app's registry. */
  methods: readonly RegisteredMethod[];
  /** The id of the method on screen; the others stay mounted and hidden. */
  active: string | undefined;
  /** The design the app wears, whose designed pages are for one of the methods. */
  design: AppDesign | null;
  /** Told when a method's run starts, and when its form is being filled in again. */
  onRunStarted: (id: string, started: boolean) => void;
  /** Told when a method's designed result page, which has the page's heading, comes and goes. */
  onResultTitled: (id: string, titled: boolean) => void;
}

/**
 * The app's page body, rendered from the method registry in `src/methods.ts`.
 *
 * - No method registered: an empty state naming the gesture that adds one.
 * - One method: its form and result view are the page. There are no tabs and no
 *   label, because the page heading already names the app.
 * - Two or more: a panel per method, with the active one shown. `<AppPage>` puts
 *   the tabs in the page's header. Every panel stays mounted (toggled with
 *   `hidden`), so a run in flight is not aborted when the user switches to
 *   another method.
 */
export function MethodPage({ methods, active, design, ...told }: MethodPageProps) {
  const [only] = methods;
  if (only === undefined) return <EmptyState />;
  if (methods.length === 1) {
    return <MethodPanel method={only} design={design} {...told} />;
  }
  return methods.map((method) => (
    <div
      key={method.id}
      role="tabpanel"
      id={panelId(method.id)}
      aria-labelledby={tabId(method.id)}
      hidden={method.id !== active}
    >
      <MethodPanel method={method} design={design} {...told} />
    </div>
  ));
}

/** One method, in the place that hands it its designed pages and hears of its runs. */
function MethodPanel({
  method: { id, catalogId, Component },
  design,
  onRunStarted,
  onResultTitled,
}: { method: RegisteredMethod } & Omit<MethodPageProps, "methods" | "active">) {
  const slot = useMemo<MethodSlot>(
    () => ({
      ...designedPagesOf(design, catalogId),
      onRunStarted: (started) => onRunStarted(id, started),
      onResultTitled: (titled) => onResultTitled(id, titled),
    }),
    [design, catalogId, id, onRunStarted, onResultTitled],
  );
  return (
    <MethodSlotProvider slot={slot}>
      <Component />
    </MethodSlotProvider>
  );
}

function EmptyState() {
  return (
    <section
      aria-labelledby="no-method-title"
      className="rounded-lg border border-dashed border-ink/20 bg-surface p-6"
    >
      <h2 id="no-method-title" className="text-base font-medium text-ink">
        No method yet
      </h2>
      <p className="mt-2 text-sm text-ink-muted">
        This app renders the methods registered in{" "}
        <code className="rounded bg-subtle px-1.5 py-0.5 text-xs">src/methods.ts</code>, and none
        is. Add one from your shell, then reload this page:
      </p>
      <pre className="mt-3 overflow-x-auto rounded bg-ink px-3 py-2 text-xs text-surface dark:bg-subtle dark:text-ink">
        <code>npm run add-method -- &lt;your method&gt;</code>
      </pre>
      <p className="mt-3 text-sm text-ink-muted">
        <code className="rounded bg-subtle px-1.5 py-0.5 text-xs">docs/add-method.md</code> lists
        the forms a method can take.
      </p>
    </section>
  );
}
