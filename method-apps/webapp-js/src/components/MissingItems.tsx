import { absenceReason, isAbsenceDocument } from "@pipelex/sdk";

/**
 * What a list declared `X?[]` is missing: how many of its items, which ones, and
 * why. Renders nothing for any other result, or for a list without gaps.
 *
 * Such a list holds one entry per item, a value or a gap, the absence document
 * that stands in the missing item's place. The result view under this notice
 * keeps the gap's place in the list, and the form kernel draws it as an empty
 * entry with no reason, so the reason is said here.
 */
export function MissingItems({ value }: { value: unknown }) {
  // A narrower hands a list over as an array. A record with an `items` field is one value.
  const entries: unknown[] = Array.isArray(value) ? value : [];
  const gaps = entries.flatMap((entry, index) =>
    isAbsenceDocument(entry) ? [{ position: index + 1, reason: absenceReason(entry) }] : [],
  );
  if (gaps.length === 0) return null;
  return (
    <div className="mb-4 rounded-lg border border-warning/20 bg-warning-subtle p-4 text-sm text-warning">
      <p className="font-medium">
        {gaps.length} of {entries.length} items could not be produced.
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {gaps.map(({ position, reason }) => (
          <li key={position}>
            Item {position}: {reason ?? "no reason was given."}
          </li>
        ))}
      </ul>
    </div>
  );
}
