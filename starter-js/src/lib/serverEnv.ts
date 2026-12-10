import type { ClassifyEnv } from "@/lib/errors";

/**
 * Read the env facts `classifyPipelineError` needs. Server-only (reads
 * `process.env`) — shared by every server helper that classifies an error, so
 * none can drift on how classification sees the environment.
 */
export function readClassifyEnv(): ClassifyEnv {
  return { apiUrl: process.env.PIPELEX_BASE_URL, hasApiKey: Boolean(process.env.PIPELEX_API_KEY) };
}
