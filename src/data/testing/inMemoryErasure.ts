/**
 * A device's erasure mark (#185), in memory, for tests. The app's is
 * `DexieErasureMark`, in the account's database.
 */

import type { ErasureMark } from '../erasure';

export class InMemoryErasureMark implements ErasureMark {
  /** Set to make `load()` reject, as storage that refuses a read does. */
  failLoad = false;

  /** `since`: when this device's data began; 0 for a database from before #185. */
  constructor(public since = 0) {}

  async load(): Promise<number> {
    if (this.failLoad) throw new Error('storage refused');
    return this.since;
  }

  async save(at: number): Promise<void> {
    this.since = at;
  }
}
