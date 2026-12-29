// Each lab supplies a control, four measurements and paths for the shared renderer.
// Nodes at the same column use row -1, 0 or 1. Repeated labels join paths.
const good = "var(--green)",
  bad = "var(--red)";
const N = (column, label, icon, row = 0, tone = "blue") => ({
  column,
  label,
  icon,
  row,
  tone,
});

function request(actor = "Driver", row = 0, server = "Go API", tone = "blue") {
  return [
    N(0, actor, actor === "Technician" ? "car" : "users", row, tone),
    N(1, "Caddy", "route", row, tone),
    N(2, server, "server", row, tone),
  ];
}
// The synchronous request finishes after commit. A separate worker reads due rows.
function commit(actor, action, active = true) {
  const tone = active ? "blue" : "gray";
  const pg = N(3, "Postgres", "database", -0.8, tone);
  return {
    pg,
    main: [
      ...request(actor, -0.8, "Go API", tone),
      pg,
      N(4, action, "check", -0.8, active ? "green" : "gray"),
    ],
  };
}
function mail(rate, label, processing) {
  const { pg, main } = commit("Driver", "Booked", rate > 0);
  const tone = rate ? "purple" : "gray";
  return [
    main,
    [
      pg,
      N(4, "Publisher", "workflow", 0.8, tone),
      N(3, "SNS", "network", 0.8, tone),
      N(2, "SQS", "layers", 0.8, "purple"),
      N(1, label, "cpu", 0.8, processing ? "purple" : "gray"),
      N(0, "SES", "cloud", 0.8, processing ? "green" : "gray"),
    ],
  ];
}
const labs = [
  {
    title: "Message queues",
    placement:
      "Current design · Caddy routes a booking to Go on EC2. PostgreSQL saves the booking and the notification together. The notification worker publishes due rows to SNS. SQS buffers them until the worker sends email through SES.",
    headline: "A booking can finish before its email",
    intro:
      "A burst of bookings creates confirmation jobs. Change the arrival rate, then advance time. Set arrivals to zero to drain the queue.",
    control: ["Jobs per second", 0, 100, 5, 50],
    option: "Pause worker",
    timed: true,
    note: "Save the booking and an outgoing event in one database transaction. A publisher sends that event to SQS. This transactional outbox lets the booking survive a mail outage. Show the customer a confirmed booking and track email delivery separately.",
    math: "Start with an empty queue. Each step adds ten seconds of arrivals. One worker handles up to 20 jobs/s. Changing the controls previews the next step. Reset clears the history.",
    run(rate, paused, state) {
      const capacity = paused ? 0 : 20,
        total = state.waiting + 10 * rate,
        done = Math.min(total, capacity * 10),
        waiting = total - done;

      return {
        comparison: [state.waiting, waiting, "After 10s"],
        next: { waiting, seconds: state.seconds + 10, done: state.done + done },
        stats: [
          ["Elapsed", state.seconds + "s"],
          ["Waiting now", state.waiting, state.waiting ? bad : good],
          ["Sent so far", state.done, good],
          ["Next backlog", waiting],
        ],
        result:
          "In 10 seconds, " +
          done +
          " emails will go out and " +
          waiting +
          " jobs will remain.",
        paths: mail(rate, paused ? "Paused" : "Mail worker", done > 0),
      };
    },
  },
  {
    title: "Worker scaling",
    placement:
      "Proposed scale-out · Keep the booking path on EC2. Add consumers to the notification queue after SNS. Pitlane currently runs a notification worker with separate publishing and polling loops. The experiment scales only the polling side.",
    headline: "How many workers should wake up?",
    intro:
      "A backlog of 600 notifications is waiting. Try scaling out to clear it in 30 seconds while new jobs keep arriving.",
    control: ["New jobs/s", 0, 160, 10, 50],
    option: "Scale automatically",
    note: "Scale on queued work per worker and watch the age of the oldest message. Limit concurrency to what the mail provider can handle. Use a cooldown before scaling down so brief dips don’t cause repeated restarts.",
    math: "One worker handles 20 jobs/s. Target capacity equals incoming work plus 600 ÷ 30. Round up to whole workers, capped at six. Startup takes no time here. In practice, account for warm-up and in-flight work.",
    run(rate, on) {
      const workers = on ? Math.min(6, Math.ceil((rate + 20) / 20)) : 1,
        capacity = workers * 20,
        left = Math.max(0, 600 + (rate - capacity) * 30);
      return {
        comparison: [600, left, "After 30s"],
        stats: [
          ["Workers", workers],
          ["Capacity", capacity + "/s"],
          ["After 30s", left, left ? bad : good],
          [
            "Drain time",
            capacity > rate
              ? Math.ceil(600 / (capacity - rate)) + "s"
              : "Never",
          ],
        ],
        result: left
          ? "The backlog misses the 30-second target."
          : "The workers clear the backlog within 30 seconds.",
        paths: mail(
          rate,
          workers === 1 ? "1 worker" : workers + " workers",
          true,
        ),
      };
    },
  },
  {
    title: "Retries & DLQ",
    enabled: true,
    placement:
      "Current design · Go accepts the photo and stages it in PostgreSQL. The media worker publishes a file ID directly to SQS. Its consumer handles S3 storage independently of the customer’s request. Switch off the DLQ to simulate repeated failures.",
    headline: "One bad job keeps coming back",
    intro:
      "Some workshop photos repeatedly fail to upload to S3. Compare the work spent retrying them with the cost of isolating them for investigation.",
    control: ["Failures per 100", 1, 50, 1, 10],
    option: "Use dead-letter queue",
    note: "The media worker reads the file from PostgreSQL and uploads encrypted bytes to S3. On failure it records a later retry time. After five failed uploads it sends the file ID to a dead-letter queue (DLQ). Inspect the cause before replaying. SQS also has a separate redrive policy for unacknowledged messages.",
    math: "Successful uploads take one attempt. Compare Pitlane’s five-attempt application limit with ten attempts in a hypothetical observation window without isolation. The model excludes transport failures.",
    run(n, on) {
      const { pg, main } = commit("Workshop", "Accepted");
      const worker = N(2, "Media worker", "cpu", 0.8, "purple");
      return {
        stats: [
          ["Processed", 100 - n, good],
          ["Attempts", 100 - n + n * (on ? 5 : 10)],
          ["Still retrying", on ? 0 : n],
          ["In DLQ", on ? n : 0],
        ],
        result: on
          ? 5 * n + " wasted attempts avoided. The photos still need review."
          : n + " failed jobs keep competing with valid uploads.",
        paths: [
          main,
          [
            pg,
            N(4, "Publisher", "workflow", 0.8, "purple"),
            N(3, "Media SQS", "layers", 0.8, "purple"),
            worker,
            N(1, "S3", "hard-drive", 0.8, "green"),
          ],
          [worker, N(1, on ? "Media DLQ" : "Retry", "layers", 0, "red")],
        ],
      };
    },
  },
  {
    title: "Idempotency",
    placement:
      "Proposed checkout guard · Apply the purchase key in Go and enforce uniqueness in the same PostgreSQL transaction as the order and tyre stock update. This decision happens before notification work is queued.",
    headline: "A timeout shouldn’t sell the same tyre twice",
    intro:
      "A buyer retries checkout after losing the response. Send the same purchase several times and compare the number of orders.",
    control: ["Attempts", 2, 10, 1, 4],
    option: "Reuse purchase key",
    note: "Send a stable key per purchase. In one transaction, enforce uniqueness per buyer, reserve stock only if enough remains and store the result. Return that result on retry. Reject reuse with a different cart. Use a stable key at the payment provider too.",
    math: "Every attempt reaches the server. There is enough inventory for all attempts. A unique key prevents duplicate effects even if a message is delivered more than once. A different buyer competing for the final tyre still needs an atomic stock check.",
    run(n, on) {
      const orders = on ? 1 : n;
      return {
        stats: [
          ["Attempts", n],
          ["Orders", orders],
          ["Replays", n - orders],
          ["Extra orders", orders - 1, orders > 1 ? bad : good],
        ],
        result: on
          ? "All attempts return the original order."
          : "One buyer accidentally creates " + orders + " orders.",
        paths: [
          [
            ...request("Buyer"),
            ...(on ? [N(3, "Unique key", "shield-check", 0, "purple")] : []),
            N(
              4,
              orders === 1 ? "1 order" : orders + " orders",
              "database",
              0,
              on ? "green" : "red",
            ),
          ],
        ],
      };
    },
  },
  {
    title: "Read replicas",
    placement:
      "Proposed read path · Go writes the booking to the PostgreSQL primary, which replicates changes to a second database. The final read can use either database. Staging has one PostgreSQL instance.",
    headline: "Where did my new booking go?",
    intro:
      "A driver opens the order page two seconds after booking. Move the replication delay past two seconds, then route the buyer to the primary.",
    control: ["Replica lag (s)", 0, 10, 1, 5],
    option: "Read from primary",
    note: "Read replicas can take pressure off the primary for browsing. After a write, read from the primary or wait for a replica that has caught up. Keep the stock reservation on the writer. Replicas also copy accidental deletes, so keep separate backups.",
    math: "The primary commits at second zero. The replica applies the change after the selected lag. This experiment models one read at second two, with no network latency.",
    run(lag, on) {
      const stale = !on && lag > 2,
        primary = N(3, "Primary", "database", -1, "green"),
        replica = N(4, "Replica", "database", 1, lag > 2 ? "red" : "green");
      return {
        stats: [
          ["Write", "0s"],
          ["Read", "2s"],
          ["Replica ready", lag + "s"],
          ["Order visible", stale ? "No" : "Yes", stale ? bad : good],
        ],
        result: stale
          ? "The booking exists, but the replica has not applied it yet."
          : "The buyer sees the confirmed booking.",
        paths: [
          [...request(), primary, replica],
          [
            ...request(),
            on ? primary : replica,
            N(
              5,
              stale ? "Missing" : "Confirmed",
              stale ? "activity" : "check",
              on ? -1 : 1,
              stale ? "red" : "green",
            ),
          ],
        ],
      };
    },
  },
  {
    title: "Partitioning",
    placement:
      "Proposed write path · After Caddy sends a shop update to Go, the API chooses a PostgreSQL shard by city or shop ID. This would replace today’s single database write target.",
    headline: "One busy city fills a shard",
    intro:
      "Three database shards share 300 workshop updates per second. Increase the busiest city’s share and try distributing shops by ID.",
    control: ["Busy city (%)", 34, 100, 1, 80],
    option: "Hash by shop ID",
    note: "Keeping a city together makes local searches cheap, but demand can be uneven. Hashing shop IDs spreads independent writes. A nearby search may then need several shards or a separate geographic index. A single popular shop can still be hot.",
    math: "Each shard accepts 120 writes/s. The two quieter cities split the remainder. Hashing is idealised as perfectly even across many shops. Try indexing and query tuning before accepting the operational cost of sharding.",
    run(p, on) {
      const a = on ? 100 : p * 3,
        b = Math.floor((300 - a) / 2),
        rates = [a, b, 300 - a - b],
        lost = Math.max(0, a - 120);
      return {
        stats: [
          ...rates.map((r, i) => [
            "Shard " + (i + 1),
            r + "/s",
            r > 120 ? bad : good,
          ]),
          ["Rejected", lost + "/s"],
        ],
        result: lost
          ? "A hot shard rejects writes while others have spare capacity."
          : "All three shards stay within their write budgets.",
        paths: rates.map((r, i) => [
          ...request("Shop"),
          N(3, on ? "Hash" : "City", "network"),
          N(
            4,
            "Shard " + (i + 1),
            "database",
            i - 1,
            r > 120 ? "red" : r ? "green" : "gray",
          ),
        ]),
      };
    },
  },
  {
    title: "Live tracking",
    placement:
      "Proposed relay · Caddy forwards WebSockets to Go. Today a single Go process keeps live points in memory. With multiple servers, the same process can serve local viewers directly and relay updates to another process through pub/sub.",
    headline: "The driver and mechanic connect to different servers",
    intro:
      "Each active job has one technician and one viewer. Half the viewers connect to another gateway. Turn on shared messaging to reach them.",
    control: ["Active jobs", 10, 400, 10, 200],
    option: "Relay across gateways",
    note: "WebSockets keep a connection open, but a gateway can only send directly to its own clients. Publish updates by job ID, authorise each subscription and discard stale sequence numbers. After a disconnect, reload the latest position before resuming live updates.",
    math: "Each technician sends one position every five seconds. Half the viewers are local. A shared pub/sub relay forwards updates to the other gateway. This assumes reliable connections and excludes reconnects and storage.",
    run(n, on) {
      const a = N(2, "Go · WS A", "server"),
        remote = on ? "blue" : "gray";
      return {
        stats: [
          ["GPS events", n / 5 + "/s"],
          ["Local viewers", n / 2],
          ["Remote reached", on ? n / 2 : 0],
          ["Missing", on ? 0 : n / 2, on ? good : bad],
        ],
        result: on
          ? "Both gateways can deliver the latest position."
          : "Half the viewers miss live updates.",
        paths: [
          [
            ...request("Technician").slice(0, 2),
            a,
            N(3, "Local", "users", -1, "green"),
          ],
          [
            a,
            N(3, "Pub/sub", "workflow", 1, remote),
            N(4, "Go · WS B", "server", 1, remote),
            N(5, "Remote", "users", 1, on ? "green" : "gray"),
          ],
        ],
      };
    },
  },
  {
    title: "Circuit breaker",
    placement:
      "Proposed circuit breaker · When routing is configured, Go can call OSRM before broadcasting an eligible GPS point. Pitlane already limits the lookup to 800 ms. The proposed breaker skips the call during an outage, leaving live tracking available.",
    headline: "A slow route lookup delays live GPS",
    intro:
      "The technician sends a location update, but route calculation times out. Open the circuit to deliver GPS without waiting for a route.",
    control: ["Lookups/s", 10, 200, 10, 80],
    option: "Open circuit",
    note: "Give optional dependencies short deadlines. After repeated failures, open the circuit and skip calls. Allow a few probes later to test recovery. Clearly mark the ETA as unavailable. Never silently skip a required payment or inventory check.",
    math: "Assume eligible GPS updates all reach the router and every lookup times out after 800 ms. Concurrent lookups equal the arrival rate times 0.8 seconds. The open circuit is measured before recovery probes.",
    run(n, on) {
      return {
        stats: [
          ["ETA calls", on ? 0 : n + "/s"],
          ["Slots needed", on ? 0 : Math.round(n * 0.8)],
          ["Added wait", on ? "0s" : "800ms"],
          ["Live ETAs", 0],
        ],
        result: on
          ? "The viewer gets the point without a route lookup."
          : "Each viewer waits up to 800 ms longer for GPS.",
        paths: [
          [
            ...request("Technician", 0, "Go · WS"),
            N(3, on ? "Open" : "Closed", "shield-check", -1, "purple"),
            N(4, "OSRM", "cloud", -1, on ? "gray" : "red"),
          ],
          [
            N(2, "Go · WS", "server"),
            N(3, "GPS point", "route", 1, "green"),
            N(4, "Viewer", "users", 1, "green"),
          ],
        ],
      };
    },
  },
  {
    title: "Disaster recovery",
    placement:
      "Proposed recovery drill · Orders are committed in PostgreSQL. The backup branch follows a backup made before the incident into an isolated restore. Recovery happens outside the customer request. These recovery targets are illustrative.",
    headline: "Can we restore yesterday’s orders?",
    intro:
      "A bad migration deletes orders. The last snapshot is 60 minutes old. Compare restoring that snapshot with replaying archived database logs.",
    control: ["Orders/min", 1, 50, 1, 10],
    option: "Replay archived logs",
    note: "Recovery point objective (RPO) limits acceptable data loss. Recovery time objective (RTO) limits downtime. Restore into isolation, verify booking and payment records and rehearse cutover. Protect backups separately from the live database.",
    math: "Assume a consistent snapshot, continuous write-ahead logs available until one minute before the incident and a 15-minute restore. Replay adds five minutes. The targets are five minutes of data loss and 30 minutes of downtime. These are hypothetical drill values.",
    run(n, on) {
      const gap = on ? 1 : 60;
      const { pg, main } = commit("Buyer", "Order saved");
      return {
        stats: [
          ["Data gap", gap + "m"],
          ["Orders at risk", gap * n, bad],
          ["Downtime", on ? "20m" : "15m"],
          ["Targets met", on ? "Both" : "RTO only"],
        ],
        result: on
          ? "Five extra minutes of replay recover " + 59 * n + " more orders."
          : "The snapshot meets the time target but misses the data target.",
        paths: [
          main,
          [
            pg,
            N(4, "Snapshot", "hard-drive", 0.8, "purple"),
            ...(on ? [N(3, "Log replay", "layers", 0.8, "purple")] : []),
            N(2, "Restore", "database", 0.8, "purple"),
            N(1, "Verify", "check", 0.8, "green"),
          ],
        ],
      };
    },
  },
];

