const test = require("node:test");
const assert = require("node:assert/strict");
const [
  queue,
  scale,
  retry,
  order,
  replica,
  shard,
  live,
  breaker,
  recovery,
] = require("./labs");
const values = (lab, n, on) => lab.run(n, on).stats.map(([, value]) => value);
test("queue preserves jobs through a worker outage and drains without negative counts", () => {
  let state = { seconds: 0, waiting: 0, done: 0 };
  for (const [rate, paused] of [
    [50, false],
    [50, true],
    [0, false],
    [0, false],
    [0, false],
    [0, false],
    [0, false],
  ]) {
    const next = queue.run(rate, paused, state).next;
    assert.equal(
      next.waiting + next.done,
      state.waiting + state.done + rate * 10,
    );
    assert.ok(next.waiting >= 0);
    if (paused) assert.equal(next.done, state.done);
    state = next;
  }
  assert.deepEqual(state, { seconds: 70, waiting: 0, done: 1000 });
});
test("worker cap prevents unbounded scaling", () => {
  assert.deepEqual(values(scale, 50, true), [4, "80/s", 0, "20s"]);
  assert.deepEqual(values(scale, 160, true), [6, "120/s", 1800, "Never"]);
});
test("failed jobs and duplicate checkouts", () => {
  assert.deepEqual(values(retry, 10, true), [90, 140, 0, 10]);
  assert.deepEqual(values(order, 4, true), [4, 1, 3, 0]);
  assert.equal(values(order, 4, false)[3], 3);
});
test("replica lag and uneven writes", () => {
  assert.equal(values(replica, 2, false)[3], "Yes");
  assert.equal(values(replica, 3, false)[3], "No");
  assert.equal(values(shard, 80, false)[3], "120/s");
  assert.equal(values(shard, 80, true)[3], "0/s");
});
test("gateway fanout, dependency outage and recovery", () => {
  assert.equal(values(live, 200, false)[3], 100);
  assert.equal(values(live, 200, true)[3], 0);
  assert.equal(values(breaker, 80, false)[1], 64);
  assert.equal(values(breaker, 80, true)[1], 0);
  assert.deepEqual(values(recovery, 10, true), ["1m", 10, "20m", "Both"]);
});
test("every lab starts with the Pitlane request path and branches stay connected", () => {
  for (const lab of require("./labs"))
    for (const on of [false, true]) {
      const { paths } = lab.run(lab.control[4], on, {
        waiting: 0,
        seconds: 0,
        done: 0,
      });
      assert.equal(paths[0][1].label, "Caddy");
      assert.match(paths[0][2].label, /^Go /);
      const seen = new Set();
      for (const path of paths) {
        if (seen.size) assert.ok(seen.has(path[0].label), lab.title);
        for (const n of path) seen.add(n.label);
      }
    }
});
test("background work starts from committed rows and uses separate queues", () => {
  const labels = (lab) =>
    lab
      .run(lab.control[4], true, { waiting: 0, seconds: 0, done: 0 })
      .paths[1].map((n) => n.label);
  assert.deepEqual(labels(queue), [
    "Postgres",
    "Publisher",
    "SNS",
    "SQS",
    "Paused",
    "SES",
  ]);
  assert.deepEqual(labels(retry), [
    "Postgres",
    "Publisher",
    "Media SQS",
    "Media worker",
    "S3",
  ]);
});
