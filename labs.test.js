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
        if (seen.size)
          assert.ok(
            path.some((node) => seen.has(node.label)),
            lab.title,
          );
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

const [race, hold, geo, matching, slots, saga] = require("./labs").slice(9);
const metrics = (lab, n, on, choice = 0) =>
  lab.run(n, on, { choice }).stats.map(([, value]) => value);
test("concurrent checkouts never oversell under the row lock", () => {
  for (let choice = 0; choice < 4; choice++)
    for (let n = 2; n <= 12; n++) {
      const [stock, confirmed, rejected, excess] = metrics(
        race,
        n,
        true,
        choice,
      );
      assert.equal(confirmed + rejected, n);
      assert.equal(confirmed, Math.min(n, stock));
      assert.equal(excess, 0);
      assert.equal(metrics(race, n, false, choice)[3], Math.max(n - stock, 0));
    }
});
test("expired holds cannot be sold again on a delayed callback", () => {
  for (let i = 0; i < 4; i++)
    for (let t = 0; t <= 15; t++)
      for (const on of [false, true]) {
        const [held, free, sold] = metrics(hold, t, on, i);
        assert.equal(held + free + sold, 1);
      }
  assert.deepEqual(metrics(hold, 9, true), [1, 0, 0, 0]);
  assert.deepEqual(metrics(hold, 10, true), [0, 1, 0, 0]);
  assert.deepEqual(metrics(hold, 12, true, 3), [0, 1, 0, 1]);
  assert.deepEqual(metrics(hold, 12, true, 1), [0, 0, 1, 0]);
});
test("distance search agrees with brute force near boundaries and at the centre", () => {
  for (const [x, y] of [
    [1, 99],
    [50, 50],
    [15, 45],
  ])
    for (const r of [2, 10, 30, 40]) {
      let count = 0;
      for (let a = 5; a < 100; a += 10)
        for (let b = 5; b < 100; b += 10)
          if (Math.hypot(a - x, b - y) <= r) count++;
      for (const on of [false, true]) {
        const result = geo.run(r, on, { x, y }).stats;
        assert.equal(result[2][1], String(count));
        assert.ok(+result[1][1] >= count);
      }
    }
  for (const choice of [1, 2])
    assert.equal(
      metrics(geo, 20, true, choice)[2],
      metrics(geo, 20, false, choice)[2],
    );
});
test("ranking respects eligibility, timeouts and exhaustion", () => {
  assert.equal(metrics(matching, 6, false)[3], "22 min");
  assert.equal(metrics(matching, 6, true)[3], "12 min");
  assert.equal(metrics(matching, 6, true, 1)[3], "22 min");
  assert.equal(metrics(matching, 3, true, 1)[3], "—");
  assert.equal(metrics(matching, 10, true, 2)[1], 0);
});
test("half-hour overlap conflicts but adjacent slots can coexist", () => {
  assert.equal(metrics(slots, 30, true)[2], 1);
  assert.equal(metrics(slots, 30, false)[3], "30 min");
  assert.equal(metrics(slots, 30, true, 1)[2], 2);
  assert.equal(metrics(slots, 60, true)[2], 2);
});
test("recovery reconciles charges, releases holds and preserves committed orders", () => {
  assert.deepEqual(metrics(saga, 5, false), [
    "Held",
    "Captured",
    "Free",
    "Stopped",
  ]);
  assert.deepEqual(metrics(saga, 4, true, 3), [
    "Held",
    "Unknown",
    "Free",
    "Stopped",
  ]);
  for (const failure of [0, 1, 2, 3, 4]) {
    const [stock, charge, slot, state] = metrics(saga, 5, true, failure);
    assert.equal(stock, "Free");
    assert.equal(slot, "Free");
    assert.equal(state, "Cancelled");
    assert.equal(
      charge,
      failure === 1 ? "—" : failure === 2 ? "Declined" : "Refunded",
    );
  }
  assert.deepEqual(metrics(saga, 5, true, 5), [
    "Sold",
    "Captured",
    "Booked",
    "Confirmed",
  ]);
});
