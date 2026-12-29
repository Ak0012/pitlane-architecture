const $ = (s) => document.querySelector(s);
const icon = (id) => '<svg aria-hidden="true"><use href="#' + id + '"/></svg>';
// Label, headline, scenario, initial demand, experiment, decision, simplifying assumptions.
const chapters = [
  [
    "One server",
    "A driver needs a tyre shop",
    "A driver taps “Near me”. Follow the search from the browser to the workshop database and back.",
    40,
    "",
    "Caddy accepts HTTPS and sends API calls directly to Go. PostGIS finds workshops within range. Caddy also serves the web app through Next.js. The three service icons share one host. This keeps staging inexpensive, but a host failure takes every service down.",
    "Only the search request is drawn. The proxy, app and database share one EC2 host. The response returns along the same path.",
  ],
  [
    "CloudFront",
    "Keep static files close to drivers",
    "A popular page loads the same photos for every visitor. Switch between a workshop search and a cached photo.",
    80,
    "Request a cached photo",
    "CloudFront can serve a versioned public photo from an edge location. Keep personalised search responses out of this cache. An edge hit saves an origin request, while a cold miss still needs the server.",
    "The switch changes the whole workload between dynamic searches and warm static hits. This chapter assumes a warm edge for photos.",
  ],
  [
    "Traffic spike",
    "One server hits its limit",
    "An evening rush pushes demand past 100 searches a second. Lower the traffic or simulate a complete host failure.",
    240,
    "Crash the host",
    "Overload can cause timeouts without crashing the host. A crash is worse because nothing can serve the next request. CloudFront still needs a working origin for dynamic searches.",
    "The host normally rejects excess work. Simulating a crash sets its capacity to zero until you restore it.",
  ],
  [
    "Load balancing",
    "Spread the work across three servers",
    "An Application Load Balancer (ALB) shares requests across healthy EC2 targets. Take one offline to see how much spare capacity remains.",
    180,
    "Take EC2 #2 offline",
    "Move the database off the app host and keep sessions outside individual servers. Health checks let the ALB skip failed targets. A shared database can still fail. Add replicas only when demand justifies their cost.",
    "The diagram starts after health checks converge. Requests split evenly. In a real temporary test, remove the extra targets and ALB afterwards to avoid ongoing charges.",
  ],
  [
    "Bot traffic",
    "A bot crowds out drivers",
    "A single client floods the search endpoint. Turn off the simulated burst to compare how many customers get through.",
    140,
    "Send 600 bot requests/s",
    "More servers also give unwanted traffic more capacity. First identify the endpoint and traffic pattern. Adding capacity alone can raise the bill while customers still see failures.",
    "The model shares each bottleneck proportionally between drivers and bots. This is one abusive client, a simpler case than a distributed denial of service (DDoS) attack.",
  ],
  [
    "Edge protection",
    "Filter abusive traffic early",
    "Compare the same burst with a rate rule on CloudFront. Watch how many requests reach the application.",
    140,
    "Enable AWS WAF rule",
    "AWS WAF can rate-limit an expensive path. Start in count mode and watch for shared mobile IPs. For distributed attacks, layer Shield, edge filtering, origin restrictions and application quotas. A single IP rule cannot stop a botnet.",
    "An idealised rule lets 10 of 600 bot requests/s through. Real WAF rules estimate rates over a time window. This example assumes no legitimate visitors are blocked.",
  ],
  [
    "Caching",
    "Give the database a break",
    "The burst has ended. Three servers can now send more reads than the database can handle. Try a warm cache of public shop details.",
    280,
    "Enable Redis cache",
    "Cache public shop details by shop ID with a short expiry. Invalidate on edits and combine simultaneous misses. Keep precise locations private, and recheck inventory and prices in the database at checkout. A cache adds cost and stale-data risk.",
    "Each request here reads one shop record. A warm cache serves 80% of accepted requests. Only misses need Postgres. A cold cache or outage can send all reads back to the database.",
  ],
];

const firstLab = chapters.length;
for (const lab of labs)
  chapters.push([
    lab.title,
    lab.headline,
    lab.intro,
    lab.control[4],
    lab.option,
    lab.note,
    lab.math,
  ]);
