// A bridge client that sends a dropped read once more (issue #325): the drop rejects every waiting request, and a call that
// changes nothing can simply be asked again once the plugin is back. A write never is: it may have been done.

import { BridgeClient } from "./client.js";
import type { CommandName, CommandPayloads, CommandResult } from "./protocol.js";
import { BridgeError, type BridgeClientOptions } from "./types.js";

/** How long a dropped read waits for the plugin [inference: 5 s for the reconnect seen in issue #325's bridge.log, with margin]. */
const RECONNECT_MS = 15_000;

export class RetryingBridgeClient extends BridgeClient {
  private readonly retryable: (name: CommandName) => boolean;

  constructor(retryable: (name: CommandName) => boolean, options: BridgeClientOptions = {}) {
    super(options);
    this.retryable = retryable;
  }

  override async request<N extends CommandName>(name: N, payload: CommandPayloads[N], options: { timeoutMs?: number } = {}): Promise<CommandResult<N>> {
    try {
      return await super.request(name, payload, options);
    } catch (err) {
      if (!(err instanceof BridgeError) || err.code !== "disconnected" || !this.retryable(name)) throw err;
      try {
        await this.waitConnected(RECONNECT_MS);
      } catch {
        throw err; // the drop says more than "not connected"
      }
      return super.request(name, payload, options);
    }
  }
}
