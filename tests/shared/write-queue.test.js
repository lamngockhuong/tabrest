import { describe, expect, it } from "vitest";
import { createWriteQueue } from "../../src/shared/write-queue.js";

describe("createWriteQueue", () => {
  it("runs tasks one at a time, in order, and hands back their results", async () => {
    const queue = createWriteQueue();
    const log = [];
    const task = (name) => async () => {
      log.push(`${name} start`);
      await Promise.resolve();
      log.push(`${name} end`);
      return name;
    };

    expect(await Promise.all([queue.run(task("a")), queue.run(task("b"))])).toEqual(["a", "b"]);
    expect(log).toEqual(["a start", "a end", "b start", "b end"]);
  });

  it("a failed task rejects for its caller only", async () => {
    const queue = createWriteQueue();
    const failed = queue.run(() => Promise.reject(new Error("quota")));
    const next = queue.run(() => "ok");

    await expect(failed).rejects.toThrow("quota");
    expect(await next).toBe("ok");
    await expect(queue.settled()).resolves.toBeDefined();
  });
});
