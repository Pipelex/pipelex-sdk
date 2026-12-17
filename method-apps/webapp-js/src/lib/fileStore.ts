import "server-only";
import type { PipelexApiClient } from "@pipelex/sdk";
import { getPipelexClient } from "@/lib/pipelexClient";
import { WorkflowStorageClient, isWorkflowFile } from "@/lib/workflowStorage";
import { METHODS, type RegisteredMethod } from "@/methods";

/**
 * The client that reads a stored file: the app's shared bucket for a file of
 * one of its Mistral workflows, the Pipelex API for every other
 * (`docs/mistral-workflows.md`, "Files"). The address says which, since a
 * workflow's files all sit under its name.
 *
 * An app whose methods all run on Mistral never asks the Pipelex API, so an
 * address outside its workflows names nothing there.
 */
export function fileStoreFor(
  uri: string,
  methods: readonly RegisteredMethod[] = METHODS,
): PipelexApiClient {
  const workflows = methods.flatMap((method) => method.workflow ?? []);
  const held = workflows.some((workflow) => isWorkflowFile(workflow, uri));
  const onMistralAlone = methods.length > 0 && workflows.length === methods.length;
  return held || onMistralAlone ? new WorkflowStorageClient(workflows) : getPipelexClient();
}
