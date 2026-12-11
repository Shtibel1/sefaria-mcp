import { describe, expect, it } from "vitest";
import { TtlCache } from "../src/lib/cache.js";

describe("TtlCache", () => {
  it("shares one promise between concurrent identical requests", async () => {
    const cache = new TtlCache<number>(1000);
    let calls = 0;
    const make = async () => ++calls;
    const [a, b] = await Promise.all([cache.getOrCreate("k", make), cache.getOrCreate("k", make)]);
    expect([a, b, calls]).toEqual([1, 1, 1]);
  });

  it("expires entries after the TTL", async () => {
    let t = 0;
    const cache = new TtlCache<number>(1000, 10, () => t);
    let calls = 0;
    const make = async () => ++calls;
    await cache.getOrCreate("k", make);
    t = 999;
    await cache.getOrCreate("k", make);
    t = 1000;
    await cache.getOrCreate("k", make);
    expect(calls).toBe(2);
  });

  it("never caches rejections", async () => {
    const cache = new TtlCache<number>(1000);
    await expect(cache.getOrCreate("k", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(cache.getOrCreate("k", async () => 7)).resolves.toBe(7);
  });

  it("evicts the oldest entry at capacity and is disabled by a zero TTL", async () => {
    const cache = new TtlCache<number>(1000, 2);
    await cache.getOrCreate("a", async () => 1);
    await cache.getOrCreate("b", async () => 2);
    await cache.getOrCreate("c", async () => 3);
    expect(cache.size).toBe(2);
    const off = new TtlCache<number>(0);
    let calls = 0;
    await off.getOrCreate("k", async () => ++calls);
    await off.getOrCreate("k", async () => ++calls);
    expect(calls).toBe(2);
  });
});