// Marketplace experiments share the Go entry path and the diagram renderer.
const pgNode = (name = "Postgres") => N(3, name, "database", 0, "purple");
const statusNode = (col, label, ok, row = 0) =>
  N(col, label, ok ? "check" : "activity", row, ok ? "green" : "red");
const counts = (n) => n.toLocaleString("en-US");
function contention(demand, capacity, locked) {
  const confirmed = locked ? Math.min(capacity, demand) : demand;
  return {
    confirmed,
    rejected: demand - confirmed,
    excess: Math.max(0, confirmed - capacity),
  };
}

// One shop at the centre of each grid cell. Count exact circle hits by row
// so a million-shop example does not allocate a million browser objects.
function nearby(side, radius, cx, cy, indexed) {
  const pitch = 100 / side;
  const span = (c, r) =>
    Math.max(
      0,
      Math.min(side - 1, Math.floor((c + r) / pitch - 0.5 + 1e-9)) -
        Math.max(0, Math.ceil((c - r) / pitch - 0.5 - 1e-9)) +
        1,
    );
  const total = side * side;
  let matches = 0;
  for (let y = 0; y < side; y++) {
    const dy = (y + 0.5) * pitch - cy;
    if (Math.abs(dy) <= radius + 1e-9)
      matches += span(cx, Math.sqrt(Math.max(0, radius ** 2 - dy ** 2)));
  }
  return {
    total,
    checked: indexed ? span(cx, radius) * span(cy, radius) : total,
    matches,
  };
}
labs.push(
  {
    title: "Stock races",
    headline: "Two buyers, one last tyre",
    placement:
      "Current safeguard · Caddy forwards checkout to Go. Inside a PostgreSQL transaction, Pitlane checks available stock and locks the product row with FOR UPDATE. Switch the lock off to model a stale read.",
    intro:
      "Several buyers each want one tyre from the same listing. Change the stock and compare what happens when every checkout reads the same snapshot.",
    control: ["Concurrent buyers", 2, 12, 1, 4],
    choice: ["Tyres in stock", "1", "2", "4", "8"],
    option: "Lock and recheck",
    enabled: true,
    note: "A lock makes later transactions wait and check the latest stock before accepting an order. Keep the transaction short. Independent buyers need this check even when every request has its own idempotency key.",
    math: "In the unsafe example, all buyers see positive stock before any update commits. In the protected case the first buyers reserve one tyre each. The remaining buyers must refresh. This experiment ignores price and listing revisions.",
    run(n, on, { choice = 0 } = {}) {
      const stock = [1, 2, 4, 8][choice],
        { confirmed, rejected, excess } = contention(n, stock, on);
      const pg = pgNode(on ? "Row lock" : "Stale read");
      return {
        paths: [
          [...request("Buyers"), pg, statusNode(4, "Orders", true, -1)],
          [
            pg,
            N(
              4,
              excess ? "Oversold" : "Refresh",
              "activity",
              1,
              excess ? "red" : rejected ? "purple" : "gray",
            ),
          ],
        ],
        stats: [
          ["Stock", stock],
          ["Confirmed", confirmed],
          ["Retry", rejected],
          ["Oversold", excess, excess ? bad : good],
        ],
        cards: Array.from({ length: n }, (_, i) => [
          "Buyer " + (i + 1),
          i < stock ? "Confirmed" : on ? "Refresh" : "Oversold",
          i < stock ? "ok" : on ? "wait" : "fail",
        ]),
        result: excess
          ? excess + " orders have no tyre to fulfil."
          : rejected
            ? "The last tyre goes to one buyer. Later requests see the updated stock."
            : "Every buyer gets a tyre.",
      };
    },
  },
  {
    title: "Inventory holds",
    headline: "What if a buyer walks away?",
    placement:
      "Proposed checkout hold · Go would reserve the last tyre in PostgreSQL for ten minutes. A payment callback and an expiry worker would compete to change the same hold.",
    intro:
      "Move the clock forward. A successful payment arrives at minute six, a decline releases the tyre, and a late payment requires reconciliation.",
    control: ["Elapsed minutes", 0, 15, 1, 8],
    choice: [
      "Payment event",
      "No response",
      "Paid at 6 min",
      "Declined at 6 min",
      "Paid at 12 min",
    ],
    option: "Expire at 10 min",
    enabled: true,
    note: "Use one conditional update to move a pending hold to sold, released or expired. A delayed callback must never sell released stock. Check the payment reference and reconcile or refund a late charge. An expiry worker must be safe to retry.",
    math: "One tyre is held at minute zero. An on-time event resolves at minute six. If expiry is active it wins at minute ten. The clock can be rewound to inspect any point. A pending hold without expiry can block other buyers indefinitely.",
    run(t, on, { choice = 0 } = {}) {
      const declined = choice === 2 && t >= 6,
        early = choice === 1 && t >= 6,
        late = choice === 3 && t >= 12;
      const expired = on && t >= 10 && !declined && !early,
        sold = early || (late && !expired),
        released = expired || declined,
        held = !sold && !released;
      const entry = request("Buyer"),
        pg = pgNode("Stock hold"),
        state = sold
          ? "Sold"
          : declined
            ? "Released"
            : expired
              ? "Expired"
              : "Held";
      return {
        paths: [
          [...entry, pg, N(4, state, "layers", -1, held ? "purple" : "green")],
          [
            N(
              0,
              "Callback",
              "cloud",
              -1,
              late || early || declined ? "purple" : "gray",
            ),
            entry[1],
            entry[2],
          ],
          [
            N(
              4,
              "Expiry job",
              "cpu",
              1,
              on && !early && !declined ? "purple" : "gray",
            ),
            pg,
          ],
        ],
        stats: [
          ["Held", +held],
          ["Available", +released],
          ["Sold", +sold],
          ["Review", +(late && expired), late && expired ? bad : good],
        ],
        cards: [
          ["0 min", "Reserved", "ok"],
          [
            "6 min",
            t < 6
              ? "Waiting"
              : early
                ? "Paid"
                : declined
                  ? "Declined"
                  : "No reply",
            early ? "ok" : "wait",
          ],
          [
            "10 min",
            expired
              ? "Expired"
              : !on
                ? "No expiry"
                : early || declined
                  ? "Resolved"
                  : "Waiting",
            expired ? "ok" : "wait",
          ],
          [
            "12 min",
            late ? (expired ? "Reconcile" : "Paid") : "—",
            late && expired ? "fail" : late ? "ok" : "wait",
          ],
        ],
        result:
          late && expired
            ? "The tyre was released before the charge arrived. Reconcile the payment."
            : sold
              ? "Payment converted the hold into a sale."
              : released
                ? "The tyre is available to another buyer."
                : on
                  ? "The hold expires in " + (10 - t) + " minutes."
                  : "Without an expiry, an abandoned hold can block the last tyre.",
      };
    },
  },
  {
    title: "Spatial indexing",
    headline: "Find the shops inside the radius",
    placement:
      "Current search path · Go sends the driver’s position and radius to PostGIS. Pitlane has a GiST index on workshop locations. ST_DWithin checks distance alongside the other eligibility filters.",
    intro:
      "Move the driver on the map and change the search radius. Compare a full scan with a spatial index. Both must return the same neighbours.",
    control: ["Radius (km)", 2, 40, 1, 15],
    choice: ["Shops", "100", "10,000", "1,000,000"],
    option: "Use spatial index",
    enabled: true,
    map: true,
    note: "A spatial index narrows the candidate set. The exact distance check removes shops inside the square but outside the circle. Pitlane also checks the shop’s service radius for on-site work. Straight-line distance does not predict driving time.",
    math: "Synthetic shops form a grid across a 100 km square. The square around the driver approximates an index filter. Counts use every grid point, while the drawing samples dense grids. These are distance checks in a model, not measured PostGIS timings.",
    run(r, on, { choice = 0, x = 50, y = 50 } = {}) {
      const side = [10, 100, 1000][choice],
        { total, checked, matches } = nearby(side, r, x, y, on);
      return {
        paths: [
          [
            ...request(),
            pgNode("PostGIS"),
            N(4, on ? "GiST" : "Full scan", "layers", 0, "purple"),
            N(5, "Distance", "route", 0, "green"),
          ],
        ],
        stats: [
          ["Shops", counts(total)],
          ["Checked", counts(checked)],
          ["In radius", counts(matches), good],
          ["Skipped", counts(total - checked)],
        ],
        map: { x, y, r, side, on },
        result: on
          ? counts(total - checked) +
            " shops skipped before the exact distance check."
          : "Every shop requires a distance check.",
      };
    },
  },
  {
    title: "Provider matching",
    headline: "Who can reach the driver first?",
    placement:
      "Proposed ranking · After PostGIS filters nearby workshops, Go would rank eligible mechanics. A dispatch offer must still be accepted and availability rechecked before assignment.",
    intro:
      "Find a mobile tyre mechanic. Compare nearest-first dispatch with ETA ranking, then simulate the first candidate timing out.",
    control: ["Radius (km)", 1, 10, 1, 6],
    choice: [
      "Dispatch event",
      "All respond",
      "First offer times out",
      "All providers busy",
    ],
    option: "Rank by ETA",
    note: "Keep eligibility separate from scoring. A nearby shop may have no free mechanic or may not travel far enough. Expire an unanswered offer before sending another, and conditionally claim the job to avoid two assignments.",
    math: "The five simulated providers offer tyre care. Filter by search radius, service coverage and availability. Sort by distance or fixed arrival estimates, using distance to break ties. A timeout removes one candidate. The estimates are illustrative.",
    run(r, on, { choice = 0 } = {}) {
      const shops = [
        ["A", 1, 5, 4, true],
        ["B", 2, 8, 22, false],
        ["C", 3, 2, 8, false],
        ["D", 4, 6, 12, false],
        ["E", 7, 10, 16, false],
      ].map(([name, km, range, eta, busy]) => ({
        name,
        km,
        eta,
        reason:
          km > r
            ? "Outside radius"
            : km > range
              ? "No coverage"
              : busy || choice === 2
                ? "Busy"
                : "",
      }));
      const eligible = shops
        .filter((p) => !p.reason)
        .sort((a, b) => (on ? a.eta - b.eta || a.km - b.km : a.km - b.km));
      const timeout = choice === 1 ? eligible[0] : null,
        selected = eligible[timeout ? 1 : 0],
        match = N(4, on ? "ETA rank" : "Nearest", "network");
      return {
        paths: [
          [
            ...request(),
            pgNode("PostGIS"),
            match,
            statusNode(
              5,
              selected ? "Shop " + selected.name : "No match",
              !!selected,
            ),
          ],
        ],
        stats: [
          ["In range", shops.filter((p) => p.km <= r).length],
          ["Eligible", eligible.length],
          ["Timeouts", +!!timeout],
          ["ETA", selected ? selected.eta + " min" : "—"],
        ],
        cards: shops.map((p) => [
          "Shop " + p.name + " · " + p.km + " km",
          p.reason ||
            (p === timeout
              ? "Timed out"
              : (p === selected ? "Offer · " : "") + p.eta + " min"),
          p === selected ? "ok" : p === timeout ? "fail" : "wait",
        ]),
        result: selected
          ? "Offer the job to shop " +
            selected.name +
            " with an estimated arrival in " +
            selected.eta +
            " minutes."
          : "No candidate remains. Offer a wider search or schedule for later.",
      };
    },
  },
  {
    title: "Slot concurrency",
    headline: "Can both drivers book the same bay?",
    placement:
      "Current safeguard · Go locks the workshop schedule in PostgreSQL and checks capacity again. Overlapping appointments consume capacity in every half-hour block they touch.",
    intro:
      "Two drivers request an hour of fitting time. Slide the second appointment across the first, then add a second bay.",
    control: ["Start offset (min)", 0, 90, 30, 30],
    choice: ["Workshop capacity", "1 bay", "2 bays"],
    option: "Lock and recheck",
    enabled: true,
    note: "An overlap can happen even when start times differ. Pitlane checks every occupied block inside the booking transaction. An independent mechanic also needs a free personal calendar across workshops.",
    math: "Driver A books 10:00–11:00. Driver B starts zero to 90 minutes later. Both sessions last an hour. Intervals sharing just an endpoint can coexist. With locking disabled, both requests act on an empty schedule.",
    run(offset, on, { choice = 0 } = {}) {
      const overlap = Math.max(0, 60 - offset),
        conflict = overlap > 0 && !choice,
        deny = conflict && on,
        excess = conflict && !on;
      const pg = pgNode(on ? "Schedule lock" : "Snapshot");
      return {
        paths: [
          [...request("Drivers"), pg, statusNode(4, "A booked", true, -1)],
          [
            pg,
            statusNode(
              4,
              deny ? "B retry" : excess ? "Conflict" : "B booked",
              !conflict,
              1,
            ),
          ],
        ],
        stats: [
          ["Bays", choice + 1],
          ["Overlap", overlap + " min"],
          ["Booked", deny ? 1 : 2],
          [
            "Overbooked",
            excess ? overlap + " min" : "0 min",
            excess ? bad : good,
          ],
        ],
        cards: Array.from({ length: 5 }, (_, i) => {
          const a = i < 2,
            b = i >= offset / 30 && i < offset / 30 + 2;
          return [
            "1" + Math.floor(i / 2) + ":" + (i % 2 ? "30" : "00"),
            [a ? "A" : "", b ? (deny ? "B retry" : "B") : ""]
              .filter(Boolean)
              .join(" + ") || "Free",
            a && b && conflict ? (excess ? "fail" : "wait") : "ok",
          ];
        }),
        result: deny
          ? "Driver B must pick another time. Try an offset of 60 minutes."
          : excess
            ? "Two drivers expect the same bay for " + overlap + " minutes."
            : "Both appointments fit within capacity.",
      };
    },
  },
  {
    title: "Payment saga",
    headline: "Payment succeeded. Fitting failed.",
    placement:
      "Proposed orchestration · A Go coordinator would record each checkout step in PostgreSQL. It would call the payment provider separately and publish a confirmation through Pitlane’s notification outbox only after success.",
    intro:
      "Choose a failure and move through the checkout. Compare stopping on error with compensating completed steps in reverse order.",
    control: ["Step", 1, 5, 1, 5],
    choice: [
      "Failure point",
      "Fitting unavailable",
      "Stock unavailable",
      "Payment declined",
      "Payment response lost",
      "Confirmation failed",
      "No failure",
    ],
    option: "Run recovery",
    enabled: true,
    note: "A saga records progress across systems that cannot share one transaction. Use stable operation IDs, reconcile an uncertain charge before retrying and track failed refunds for review. A notification delivery failure after commit should retry independently.",
    math: "Steps are stock, charge, fitting, order commit and recovery. The simulation assumes successful compensation. A lost response represents a captured payment discovered by reconciliation. A failed commit is known to have rolled back. A refund is modelled as completed instantly.",
    run(t, on, { choice = 0 } = {}) {
      const failure = [3, 1, 2, 2, 4, 6][choice],
        failed = t >= failure,
        recover = failed && on && t === 5,
        unknown = choice === 3 && failed;
      const confirmed = t >= 4 && !failed,
        stock = failure > 1,
        charged = t >= 2 && (failure > 2 || unknown),
        slot = t >= 3 && failure > 3;
      const payment = charged
        ? recover
          ? "Refunded"
          : unknown
            ? "Unknown"
            : "Captured"
        : failed && choice === 2
          ? "Declined"
          : "—";
      const entry = request("Buyer"),
        pg = pgNode("Saga log"),
        gateway = N(
          3,
          "Payment",
          "cloud",
          -1,
          t < 2 || !stock
            ? "gray"
            : payment === "Unknown" || payment === "Declined"
              ? "red"
              : "purple",
        );
      const stages = ["Stock", "Charge", "Fitting", "Commit", "Recovery"];
      return {
        paths: [
          [...entry, pg],
          [entry[2], gateway],
          [
            pg,
            N(
              4,
              "Fitting",
              "book-open",
              0,
              t < 3 || failure < 3 ? "gray" : failure === 3 ? "red" : "purple",
            ),
          ],
          [
            pg,
            N(
              4,
              confirmed ? "Outbox" : "Recovery",
              "workflow",
              1,
              confirmed || recover ? "green" : failed ? "red" : "gray",
            ),
          ],
        ],
        stats: [
          ["Stock", !stock || recover ? "Free" : confirmed ? "Sold" : "Held"],
          ["Payment", payment],
          ["Slot", slot && !recover ? "Booked" : "Free"],
          [
            "Order",
            confirmed
              ? "Confirmed"
              : recover
                ? "Cancelled"
                : failed
                  ? "Stopped"
                  : "Pending",
          ],
        ],
        cards: stages.map((name, i) => {
          const k = i + 1;
          const value =
            k === 5
              ? recover
                ? "Recovered"
                : failed && t === 5
                  ? "Skipped"
                  : "—"
              : k > t || k > failure
                ? "—"
                : k === 2
                  ? payment
                  : k === failure
                    ? "Failed"
                    : recover
                      ? "Released"
                      : "Done";
          return [
            name,
            value,
            value === "—"
              ? "wait"
              : ["Failed", "Skipped", "Unknown", "Declined"].includes(value)
                ? "fail"
                : "ok",
          ];
        }),
        result: confirmed
          ? "Order committed. The outbox can now publish the confirmation."
          : recover
            ? unknown
              ? "Reconciliation found the charge. The refund and hold release are complete."
              : charged
                ? "Completed reservations released and payment refunded."
                : stock
                  ? "The stock hold was released."
                  : "No resources were reserved."
            : failed
              ? unknown
                ? "The outcome is unknown. Check the provider before retrying."
                : t < 5
                  ? "Checkout stopped. Advance to step five to inspect recovery."
                  : stock
                    ? "Recovery is off. Reserved resources still need attention."
                    : "Stock was unavailable. No charge was attempted."
              : "Processing step " + t + " of five.",
      };
    },
  },
);

if (typeof module !== "undefined") module.exports = labs;
