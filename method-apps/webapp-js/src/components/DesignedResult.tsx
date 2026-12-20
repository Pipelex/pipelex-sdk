"use client";

import {
  createStateStore,
  FrameHostProvider,
  GenerativePage,
  type FrameHost,
} from "@pipelex/mthds-form/generative";
import { payloadToState } from "@pipelex/mthds-form/generative/headless";
import { useMemo, useState } from "react";
import type { DesignedResultProps } from "@/lib/design";
import { usableResultLayout } from "@/lib/designedLayout";
import { DesignedPageGuard } from "./DesignedPageGuard";
import { useResultTitled } from "./MethodSlot";

/** The app offers no action of its own beside a result's title. */
const HOST: FrameHost = {};

/** Drawn beside the layout, so it goes with it when the plain result takes its place. */
function Titled() {
  useResultTitled();
  return null;
}

/**
 * A method's result as the app's design lays it out: `RunResult`'s twin, over the
 * same descriptor and the same value. The plain result (`fallback`) takes its
 * place when the layout does not fit the result, or when drawing it fails.
 */
export function DesignedResult({ layout, field, value, fallback }: DesignedResultProps) {
  const spec = useMemo(() => usableResultLayout(layout, field), [layout, field]);
  const store = useMemo(
    () => createStateStore({ result: payloadToState(field, value) }),
    [field, value],
  );
  const [failed, setFailed] = useState(false);
  if (spec === null || failed) return fallback;
  return (
    <DesignedPageGuard fallback={fallback}>
      <Titled />
      <FrameHostProvider host={HOST}>
        <GenerativePage
          spec={spec}
          store={store}
          scope={{ result: field }}
          onElementError={() => setFailed(true)}
        />
      </FrameHostProvider>
    </DesignedPageGuard>
  );
}
