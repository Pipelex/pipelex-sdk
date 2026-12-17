import type { ComponentType } from "react";
// add-method:imports — `make add-method` inserts a scaffolded form's import
// directly above this line. Do not move it, reword it, or delete it; the
// scaffold refuses when it cannot find it, and a test pins that it is here.

/** One method the app runs: its form and result view, and how to name it. */
export interface RegisteredMethod {
  /** The method's directory name under `methods/`, which is also its tab id. */
  id: string;
  /** The tab label, shown only when the app runs several methods. */
  label: string;
  /**
   * The method's form and result view, scaffolded by `make add-method`. It
   * carries its own `"use client"`, as the scaffolded form does: the server
   * reads this registry too (`src/lib/brandingRead.ts`), so a component that
   * relied on `<MethodPage>`'s client boundary would fail the build there.
   */
  Component: ComponentType;
  /**
   * The method's catalog id, `mt_…`, when it lives in the key's organization's
   * catalog: the scaffold reads it from the method's own `method.json`, never a
   * copy of it. A method shipped as a bundle, or named by a published address,
   * has none. The app wears the branding kit its first method's app wears on
   * the platform (`src/lib/brandingRead.ts`).
   */
  catalogId?: string;
  /**
   * The Mistral workflow that runs the method, when the Pipelex API does not
   * (`docs/mistral-workflows.md`): the scaffold reads it from the method's own
   * `workflow.json`. The method's files sit under that name in the bucket the
   * app shares with the workflow's worker (`src/lib/fileStore.ts`). An app whose
   * methods all have one calls the Pipelex API for nothing, the branding it
   * would wear included.
   */
  workflow?: string;
}

/**
 * The methods this app runs, one entry each, and the entry is the whole
 * registration: `<MethodPage>` renders the page, and the tabs when there are
 * several, from this array alone.
 *
 * `make add-method` appends an entry at the anchor below, which is why nothing
 * else in the app names a method: a second place to register one would be a
 * second insertion point, and two anchors in two shapes is one more thing to
 * keep in step.
 */
export const METHODS: RegisteredMethod[] = [
  // add-method:tabs — `make add-method` inserts a scaffolded method's entry
  // directly above this line. Same rules as the import anchor above.
];
