# Scaling Pitlane

[Open the interactive case study](https://ak0012.github.io/pitlane-architecture/)

A driver searches for a tyre shop. What happens to that request during an evening rush, a server outage or a bot burst?

| Experiment | Try this |
| --- | --- |
| [One host](https://ak0012.github.io/pitlane-architecture/#step-1) | Follow the API request from Caddy to Go and PostGIS. |
| [Edge caching](https://ak0012.github.io/pitlane-architecture/#step-2) | Compare a cached photo with a personalised search. |
| [Overload](https://ak0012.github.io/pitlane-architecture/#step-3) | Compare overload with a crashed host. |
| [Load balancing](https://ak0012.github.io/pitlane-architecture/#step-4) | Remove a target at 180 requests/s, then increase demand. |
| [Bot traffic](https://ak0012.github.io/pitlane-architecture/#step-5) | Compare successful driver searches with and without a burst. |
| [Edge protection](https://ak0012.github.io/pitlane-architecture/#step-6) | Toggle a simplified rate rule. |
| [Database caching](https://ak0012.github.io/pitlane-architecture/#step-7) | Turn off Redis and watch the read budget. |
| [Message queues](https://ak0012.github.io/pitlane-architecture/#step-8) | A burst of bookings creates confirmation jobs. Change the arrival rate, then advance time. Set arrivals to zero to drain the queue. |
| [Worker scaling](https://ak0012.github.io/pitlane-architecture/#step-9) | A backlog of 600 notifications is waiting. Try scaling out to clear it in 30 seconds while new jobs keep arriving. |
| [Retries & DLQ](https://ak0012.github.io/pitlane-architecture/#step-10) | Some workshop photos repeatedly fail to upload to S3. Compare the work spent retrying them with the cost of isolating them for investigation. |
| [Idempotency](https://ak0012.github.io/pitlane-architecture/#step-11) | A buyer retries checkout after losing the response. Send the same purchase several times and compare the number of orders. |
| [Read replicas](https://ak0012.github.io/pitlane-architecture/#step-12) | A driver opens the order page two seconds after booking. Move the replication delay past two seconds, then route the buyer to the primary. |
| [Partitioning](https://ak0012.github.io/pitlane-architecture/#step-13) | Three database shards share 300 workshop updates per second. Increase the busiest city’s share and try distributing shops by ID. |
| [Live tracking](https://ak0012.github.io/pitlane-architecture/#step-14) | Each active job has one technician and one viewer. Half the viewers connect to another gateway. Turn on shared messaging to reach them. |
| [Circuit breaker](https://ak0012.github.io/pitlane-architecture/#step-15) | The technician sends a location update, but route calculation times out. Open the circuit to deliver GPS without waiting for a route. |
| [Disaster recovery](https://ak0012.github.io/pitlane-architecture/#step-16) | A bad migration deletes orders. The last snapshot is 60 minutes old. Compare restoring that snapshot with replaying archived database logs. |
| [Stock races](https://ak0012.github.io/pitlane-architecture/#step-17) | Several buyers each want one tyre from the same listing. Change the stock and compare what happens when every checkout reads the same snapshot. |
| [Inventory holds](https://ak0012.github.io/pitlane-architecture/#step-18) | Move the clock forward. A successful payment arrives at minute six, a decline releases the tyre, and a late payment requires reconciliation. |
| [Spatial indexing](https://ak0012.github.io/pitlane-architecture/#step-19) | Move the driver on the map and change the search radius. Compare a full scan with a spatial index. Both must return the same neighbours. |
| [Provider matching](https://ak0012.github.io/pitlane-architecture/#step-20) | Find a mobile tyre mechanic. Compare nearest-first dispatch with ETA ranking, then simulate the first candidate timing out. |
| [Slot concurrency](https://ak0012.github.io/pitlane-architecture/#step-21) | Two drivers request an hour of fitting time. Slide the second appointment across the first, then add a second bay. |
| [Payment saga](https://ak0012.github.io/pitlane-architecture/#step-22) | Choose a failure and move through the checkout. Compare stopping on error with compensating completed steps in reverse order. |

The first chapter reflects the staging topology. All capacities and traffic are illustrative. Chapters 8–22 trace the Pitlane request through Caddy and the Go API. Current and proposed paths are labelled separately. Every experiment runs locally in your browser without contacting an application or AWS account.

## Where processing happens

- **Booking alerts** branch from PostgreSQL notification rows. A publisher sends events to SNS, SQS buffers them and the notification worker calls SES. Publishing and consuming are two roles of the same worker process.
- **Workshop media** branches from staged PostgreSQL rows. A publisher queues file IDs directly in SQS. The media worker stores encrypted uploads in S3 and isolates persistent failures in a separate dead-letter queue.
- **Live tracking** uses WebSockets through Caddy and Go. A configured OSRM lookup can enrich a GPS point. The shared relay and circuit breaker are proposed additions.

Arrows show logical data flow. Background workers poll for due work. The diagrams omit acknowledgement traffic and do not imply that each icon runs on its own host.

## Marketplace decisions

Chapters 17, 19 and 21 illustrate the existing PostgreSQL product row lock, PostGIS distance search and schedule checks. Their controls let you compare a simplified implementation with an unsafe or less efficient alternative.

Chapters 18, 20 and 22 explore proposed holds, ranked dispatch and a checkout saga. The map uses synthetic locations. Payment outcomes are simulated locally and no payment gateway is contacted.

## Implementation

Open `index.html` directly. The site has no build step or runtime dependencies. The URL fragment selects a chapter. A shared capacity model drives the counters and an SVG flow diagram. Motion starts paused for visitors who prefer reduced motion.

Run `node --test labs.test.js` to verify queue accounting, scaling limits, marketplace invariants and failure scenarios.

## Credits and reading

- [AlgoMaster](https://algomaster.io/animations/system-design) inspired the interactive teaching format.
- [AWS WAF rate-based rules](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based.html)
- [Lucide icons](Lucide-LICENSE.txt) and [Inter](Inter-LICENSE.txt) are bundled locally under their respective licenses.

- [AWS queue-based scaling](https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-using-sqs-queue.html)
- [SQS delivery semantics](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html)
- [Dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html)