let lab, historyState;
const number = (i) => String(i + 1).padStart(2, "0");
const nav = $("nav"),
  slider = $("#load"),
  toggle = $("#option input"),
  scene = $("#scene"),
  lines = $("#lines");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let step,
  paused = reduced.matches,
  speed = 1;
nav.innerHTML = chapters
  .map(
    ([label], i) =>
      '<a href="#step-' +
      (i + 1) +
      '"><span>' +
      number(i) +
      "</span>" +
      label +
      "</a>",
  )
  .join("");
const browse = $("#browse");
function expand(open) {
  browse.setAttribute("aria-expanded", String(open));
  browse.textContent =
    (open ? "Hide chapters" : "All " + chapters.length + " chapters") +
    (open ? " ▴" : " ▾");
}
expand(false);
browse.onclick = () => expand(browse.getAttribute("aria-expanded") !== "true");
nav.onclick = (e) => {
  if (e.target.closest("a")?.hash === location.hash) {
    expand(false);
    $("h2").focus();
  }
};
function model() {
  if (lab)
    return {
      users: 100,
      experiment: lab.run(+slider.value, toggle.checked, historyState),
    };
  const users = +slider.value,
    on = toggle.checked;
  const edge = step === 1 && on,
    down = step === 2 && on,
    fail = step === 3 && on;
  const bots = (step === 4 && on) || step === 5 ? 600 : 0;
  const blocked = step === 5 && on ? 590 : 0;
  const servers = step < 3 ? (down ? 0 : 1) : fail ? 2 : 3;
  const incoming = users + bots - blocked;
  const accepted = edge ? 0 : Math.min(incoming, servers * 100);
  const hits = step === 6 && on ? Math.floor(accepted * 0.8) : 0;
  const reads = accepted - hits;
  const served = edge
    ? users
    : Math.round((users * (hits + Math.min(reads, 200))) / incoming);
  return {
    users,
    edge,
    down,
    fail,
    bots,
    blocked,
    servers,
    incoming,
    accepted,
    hits,
    reads,
    served,
  };
}
function renderMetrics(stats) {
  $("#metrics").innerHTML = stats
    .map(
      ([label, n, color]) =>
        "<div>" +
        label +
        '<b style="color:' +
        (color || "var(--ink)") +
        '">' +
        n +
        "</b></div>",
    )
    .join("");
}
function renderExperiment({ cards, map }) {
  const view = $("#outcomes");
  view.hidden = !cards;
  if (cards)
    view.innerHTML = cards
      .map(
        ([title, text, state]) =>
          `<div class="${state}">${title}<b>${text}</b></div>`,
      )
      .join("");
  $("#geo").hidden = !map;
  if (!map) return;
  const { x, y, r, side, on } = map;
  let marks = "";
  // Representative points only for dense grids. Metrics use the full population.
  const samples = Math.min(side, 32);
  for (let j = 0; j < samples; j++)
    for (let i = 0; i < samples; i++) {
      const px = ((Math.floor((i * side) / samples) + 0.5) * 100) / side,
        py = ((Math.floor((j * side) / samples) + 0.5) * 100) / side;
      const inside = Math.hypot(px - x, py - y) <= r;
      const scanned = !on || Math.max(Math.abs(px - x), Math.abs(py - y)) <= r;
      marks += `<circle cx="${px}" cy="${py}" r="${side === 10 ? 1.25 : 0.78}" fill="${inside ? "#08715b" : scanned ? "#9753ce" : "#c3cdda"}"/>`;
    }
  $("#map").innerHTML =
    `${on ? `<rect x="${x - r}" y="${y - r}" height="${r * 2}" width="${r * 2}" fill="#efeaff" stroke="#8552cb" stroke-width=".5" stroke-dasharray="2 1"/>` : ""}
 <circle cx="${x}" cy="${y}" r="${r}" fill="#c6eee4" stroke="#08715b" stroke-width=".6"/>${marks}
 <circle cx="${x}" cy="${y}" r="2.4" fill="#364dd3" stroke="white" stroke-width=".7"/>`;
  $("#position").textContent = "Driver at " + x + ", " + y + " km";
}
function moveDriver(x, y) {
  const clamp = (v) => Math.min(99, Math.max(1, Math.round(v)));
  Object.assign(historyState, { x: clamp(x), y: clamp(y) });
  update();
}
$("#map").onclick = (e) => {
  const box = e.currentTarget.getBoundingClientRect();
  moveDriver(
    (100 * (e.clientX - box.left)) / box.width,
    (100 * (e.clientY - box.top)) / box.height,
  );
};
$("#geo").onclick = (e) => {
  const dir = e.target.dataset.move;
  if (!dir) return;
  const { x = 50, y = 50 } = historyState;
  if (dir === "Centre") moveDriver(50, 50);
  else
    moveDriver(
      x + (dir === "East" ? 10 : dir === "West" ? -10 : 0),
      y + (dir === "North" ? -10 : dir === "South" ? 10 : 0),
    );
};
$("#choice").onchange = (e) => {
  historyState.choice = e.target.selectedIndex;
  update();
};

