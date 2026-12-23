"use client";

import { useCallback, useState } from "react";
import { setValueAtPath } from "@pipelex/mthds-form";
// The browser-safe entry: it reaches no Node builtin, so it bundles for the
// client with nothing marked external.
import { describeUpload, uploadWithGrant } from "@pipelex/sdk/upload";
import {
  buildFilePreparationError,
  classifyTransportError,
  classifyUploadError,
  type PipelineError,
} from "@/lib/errors";
import {
  MAX_FILE_BYTES,
  fileInputErrorToPipelineError,
  fileTooLargeError,
  type UploadRequest,
} from "@/lib/fileInputs";
import type { GrantOutcome } from "@/lib/uploadGrant";

/**
 * The host side of the form kernel's file seam, in one hook.
 *
 * The kernel never uploads: a `DocumentField` or `ImageField` fires
 * `env.onDropFile(id, file)` and waits, and the host is expected to store the
 * file and write a `FileValue` (`{url, filename}`) back at the field's dotted
 * path. This hook stores it in Pipelex storage, straight from the browser:
 *
 * 1. It describes the file with the SDK's `describeUpload`, which computes its
 *    SHA-256 here in the browser, and asks the method's Server Action for an
 *    upload grant with that description: the file's name, type, size and
 *    digest — never its bytes. The action holds the API key and checks the
 *    type, the size and the digest's form before asking the platform for the
 *    grant.
 * 2. It sends the file itself to storage with `uploadWithGrant`, a `PUT` the
 *    grant signed for exactly that type, size and digest. A grant that answers
 *    `stored: true`, because the organization already holds those bytes, needs
 *    no `PUT`, and `uploadWithGrant` hands its reference back at once.
 * 3. It writes the grant's `pipelex-storage://` reference into the form.
 *
 * So the run that follows carries references and no bytes, however many files
 * a list input holds: the bytes cross neither this app's server nor the API
 * gateway, a file already stored is not sent again, and nothing caps a
 * submission but the platform's limit on one file.
 *
 * The digest is left out where the browser offers no Web Crypto, on a page
 * served over plain `http` from a host other than the local one, and the
 * upload then goes on as it always did, to a new object.
 *
 * The rules it keeps, each of which is a bug when dropped:
 *
 *  - **Clear before every await.** Every path that is about to replace a
 *    selection un-sets the value *before* its first await, so the form's value
 *    is only ever a successfully stored file: a replacement still in flight, or
 *    one that fails, leaves nothing behind to submit by accident.
 *  - **Stay busy for the whole operation, not just one step.** While an id is
 *    in `uploadingIds` the kernel shuts every door into that value — the
 *    dropzone, the "or paste a link" control, the address input behind it — and
 *    shows a spinner. Hashing the file, the grant request and the upload are
 *    one operation: a window between them where the field is writable is a
 *    window where an older selection lands last and silently replaces the
 *    newer.
 *  - **Write the reference only once storage has the file.** A grant's URI
 *    names nothing until storage answers the `PUT`, or the grant says storage
 *    already holds the bytes, so a form holding it any earlier would start a
 *    run that fails on a missing object.
 *  - **Check the size before asking.** To save a round trip, and the read of a
 *    file the grant would refuse: the grant action checks the same exported
 *    constant, and the platform's own limit is the authority behind both.
 *  - **Clear only your own error.** A selection of several files reaches
 *    `dropFile` as one call per file, in one go, so a valid file must not clear
 *    the refusal of an oversized one picked with it: the run would go without
 *    that file and say nothing.
 *
 * `uploadingIds` is a set rather than a refcount, which matters for a caller
 * that nests one `dropFile` inside its own busy span (a sample-file shortcut
 * that fetches a file and then drops it does): the inner release frees the field while the outer span is
 * still open. That is safe only because nothing awaits after the inner call
 * returns.
 */
export interface UseFileInputsOptions {
  /** Write the stored file's `FileValue` into the form's values at a dotted path. */
  setValues: (update: (current: Record<string, unknown>) => Record<string, unknown>) => void;
  /**
   * The method's grant action — `request<Name>Upload`, which `make add-method`
   * writes beside the run actions with the media types that method takes.
   */
  requestUpload: (request: UploadRequest) => Promise<GrantOutcome>;
  /**
   * Run before a new selection is accepted — a scaffolded form clears the
   * previous run so only the new selection shows. Called before any await.
   */
  onSelectionStart?: () => void;
  /**
   * Last chance to fix a `File` the browser described badly, before it is
   * uploaded. A type the browser left empty, reported as
   * `application/octet-stream` or reported as another type the form kernel
   * lists for the file's format needs no fix: the grant action judges those by
   * the extension, as the dropzone does. This is a description fix, not
   * validation — the grant action judges the file as the dropzone does, and
   * storage types the upload by its name's extension.
   */
  prepareFile?: (file: File) => File;
  /** The size cap, in bytes. Defaults to the platform's limit on one upload. */
  maxBytes?: number;
}

