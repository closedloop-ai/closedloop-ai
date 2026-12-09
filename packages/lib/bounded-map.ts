export class BoundedMap<K, V> extends Map<K, V> {
  private readonly maxEntries: number;

  /**
   * @param maxEntries hard ceiling on `size`. Rejected unless it is a safe
   * integer of at least 1: a fractional, non-finite, negative, zero, or
   * past-safe-range cap is a cap this class cannot honor, and silently coercing
   * one would leave a map that reads as bounded and is not. `NaN` is the reason
   * this is a throw rather than a clamp — every `size >= NaN` comparison is
   * false, so a coerced `NaN` cap grows without limit and looks healthy.
   */
  constructor(maxEntries: number) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError(
        `BoundedMap needs a safe integer cap of at least 1; got ${String(maxEntries)}`
      );
    }
    super();
    this.maxEntries = maxEntries;
  }

  override set(key: K, value: V): this {
    this.delete(key);
    if (this.size >= this.maxEntries) {
      const oldest = this.keys().next();
      if (!oldest.done) {
        this.delete(oldest.value);
      }
    }
    return super.set(key, value);
  }
}
