/**
 * What of a method's tree stays on the caller's machine (`docs/method-trees.md`, "Secret files stay
 * home"): every file of a tree given as a `directory`, `contents` or `tree` is read once and held
 * to the secret guard (`secret-guard.ts`) before anything is sent, and one that looks like a secret
 * is left out of the tree sent and named to the caller, with why and never the matched text.
 *
 * A file every validation reads, a `.mthds` bundle or the manifest at the root, is not left out: the
 * tree without it would be another method, so the whole tree is refused.
 *
 * The client screens every tree it sends (`PipelexApiClient.treeToSend`), and the post-edit hook
 * screens its own before it hands it to the client, so it can word its own note. A tree this module
 * made is known to it, and is never read or searched a second time.
 */

import { ProblemError } from "mthds/protocol";
import type { MethodTreeSource } from "mthds/protocol";

import { SecretFileRefusedError } from "./errors.js";
import { readTreeBytes, treeDigestOf, type TreeSending } from "./method-trees.js";
import { secretFindings, type SecretFinding } from "./secret-guard.js";

/** What a call that sends a method's tree adds to its answer when a file of it stayed home. */
export interface WithheldFiles {
  /**
   * The files of the method's tree the client did not send, since each looks like a secret, in the
   * tree's order: its tree path, and why, in words that quote nothing of the file. Absent when
   * every file was sent. Written by the client, never by the API.
   */
  withheldFiles?: readonly SecretFinding[];
}

/**
 * A tree held to the guard: the tree to send and the files left out of it, empty when it is whole;
 * or, `refused`, every file that looks like a secret, those that refuse the tree first and counted
 * by `refusing`, `0` when no file of the tree would be left.
 */
export type ScreenedTree =
  | { refused: false; tree: MethodTreeSource; withheld: readonly SecretFinding[] }
  | { refused: true; refusing: number; withheld: readonly SecretFinding[] };

/** The trees `screenTree` made, each holding only what the guard let through. */
const SCREENED = new WeakSet<MethodTreeSource>();

/**
 * Hold `tree` to the secret guard, reading each of its files once, `signal` read before each. The
 * tree answered serves the bytes searched, a copy taken as each file is read, since the buffer read
 * may be the caller's own and written over before the request leaves: what was screened is what is
 * sent. Its digest is that of the files it keeps: the tree's own when nothing was left out.
 */
export async function screenTree(
  tree: MethodTreeSource,
  signal?: AbortSignal,
): Promise<ScreenedTree> {
  if (SCREENED.has(tree)) return { refused: false, tree, withheld: [] };
  const bytesByPath = await readTreeBytes(copiesOf(tree), signal);
  const findings = secretFindings(
    [...bytesByPath].map(([treePath, bytes]) => ({ path: treePath, bytes })),
  );
  // A withheld file's bytes leave the map, so the tree sent cannot serve them.
  for (const finding of findings) bytesByPath.delete(finding.path);
  const refusing = findings.filter((finding) => isReadByEveryValidation(finding.path));
  if (refusing.length > 0 || (findings.length > 0 && bytesByPath.size === 0)) {
    const others = findings.filter((finding) => !isReadByEveryValidation(finding.path));
    return { refused: true, refusing: refusing.length, withheld: [...refusing, ...others] };
  }
  const files = tree.files.filter((file) => bytesByPath.has(file.path));
  const kept: MethodTreeSource = {
    files,
    digest: findings.length === 0 ? tree.digest : await treeDigestOf(files),
    readFile: async (treePath) => {
      const bytes = bytesByPath.get(treePath);
      if (bytes === undefined) throw new Error(`The tree holds no file '${treePath}'.`);
      return bytes;
    },
  };
  SCREENED.add(kept);
  return { refused: false, tree: kept, withheld: findings };
}

/** `tree`, each file read as a copy no one else holds. */
function copiesOf(tree: MethodTreeSource): MethodTreeSource {
  return {
    files: tree.files,
    digest: tree.digest,
    // `Uint8Array`'s own `slice`: a Node `Buffer`'s shares its memory instead of copying it.
    readFile: async (treePath) => Uint8Array.prototype.slice.call(await tree.readFile(treePath)),
  };
}

/** Whether every validation reads the file whole: a bundle, or the manifest at the root. */
function isReadByEveryValidation(treePath: string): boolean {
  return treePath.endsWith(".mthds") || treePath === "METHODS.toml";
}

/** The refusal of a tree `screenTree` refused, given to `call` as its `form` argument. */
export function secretRefusal(
  call: string,
  form: "directory" | "contents" | "tree",
  sending: TreeSending,
  screened: Extract<ScreenedTree, { refused: true }>,
): SecretFileRefusedError {
  const { refusing, withheld } = screened;
  const named = (refusing === 0 ? withheld : withheld.slice(0, refusing))
    .map((file) => `'${file.path}' (${file.reason})`)
    .join(", ");
  const why =
    refusing === 0
      ? `every file of the method's tree looks like a secret, ${named}`
      : `the method's tree holds what looks like a secret in ${named}, which every validation ` +
        "reads, so the method cannot be sent without it";
  return new SecretFileRefusedError(
    `${call}(): ${why}. ${capitalized(sending.unsent)}. Move the secret out of the file: a key ` +
      "belongs in the environment, never in a method.",
    { form, files: withheld },
  );
}

function capitalized(sentence: string): string {
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/**
 * Run `send`, a call whose tree left `withheld` home, and name those files to its caller: as the
 * `withheldFiles` of the answer, or of the SDK's error it throws, since a file left out may be what
 * the call failed for want of. With none withheld, the error is left as it is, and so is the answer
 * but for a `withheldFiles` the API wrote, which is dropped: the list is the client's alone.
 */
export async function namingWithheld<T extends object>(
  withheld: readonly SecretFinding[],
  send: () => Promise<T>,
): Promise<T & WithheldFiles> {
  try {
    const answer: T & WithheldFiles = await send();
    if (withheld.length === 0) delete answer.withheldFiles;
    return nameWithheld(answer, withheld);
  } catch (err) {
    throw err instanceof ProblemError ? nameWithheld(err, withheld) : err;
  }
}

/** `outcome`, an answer or an error, carrying `withheld` as its `withheldFiles` when there is any. */
export function nameWithheld<T extends object>(
  outcome: T,
  withheld: readonly SecretFinding[],
): T & WithheldFiles {
  return withheld.length === 0 ? outcome : Object.assign(outcome, { withheldFiles: withheld });
}

/**
 * The files of a method's tree a call left home, read from its answer or from the error it threw;
 * empty for a call that sent every file, and for any other value.
 */
export function withheldFilesOf(outcome: unknown): readonly SecretFinding[] {
  if (outcome === null || typeof outcome !== "object") return [];
  const { withheldFiles } = outcome as WithheldFiles;
  return Array.isArray(withheldFiles) ? (withheldFiles as readonly SecretFinding[]) : [];
}