export interface UseFileInputs {
  /** Hand straight to `<RunInputsForm env={{ onDropFile }}>`. */
  dropFile: (id: string, file: File) => Promise<void>;
  /** Hand straight to `<RunInputsForm env={{ uploadingIds }}>`. */
  uploadingIds: ReadonlySet<string>;
  /**
   * A refused or failed upload. Separate from the run's own error because it
   * happens *before* a run, so there is no `useRun` error to carry it. Errors
   * are kept per file, and this is the latest one still standing.
   */
  fileError: PipelineError | null;
  /** Clear the rejection — a value the user has already fixed keeps no alert. */
  clearError: () => void;
  /** Hold a field busy across an operation of the host's own, such as a fetch. */
  markBusy: (id: string, busy: boolean) => void;
  /** Report a failure of such an operation as this hook's own file error. */
  reportError: (err: unknown) => void;
  /** Un-select the file at `id`, before an await that will replace it. */
  clearFile: (id: string) => void;
}

const NO_UPLOADS: ReadonlySet<string> = new Set<string>();
const NO_ERRORS: ReadonlyMap<string, PipelineError> = new Map();
/** Where `reportError` files its failure: no field's dotted path is empty. */
const HOST_OPERATION = "";

export function useFileInputs({
  setValues,
  requestUpload,
  onSelectionStart,
  prepareFile,
  maxBytes = MAX_FILE_BYTES,
}: UseFileInputsOptions): UseFileInputs {
  const [errors, setErrors] = useState<ReadonlyMap<string, PipelineError>>(NO_ERRORS);
  // Insertion order is report order, so the last entry is the latest failure.
  const fileError = [...errors.values()].at(-1) ?? null;
  const [uploadingIds, setUploadingIds] = useState<ReadonlySet<string>>(NO_UPLOADS);

  const clearError = useCallback(() => setErrors(NO_ERRORS), []);

  const failFile = useCallback((id: string, error: PipelineError) => {
    setErrors((prev) => {
      const next = new Map(prev);
      next.delete(id); // so a repeated failure becomes the latest again
      return next.set(id, error);
    });
  }, []);

  const clearFile = useCallback(
    (id: string) => setValues((current) => setValueAtPath(current, id.split("."), undefined)),
    [setValues],
  );

  const markBusy = useCallback((id: string, busy: boolean) => {
    setUploadingIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const reportError = useCallback(
    (err: unknown) => failFile(HOST_OPERATION, classifyTransportError(err)),
    [failFile],
  );

  const dropFile = useCallback(
    async (id: string, dropped: File) => {
      // This file's own rejection, and a host operation's, but never another
      // file's: the kernel hands over a multi-file selection one call after the
      // other, so clearing them all would hide the refusal of the one before.
      setErrors((prev) => {
        const next = new Map(prev);
        next.delete(id);
        next.delete(HOST_OPERATION);
        return next;
      });
      onSelectionStart?.();
      clearFile(id); // before the size check and before any await
      // The host's own code: a throw here must reach the user as a file error,
      // not escape as a rejection nobody handles — the kernel does not await
      // `onDropFile`.
      let file: File;
      try {
        file = prepareFile ? prepareFile(dropped) : dropped;
      } catch (err) {
        failFile(id, buildFilePreparationError(err));
        return;
      }
      if (file.size > maxBytes) {
        failFile(
          id,
          fileInputErrorToPipelineError(fileTooLargeError(file.size, maxBytes), file.name),
        );
        return;
      }
      markBusy(id, true);
      try {
        // Hashing reads the whole file, so it runs inside the busy span. A file
        // that cannot be read, such as one changed on disk since it was picked,
        // is the file's problem rather than storage's, and nothing is asked for.
        let description: UploadRequest;
        try {
          description = await describeUpload(file);
        } catch (err) {
          failFile(id, buildFilePreparationError(err));
          return;
        }
        const granted = await requestUpload(description);
        if (!granted.ok) {
          failFile(id, granted.error);
          return;
        }
        // A grant for bytes already stored sends nothing. Otherwise the SDK
        // bounds the upload itself, by the file's size, so a stalled one ends
        // as an `UploadTransportError` rather than a spinner.
        const { uri } = await uploadWithGrant(granted.grant, file);
        setValues((current) =>
          setValueAtPath(current, id.split("."), { url: uri, filename: file.name }),
        );
      } catch (err) {
        failFile(id, classifyUploadError(err));
      } finally {
        markBusy(id, false);
      }
    },
    [
      onSelectionStart,
      clearFile,
      failFile,
      prepareFile,
      maxBytes,
      markBusy,
      requestUpload,
      setValues,
    ],
  );

  return {
    dropFile,
    uploadingIds,
    fileError,
    clearError,
    markBusy,
    reportError,
    clearFile,
  };
}
