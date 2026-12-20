"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import type { AppDesign, DesignedFormProps, DesignedPage, DesignedResultProps } from "@/lib/design";

/** What the page tells a method's form and result view about the place they stand in. */
export interface MethodSlot {
  /** The method's designed form, when the app wears one. */
  form: DesignedPage<DesignedFormProps> | null;
  /** The method's designed result page, when the app wears one. */
  result: DesignedPage<DesignedResultProps> | null;
  /** Told whether a run of the method has started since its form was last cleared of one. */
  onRunStarted: (started: boolean) => void;
  /** Told whether a designed result page is on screen, which brings the page's heading. */
  onResultTitled: (titled: boolean) => void;
}

const PLAIN: MethodSlot = {
  form: null,
  result: null,
  onRunStarted: () => {},
  onResultTitled: () => {},
};

const MethodSlotContext = createContext<MethodSlot>(PLAIN);

/** The place one method stands in, set by `<MethodPage>` around each method. */
export function MethodSlotProvider({ slot, children }: { slot: MethodSlot; children: ReactNode }) {
  return <MethodSlotContext.Provider value={slot}>{children}</MethodSlotContext.Provider>;
}

/** The place this method stands in; outside a page, one with no designed page. */
export function useMethodSlot(): MethodSlot {
  return useContext(MethodSlotContext);
}

/**
 * Tells the page whether the form is being filled in or a run of it has started,
 * which a page shell may draw differently: a tall band while composing, a short
 * one over a run and its result. Every method's form calls it with its run's
 * phase, `useRunStarted(state.phase !== "idle")`.
 */
export function useRunStarted(started: boolean): void {
  const { onRunStarted } = useMethodSlot();
  useEffect(() => {
    onRunStarted(started);
  }, [onRunStarted, started]);
}

/**
 * Tells the page that a designed result page is on screen. Such a page always
 * has a main heading of its own, and a page has one, so the app's name is then
 * shown as a plain text.
 */
export function useResultTitled(): void {
  const { onResultTitled } = useMethodSlot();
  useEffect(() => {
    onResultTitled(true);
    return () => onResultTitled(false);
  }, [onResultTitled]);
}

/**
 * The designed pages `design` holds for a method. A design is published for one
 * method, so another method's form and result stay plain, whatever they take.
 */
export function designedPagesOf(
  design: AppDesign | null,
  catalogId: string | undefined,
): Pick<MethodSlot, "form" | "result"> {
  // The catalog id may name a version, `mt_…@3`; the design names the method alone.
  if (design === null || catalogId?.split("@")[0] !== design.methodId) {
    return { form: null, result: null };
  }
  return { form: design.form, result: design.result };
}
