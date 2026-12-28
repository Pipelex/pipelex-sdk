import { describe, it, expect } from "vitest";
import { z } from "zod";
import type { RunResults } from "@pipelex/sdk";
import {
  describeSchemaFailure,
  itemOrGap,
  wireListOutput,
  wireListWithGaps,
  wireOutput,
} from "./wireOutput";

/**
 * A structured concept as the ts-zod projection emits one: a non-required field
 * is `.nullish()`, so the runtime's explicit `null` for an unset field parses
 * without any normalization in between.
 */
const ImageLike = z.object({
  url: z.string(),
  public_url: z.string().nullish(),
  caption: z.string().nullish(),
});

describe("wireOutput", () => {
  it("hands main_stuff to the binder unchanged", () => {
    const main_stuff = { url: "https://x", caption: null };
    const results: RunResults = { pipeline_run_id: "run-1", main_stuff };
    expect(wireOutput(results)).toBe(main_stuff);
  });

  it("is enough for the projection to accept the runtime's own nulls", () => {
    // The hosted runtime emits `"caption": null` for an unset optional field,
    // and `.nullish()` accepts it — the reason no strip step sits here.
    const results: RunResults = {
      pipeline_run_id: "run-1",
      main_stuff: { url: "https://x/y.png", caption: null, public_url: null },
    };
    expect(ImageLike.safeParse(wireOutput(results)).success).toBe(true);
  });

  it("reads only main_stuff — a matching pipe_output entry must not rescue it", () => {
    const results = {
      pipeline_run_id: "run-1",
      main_stuff: { caption: "no url here" },
      pipe_output: { working_memory: { root: { e: { content: { url: "https://ignored" } } } } },
    } as unknown as RunResults;
    expect(wireOutput(results)).toEqual({ caption: "no url here" });
    expect(ImageLike.safeParse(wireOutput(results)).success).toBe(false);
  });

  it.each([0, false, ""])("passes a falsy scalar main_stuff through: %s", (main_stuff) => {
    const results = { pipeline_run_id: "run-1", main_stuff } as unknown as RunResults;
    expect(wireOutput(results)).toBe(main_stuff);
    expect(ImageLike.safeParse(wireOutput(results)).success).toBe(false);
  });
});

describe("wireListOutput", () => {
  // The two renderings of one ListContent the runtime sends, measured live on
  // 2026-09-05: `{ items }` from a run whose concept class the worker could
  // hydrate; a bare array from a run of a method-declared concept, which falls
  // back to the transport dump.
  it("unwraps the { items: [...] } envelope", () => {
    const items = [{ url: "https://a", caption: null }, { url: "https://b" }];
    const results = { pipeline_run_id: "run-1", main_stuff: { items } } as unknown as RunResults;
    expect(wireListOutput(results)).toBe(items);
  });

  it("passes a bare array through", () => {
    const items = [{ url: "https://a" }, { url: "https://b" }];
    const results = { pipeline_run_id: "run-1", main_stuff: items } as unknown as RunResults;
    expect(wireListOutput(results)).toBe(items);
  });

  it("hands both shapes to the same array schema with the same verdict", () => {
    const schema = z.array(ImageLike);
    const items = [{ url: "https://a", caption: null }];
    const enveloped = { pipeline_run_id: "r", main_stuff: { items } } as unknown as RunResults;
    const bare = { pipeline_run_id: "r", main_stuff: items } as unknown as RunResults;
    expect(schema.parse(wireListOutput(enveloped))).toEqual(schema.parse(wireListOutput(bare)));
  });

  it("leaves anything else untouched so z.array() names what it got", () => {
    const single = {
      pipeline_run_id: "r",
      main_stuff: { url: "https://a" },
    } as unknown as RunResults;
    expect(wireListOutput(single)).toEqual({ url: "https://a" });
    expect(z.array(ImageLike).safeParse(wireListOutput(single)).success).toBe(false);

    // An `items` key that is not an array is a field, not the envelope.
    const notEnvelope = {
      pipeline_run_id: "r",
      main_stuff: { items: "x" },
    } as unknown as RunResults;
    expect(wireListOutput(notEnvelope)).toEqual({ items: "x" });
  });
});

describe("a list with gaps", () => {
  const GAP = {
    _absent: true,
    variable_name: "image",
    kind: "failed",
    reason: "The model refused the prompt.",
    note: null,
  };
  /** Every field optional, so the schema alone would accept a gap. */
  const Lenient = z.object({ caption: z.string().optional() });
  const resultsOf = (main_stuff: unknown) =>
    ({ pipeline_run_id: "run-1", main_stuff }) as unknown as RunResults;

  it.each([
    ["a bare array", (items: unknown[]) => items],
    ["the { items } envelope", (items: unknown[]) => ({ items })],
  ])("keeps each gap in its place, untouched, from %s", (_shape, wrap) => {
    const wire = wireListWithGaps(resultsOf(wrap([{ url: "https://a" }, GAP])));
    expect(z.array(itemOrGap(ImageLike)).parse(wire)).toEqual([{ url: "https://a" }, GAP]);
  });

  it("never parses a gap with the item's schema, even one that would accept it", () => {
    expect(Lenient.safeParse(GAP).success).toBe(true);
    expect(itemOrGap(Lenient).parse(GAP)).toEqual(GAP);
  });

  it("names a refused value by its place and its field", () => {
    const parsed = z.array(itemOrGap(ImageLike)).safeParse([GAP, { url: 3 }]);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([[1, "url"]]);
  });

  it("leaves a result that is no list for the array schema to refuse", () => {
    const wire = wireListWithGaps(resultsOf({ url: "https://a" }));
    expect(z.array(itemOrGap(ImageLike)).safeParse(wire).success).toBe(false);
  });

  it("is refused by wireListOutput, for a list the method declares without gaps", () => {
    expect(() => wireListOutput(resultsOf([{ url: "https://a" }, GAP]))).toThrow(
      /Item 2 of the list is missing \(The model refused the prompt\.\)/,
    );
  });
});

describe("describeSchemaFailure", () => {
  it("renders a ZodError field-by-field rather than as a JSON issue dump", () => {
    const result = ImageLike.safeParse({ public_url: 12 });
    const message = describeSchemaFailure(result.error, "Image");
    expect(message).toContain("did not match Image");
    expect(message).toContain("public_url");
    expect(message).not.toContain('"code":');
  });

  it("passes a non-Zod error's message through unchanged", () => {
    expect(describeSchemaFailure(new Error("socket hang up"), "Image")).toBe("socket hang up");
    expect(describeSchemaFailure("plain string", "Image")).toBe("plain string");
  });
});
