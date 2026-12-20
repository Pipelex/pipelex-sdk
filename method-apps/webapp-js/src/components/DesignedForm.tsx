"use client";

import {
  createStateStore,
  domIdFor,
  GenerativePage,
  generativeRegistry,
  pathFromDomId,
  type PageRegistry,
} from "@pipelex/mthds-form/generative";
import type { FieldEnv } from "@pipelex/mthds-form/react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { DesignedFormProps } from "@/lib/design";
import { usableFormLayout } from "@/lib/designedLayout";
import { DesignedPageGuard } from "./DesignedPageGuard";

/** Where a layout finds the form's values in its store. */
const INPUTS = "/inputs";

/** Where the form keeps, beside them, the ids of the files being stored. No layout reads it. */
const UPLOADING = "/uploading";

/** A value's path in the store, `/inputs/cvs/0`, as the form spells it, `cvs.0`. */
function dottedPath(storePath: string): string {
  return storePath
    .slice(INPUTS.length + 1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .join(".");
}

/** The inverse of `dottedPath`, for a field of the form. */
function storePath(dotted: string): string {
  const parts = dotted.split(".");
  return [INPUTS, ...parts.map((part) => part.replaceAll("~", "~0").replaceAll("/", "~1"))].join(
    "/",
  );
}

/**
 * The layout's inputs, without the rest of its page. A layout brings its own
 * headline, its own card and its own Run button, and the app already has each of
 * them: the shell shows the name and draws the card, and the form has its button.
 */
function InputsAlone({
  element,
  children,
}: {
  element: { props: Record<string, unknown> };
  children?: ReactNode;
}) {
  return (
    <div
      className={
        element.props.columns === "2"
          ? "grid items-start gap-6 *:only:col-span-full @lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
          : "grid gap-6"
      }
    >
      {children}
    </div>
  );
}

const REGISTRY: PageRegistry = { ...generativeRegistry, Composer: InputsAlone };

/**
 * A method's inputs as the app's design lays them out: `RunInputsForm`'s twin,
 * over the same fields and the same values, so the method is handed the same
 * thing whichever of the two is drawn.
 *
 * The plain form (`fallback`) takes its place when the layout does not fit the
 * fields, or when drawing it fails.
 */
export function DesignedForm({ layout, fallback, ...form }: DesignedFormProps) {
  const spec = useMemo(() => usableFormLayout(layout, form.fields), [layout, form.fields]);
  const [failed, setFailed] = useState(false);
  if (spec === null || failed) return fallback;
  return (
    <DesignedPageGuard fallback={fallback}>
      <Inputs {...form} spec={spec} onFailed={() => setFailed(true)} />
    </DesignedPageGuard>
  );
}

interface InputsProps extends Omit<DesignedFormProps, "layout" | "fallback"> {
  spec: NonNullable<ReturnType<typeof usableFormLayout>>;
  onFailed: () => void;
}

function Inputs({ spec, fields, values, onValuesChange, disabled, env, onFailed }: InputsProps) {
  const idPrefix = useId();
  const [store] = useState(() =>
    createStateStore({ inputs: values, uploading: env?.uploadingIds }),
  );

  // The layout writes to its store and the form holds the values, so each change
  // is handed to the other. The store also tells of the changes the form hands it,
  // which are not the form's to hear of again: it takes any change of its values
  // for a person's, and would clear the error of an upload that has just failed.
  const held = useRef(values);
  useEffect(
    () =>
      store.subscribe(() => {
        const inputs = store.get(INPUTS) as Record<string, unknown>;
        if (inputs === held.current) return;
        onValuesChange((current) => (current === inputs ? current : inputs));
      }),
    [store, onValuesChange],
  );

  // An upload ends in the render that brings its file's reference, and a file
  // field keeps the dropped file's preview only when it sees the two together.
  // So the ids travel with the values, through the store.
  const uploadingIds = env?.uploadingIds;
  useLayoutEffect(() => {
    held.current = values;
    if (store.get(INPUTS) !== values || store.get(UPLOADING) !== uploadingIds) {
      store.update({ [INPUTS]: values, [UPLOADING]: uploadingIds });
    }
  }, [store, values, uploadingIds]);
  const readUploadingIds = () => store.get(UPLOADING) as FieldEnv["uploadingIds"];
  const shownUploadingIds = useSyncExternalStore(
    store.subscribe,
    readUploadingIds,
    readUploadingIds,
  );

  // A file field here reports a drop by an id of its own, where the plain form's
  // is the value's dotted path, and a field is shown as busy by that same id.
  const [domIds, setDomIds] = useState<Readonly<Record<string, string>>>({});
  const onDropFile = env?.onDropFile;
  const designedEnv = useMemo<FieldEnv>(
    () => ({
      ...env,
      disabled,
      ...(onDropFile && {
        onDropFile: (id: string, file: File) => {
          const path = pathFromDomId(idPrefix, id);
          if (path === undefined) return;
          const dotted = dottedPath(path);
          setDomIds((known) => ({ ...known, [dotted]: id }));
          return onDropFile(dotted, file);
        },
      }),
      ...(shownUploadingIds && {
        uploadingIds: new Set(
          [...shownUploadingIds].map(
            (dotted) => domIds[dotted] ?? domIdFor(idPrefix, storePath(dotted)),
          ),
        ),
      }),
    }),
    [env, disabled, onDropFile, shownUploadingIds, idPrefix, domIds],
  );

  return (
    // A layout may hold controls of its own beside the kernel's, and those know
    // nothing of a run: the fieldset holds them all while one is going.
    <fieldset disabled={disabled} className="min-w-0">
      <GenerativePage
        spec={spec}
        store={store}
        scope={{ inputs: fields, env: designedEnv, idPrefix }}
        registry={REGISTRY}
        onElementError={onFailed}
      />
    </fieldset>
  );
}
