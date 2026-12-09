import type { PipelexApiClient } from "../../src/client.js";

/**
 * `client`, as if its `/v1/version` handshake had already answered a bare `pipelex-api` runner, so
 * `execute()` posts to `/v1/execute` without asking the handshake first. A suite about what the
 * blocking execute sends or reads starts from here, and each spied fetch then sees only the
 * requests it is about; `tests/execute-target.test.ts` tests the handshake that decides it.
 */
export function asBareRunner<T extends PipelexApiClient>(client: T): T {
  (client as unknown as { lifecycleAvailable: boolean | undefined }).lifecycleAvailable = false;
  return client;
}
