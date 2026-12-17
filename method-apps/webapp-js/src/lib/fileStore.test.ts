import { describe, expect, it, vi } from "vitest";

const PIPELEX = { client: "the Pipelex API's" };
vi.mock("@/lib/pipelexClient", () => ({ getPipelexClient: () => PIPELEX }));
vi.mock("@/methods", () => ({ METHODS: [] }));

import { fileStoreFor } from "./fileStore";
import { WorkflowStorageClient } from "./workflowStorage";
import type { RegisteredMethod } from "@/methods";

const method = (over: Partial<RegisteredMethod> = {}): RegisteredMethod => ({
  id: "x",
  label: "X",
  Component: () => null,
  ...over,
});
const AUDIT = method({ workflow: "expense-audit" });

describe("fileStoreFor", () => {
  it("reads a workflow's own file from the shared bucket, and every other from Pipelex", () => {
    const methods = [method(), AUDIT];
    expect(fileStoreFor("pipelex-storage://expense-audit/runs/a.png", methods)).toBeInstanceOf(
      WorkflowStorageClient,
    );
    expect(fileStoreFor("pipelex-storage://org_1/runs/a.png", methods)).toBe(PIPELEX);
    // A name that only starts like the workflow's is another directory.
    expect(fileStoreFor("pipelex-storage://expense-audit-2/a.png", methods)).toBe(PIPELEX);
  });

  it("never asks the Pipelex API in an app whose methods all run on Mistral", () => {
    expect(fileStoreFor("pipelex-storage://org_1/a.png", [AUDIT])).toBeInstanceOf(
      WorkflowStorageClient,
    );
    expect(fileStoreFor("pipelex-storage://org_1/a.png", [])).toBe(PIPELEX);
  });
});
