import type { RegisteredMethod } from "@/methods";

interface MethodTabsProps {
  methods: readonly RegisteredMethod[];
  /** The id of the method on screen. */
  active: string;
  onSelect: (id: string) => void;
}

/** The DOM ids that tie a method's tab to its panel, which `<MethodPage>` renders. */
export const tabId = (id: string) => `tab-${id}`;
export const panelId = (id: string) => `panel-${id}`;

/**
 * A tab per method, in the page's header. The tabs read the kernel's tokens, so
 * a design reaches them wherever the shell lays them, on a band of its own colour
 * included: the selected tab is underlined in the accent's ink (`--link`), or in
 * the button colour in an app that wears no design.
 */
export function MethodTabs({ methods, active, onSelect }: MethodTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Methods"
      className="flex flex-wrap gap-1 border-b border-border"
    >
      {methods.map((method) => {
        const selected = method.id === active;
        return (
          <button
            key={method.id}
            type="button"
            role="tab"
            id={tabId(method.id)}
            aria-selected={selected}
            aria-controls={panelId(method.id)}
            onClick={() => onSelect(method.id)}
            className={
              selected
                ? "border-b-2 border-link px-3 py-2 text-sm font-medium text-foreground"
                : "border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            }
          >
            {method.label}
          </button>
        );
      })}
    </div>
  );
}