function update() {
  const m = model();
  renderExperiment(m.experiment || {});
  const comparison = m.experiment?.comparison;
  $("#backlog").hidden = !comparison;
  if (comparison) {
    const [now, later, when] = comparison;
    const max = Math.max(1, now, later);
    $("#backlog").innerHTML = [now, later]
      .map(
        (value, i) =>
          `<div><span>${i ? when : "Queue now"}</span><div class="track"><div style="width:${(100 * value) / max}%"></div></div><b>${value} jobs</b></div>`,
      )
      .join("");
  }
  if (lab) {
    const { stats, result } = m.experiment;
    $("output").textContent = slider.value;
    renderMetrics(stats);
    $("#result").textContent = result;
    draw(m);
    return;
  }
  $("output").textContent = m.users + "/s";
  const stats = [
    ["Drivers served", m.served, "var(--green)"],
    [
      "Driver failures",
      m.users - m.served,
      m.served < m.users ? "var(--red)" : "",
    ],
    step === 6
      ? ["Cache hits", m.hits]
      : step >= 4
        ? ["Bots blocked", m.blocked]
        : ["App requests", m.edge ? 0 : m.incoming],
    ["DB reads attempted", m.reads, m.reads > 200 ? "var(--red)" : ""],
  ];
  renderMetrics(
    stats.map(([name, value, color]) => [name, value + "/s", color]),
  );
  $("#result").textContent = m.edge
    ? "The edge serves every photo."
    : m.down
      ? "The only host is offline."
      : m.reads > 200
        ? "The database is overloaded by " + (m.reads - 200) + " reads/s."
        : m.accepted < m.incoming
          ? "The app tier rejects " + (m.incoming - m.accepted) + " requests/s."
          : m.hits
            ? m.hits + " reads/s avoided."
            : m.blocked
              ? "The rule filters 590 bot requests/s."
              : m.fail
                ? "Two healthy targets handle the load."
                : "All " +
                  m.users +
                  " driver requests get through each second.";
  draw(m);
}
function draw(m) {
  const narrow = matchMedia("(max-width:650px)").matches;
  const blue = "#4157d9",
    green = "#04755d",
    red = "#c6364d",
    purple = "#8648c4",
    gray = "#909bb0";
  const nodes = [],
    links = [];
  function node(id, label, symbol, color, row = 0) {
    const n = { id, label, symbol, color, row };
    nodes.push(n);
    return n;
  }
  function link(a, b, color = blue) {
    links.push([a, b, color]);
  }
  if (m.experiment) {
    const colors = { blue, green, red, purple, gray },
      seen = new Map();
    function add(n) {
      if (!seen.has(n.label))
        seen.set(
          n.label,
          node(n.column, n.label, n.icon, colors[n.tone], n.row),
        );
      return seen.get(n.label);
    }
    for (const path of m.experiment.paths) {
      let prev;
      for (const item of path) {
        const curr = add(item);
        if (prev && !links.some(([x, y]) => x === prev && y === curr))
          link(prev, curr, prev.color === gray ? gray : curr.color);
        prev = curr;
      }
    }
  } else {
    const users = node(0, "Customers", "users", blue, m.bots ? -1 : 0);
    let prev = users;
    if (!step) {
      prev = node(2, "Caddy", "route", purple);
      link(users, prev);
    }
    if (step) {
      const edge = node(1, "CloudFront", "globe", purple);
      link(users, edge);
      if (m.bots) link(node(0, "Bot", "bot", red, 1), edge, red);
      prev = edge;
      if (step === 5 && m.blocked) {
        prev = node(2, "AWS WAF", "shield-check", green);
        link(edge, prev, green);
      }
    }
    if (step >= 3) {
      const alb = node(3, "ALB", "network", blue);
      link(prev, alb);
      prev = alb;
    }
    const cached = m.hits > 0;
    const db = node(
      6,
      step >= 3 ? "Postgres" : "PostGIS",
      "database",
      m.reads > 200 ? red : m.edge || m.down ? gray : green,
    );
    const dest = cached ? node(5, "Redis", "layers", purple) : db;
    if (cached) link(dest, db, green);
    const overloaded = m.accepted < m.incoming && !m.edge;
    for (const row of step >= 3 ? [-1, 0, 1] : [0]) {
      const offline = m.down || (m.fail && row === 0);
      const app = node(
        4,
        offline
          ? "Offline"
          : step >= 3
            ? "EC2 #" +
              (row + 2) +
              " · " +
              (Math.floor(m.accepted / m.servers) +
                (row + 1 < m.accepted % m.servers ? 1 : 0)) +
              "/s"
            : "EC2 · Go",
        "server",
        offline || overloaded ? red : m.edge ? gray : blue,
        row,
      );
      link(prev, app, offline || m.edge ? gray : overloaded ? red : blue);
      link(app, dest, offline || m.edge ? gray : green);
    }
  }
  const cols = [...new Set(nodes.map((n) => n.id))].sort();
  scene.style.setProperty(
    "--height",
    cols.length * 91 + (step >= 3 ? 18 : 0) + "px",
  );
  const w = scene.clientWidth,
    h = scene.clientHeight;
  const gap = (narrow ? h - 100 : w - 130) / (cols.length - 1);
  const point = (n) => {
    const axis = cols.indexOf(n.id) * gap;
    return narrow
      ? [w / 2 + n.row * Math.min(98, w * 0.3), 36 + axis]
      : [65 + axis, h / 2 - 9 + n.row * 96];
  };
  $("#nodes").innerHTML = nodes
    .map((n) => {
      const [x, y] = point(n);
      return (
        '<div class="node" style="left:' +
        x +
        "px;top:" +
        y +
        "px;--tone:" +
        n.color +
        '">' +
        icon(n.symbol) +
        "<b>" +
        n.label +
        "</b></div>"
      );
    })
    .join("");
  const route = [];
  lines.innerHTML = links
    .map(([a, b, c], i) => {
      const [x, y] = point(a),
        [u, v] = point(b);
      const path =
        "M" +
        x +
        " " +
        y +
        " C" +
        (narrow
          ? [x, (y + v) / 2, u, (y + v) / 2]
          : [(x + u) / 2, y, (x + u) / 2, v]) +
        " " +
        u +
        " " +
        v;
      if (c !== gray) route.push(a.label + " to " + b.label);
      const count = Math.ceil((a.label === "Bot" ? m.bots : m.users) / 100);
      let dots = "";
      // A cubic connector's midpoint is halfway between our symmetric control points.
      if (m.experiment && c !== gray) {
        const angle =
          (Math.atan2((v - y) * (narrow ? 1 : 2), (u - x) * (narrow ? 2 : 1)) *
            180) /
          Math.PI;
        dots = `<polygon points="-5,-5 6,0 -5,5" fill="${c}" stroke="none" transform="translate(${(x + u) / 2} ${(y + v) / 2}) rotate(${angle})"/>`;
      }
      if (c !== gray)
        for (let j = 0; j < count; j++)
          dots +=
            '<circle r="4" stroke="white" fill="' +
            c +
            '"><animateMotion path="' +
            path +
            '" dur="' +
            1.65 / speed +
            's" begin="-' +
            ((j / count + i * 0.31) * 1.65) / speed +
            's" repeatCount="indefinite"/></circle>';
      return (
        '<path d="' +
        path +
        '" stroke="' +
        c +
        '" stroke-opacity=".48" ' +
        (c === gray ? 'stroke-dasharray="4 6"' : "") +
        "/>" +
        dots
      );
    })
    .join("");
  if (paused) lines.pauseAnimations();
  else lines.unpauseAnimations();
  $("#flow").textContent = "Active paths. " + route.join(". ");
  $("#motion").innerHTML = paused
    ? icon("play") + "Play"
    : icon("pause") + "Pause";
}
function show() {
  const index = Number(location.hash.match(/^#step-([1-9][0-9]*)$/)?.[1]) - 1;
  step = chapters[index] ? index : 0;
  lab = labs[step - firstLab];
  historyState = { seconds: 0, waiting: 0, done: 0 };
  const [name, min, max, increment] = lab?.control || [
    "Customer traffic",
    10,
    400,
    10,
  ];
  $("#scenario").hidden = !lab?.choice;
  if (lab?.choice) {
    const [label, ...options] = lab.choice;
    $("#scenario span").textContent = label;
    $("#choice").replaceChildren(
      ...options.map((name) => new Option(name, name)),
    );
    historyState.choice = 0;
  }
  $("#controlName").textContent = name;
  Object.assign(slider, { min, max, step: increment });
  $("#advance").hidden = !lab?.timed;
  $("#placement").hidden = !lab;
  if (lab) {
    const [kind, explanation] = lab.placement.split(" · ");
    $("#placement strong").textContent = kind;
    $("#placement span").textContent = explanation;
  }
  $("#baseMath").hidden = !!lab;
  const [label, title, summary, load, option, note, math] = chapters[step];
  for (const a of nav.children) a.removeAttribute("aria-current");
  const active = nav.children[step];
  active.setAttribute("aria-current", "step");
  expand(false);
  const jump = $("#jump");
  const target = lab ? 0 : firstLab;
  jump.href = "#step-" + (target + 1);
  jump.textContent = number(target) + " · " + chapters[target][0] + " →";
  $("#chapter").textContent =
    number(step) +
    " / " +
    chapters.length +
    " · " +
    (lab
      ? "Simulation / " + label
      : step
        ? "What if? / " + label
        : "Staging architecture");
  $("h2").textContent = title;
  $("#summary").textContent = summary;
  $("#note").textContent = note;
  $("#math").textContent = math;
  $("details").open = false;
  slider.value = load;
  toggle.checked = lab ? !!lab.enabled : step >= 4;
  $("#option").hidden = !option;
  $("#option span").textContent = option;
  $("#prev").disabled = !step;
  $("#prev").style.visibility = step ? "visible" : "hidden";
  $("#prev").innerHTML = icon("arrow-left") + "Back";
  $("#next").innerHTML =
    (step === chapters.length - 1 ? "Start over" : chapters[step + 1][0]) +
    icon("arrow-right");
  update();
}
$("#next").onclick = () =>
  (location.hash = "step-" + (((step + 1) % chapters.length) + 1));
$("#prev").onclick = () => (location.hash = "step-" + step);
$("#advance").onclick = () => {
  historyState = model().experiment.next;
  update();
};
$("#restart").onclick = show;
$("#motion").onclick = () => {
  paused = !paused;
  if (paused) lines.pauseAnimations();
  else lines.unpauseAnimations();
  $("#motion").innerHTML = paused
    ? icon("play") + "Play"
    : icon("pause") + "Pause";
};
$("#speed").onclick = () => {
  speed = speed === 2 ? 0.5 : speed * 2;
  $("#speed").textContent = speed + "×";
  $("#speed").setAttribute("aria-label", speed + "× animation speed");
  draw(model());
};
slider.oninput = toggle.onchange = update;
window.onresize = () => draw(model());
window.onhashchange = () => {
  show();
  window.scrollTo(0, 0);
  $("h2").focus({ preventScroll: true });
};
show();
