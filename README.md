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

The first chapter reflects the staging topology. All capacities and traffic are illustrative. Later chapters explore possible designs. Every experiment runs locally in your browser without contacting an application or AWS account.

## Implementation

Open `index.html` directly. The site has no build step or runtime dependencies. The URL fragment selects a chapter. A shared capacity model drives the counters and an SVG flow diagram. Motion starts paused for visitors who prefer reduced motion.

## Credits and reading

- [AlgoMaster](https://algomaster.io/animations/system-design) inspired the interactive teaching format.
- [AWS WAF rate-based rules](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based.html)
- [Lucide icons](Lucide-LICENSE.txt) and [Inter](Inter-LICENSE.txt) are bundled locally under their respective licenses.
