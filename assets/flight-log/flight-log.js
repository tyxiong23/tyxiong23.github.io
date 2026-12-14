(() => {
  "use strict";
  const byId = (id) => document.getElementById("fl-" + id);
  const feed =
    "https://flightlog-tx27.roundbow22.chatgpt.site/api/public-flights";
  const map = byId("map"),
    atlas = byId("atlas"),
    year = byId("year"),
    search = byId("search"),
    rows = byId("rows"),
    focus = byId("focus");
  let all = [],
    visible = [],
    places = {},
    codes = [],
    routes = [],
    unit = "km",
    limit = 30;
  let camera = null,
    drag = null,
    selected = null,
    lastRequest = 0,
    ready = false;
  const format = (n) => n.toLocaleString("en-US");
  const distance = (n) => format(Math.round(unit === "mi" ? n / 1.609344 : n));
  const wrap = (x) => ((((x + 180) % 360) + 360) % 360) - 180,
    clamp = (x, a, b) => Math.max(a, Math.min(x, b));
  const dateFormat = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const svgNS = "http://www.w3.org/2000/svg";
  function el(tag, content, cls) {
    const node = document.createElement(tag);
    if (content != null) node.textContent = content;
    if (cls) node.className = cls;
    return node;
  }
  function svg(tag, attrs, content) {
    const node = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (content != null) node.textContent = content;
    return node;
  }
  function stat(id, value, suffix) {
    const node = byId(id);
    node.textContent = value;
    if (suffix) node.append(el("span", " " + suffix));
  }
  function stats() {
    const mins = visible.reduce((n, f) => n + f.minutes, 0);
    stat("count", format(visible.length));
    stat("distance", distance(visible.reduce((n, f) => n + f.km, 0)), unit);
    stat(
      "hours",
      mins || !visible.length ? format(Math.floor(mins / 60)) : "—",
      mins || !visible.length
        ? "h" + (mins % 60 ? " " + (mins % 60) + " min" : "")
        : "",
    );
    stat("airports", format(codes.length));
  }
  function status(message, label, action) {
    const node = byId("status");
    node.hidden = !message;
    node.textContent = message;
    if (label) {
      const button = el("button", label);
      button.onclick = action;
      node.append(button);
    }
  }
  function renderRows() {
    rows.replaceChildren();
    byId("more").hidden = visible.length <= limit;
    if (!ready) return;
    if (!visible.length) {
      if (!all.length) status("No flights published yet.");
      else
        status("No matching flights.", "Clear filters", () => {
          year.value = "";
          search.value = "";
          filter();
        });
      return;
    }
    status("");
    const flightIcon = document.querySelector("#flight-book dt svg");
    for (const f of visible.slice(0, limit)) {
      const button = el("button", null, "fl-row");
      button.title = "Show route on map";
      button.setAttribute("aria-pressed", String(f === selected));
      const date = el(
        "time",
        dateFormat.format(new Date(f.date + "T00:00:00Z")),
      );
      date.dateTime = f.date;
      const route = el("span", null, "fl-trip");
      for (const c of [f.from, f.to]) {
        const stop = el("span");
        stop.append(el("b", c), el("small", places[c].city));
        route.append(stop);
        if (c === f.from) route.append(flightIcon.cloneNode(true));
      }
      const carrier = el("span", null, "fl-carrier");
      carrier.append(el("b", f.number || f.airline || "—"));
      const detail = [f.number ? f.airline : "", f.aircraft]
        .filter(Boolean)
        .join(" · ");
      if (detail) {
        carrier.append(el("small", detail));
        carrier.title = detail;
      }
      const duration = f.minutes
        ? (f.minutes >= 60 ? Math.floor(f.minutes / 60) + "h " : "") +
          (f.minutes % 60 ? (f.minutes % 60) + "m" : "")
        : "—";
      button.append(
        date,
        route,
        carrier,
        el("span", duration, "fl-duration"),
        el("span", distance(f.km) + " " + unit, "fl-dist"),
      );
      button.onclick = () => {
        selected = selected === f ? null : f;
        camera = null;
        draw();
        for (const other of rows.children)
          other.setAttribute(
            "aria-pressed",
            String(other === button && selected === f),
          );
        if (selected)
          map.scrollIntoView({ block: "center", behavior: "instant" });
      };
      rows.append(button);
    }
  }
  // Sample the shortest path on a sphere, unwrapping each successive longitude
  // so flights across the date line draw across the Pacific.
  function arc(a, b) {
    const rad = Math.PI / 180;
    const vec = (p) => [
      Math.cos(p.lat * rad) * Math.cos(p.lon * rad),
      Math.cos(p.lat * rad) * Math.sin(p.lon * rad),
      Math.sin(p.lat * rad),
    ];
    const u = vec(a),
      v = vec(b),
      angle = Math.acos(
        clamp(
          u.reduce((s, x, i) => s + x * v[i], 0),
          -1,
          1,
        ),
      );
    if (angle < 1e-6 || Math.PI - angle < 1e-6)
      return [
        [a.lon, a.lat],
        [a.lon + wrap(b.lon - a.lon), b.lat],
      ];
    const n = Math.max(8, Math.ceil(angle * 40)),
      points = [];
    let lng = a.lon;
    for (let i = 0; i <= n; i++) {
      const f = i / n,
        A = Math.sin((1 - f) * angle),
        B = Math.sin(f * angle);
      const [x, y, z] = u.map((p, k) => p * A + v[k] * B);
      lng += wrap(Math.atan2(y, x) / rad - lng);
      points.push([lng, Math.atan2(z, Math.hypot(x, y)) / rad]);
    }
    return points;
  }
  function filter() {
    const q = search.value.trim().toLocaleLowerCase();
    visible = all.filter(
      (f) =>
        f.date.startsWith(year.value) &&
        (!q ||
          [
            f.date,
            f.number,
            f.from,
            f.to,
            places[f.from].city,
            places[f.to].city,
            f.airline,
            f.aircraft,
          ]
            .join(" ")
            .toLocaleLowerCase()
            .includes(q)),
    );
    codes = [...new Set(visible.flatMap((f) => [f.from, f.to]))];
    const seen = new Set();
    routes = [];
    for (const f of visible) {
      const key = [f.from, f.to].sort().join("-");
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({
        from: f.from,
        to: f.to,
        points: arc(places[f.from], places[f.to]),
      });
    }
    limit = 30;
    selected = null;
    camera = null;
    stats();
    renderRows();
    draw();
  }
  const names = [
    [-106, 49, "NORTH AMERICA"],
    [-59, -12, "SOUTH AMERICA"],
    [19, 53, "EUROPE"],
    [21, 9, "AFRICA"],
    [93, 48, "ASIA"],
    [134, -25, "AUSTRALIA"],
    [-35, 22, "Atlantic Ocean"],
    [81, -24, "Indian Ocean"],
    [-143, 3, "Pacific Ocean"],
  ];
  function activeRoute(r) {
    if (!selected) return true;
    if (typeof selected === "string")
      return r.from === selected || r.to === selected;
    return (
      (r.from === selected.from && r.to === selected.to) ||
      (r.to === selected.from && r.from === selected.to)
    );
  }
  function fit(width, height) {
    const focusRoutes = routes.filter(activeRoute);
    const size = width / 360;
    if (!focusRoutes.length) return { lon: 0, lat: 14, z: size };
    const lons = [];
    let low = 90,
      high = -90;
    for (const r of focusRoutes)
      for (const [lon, lat] of r.points) {
        low = Math.min(low, lat);
        high = Math.max(high, lat);
        lons.push(wrap(lon));
      }
    lons.sort((a, b) => a - b);
    let gap = -1,
      start = 0;
    lons.forEach((l, i) => {
      const next = lons[i + 1] ?? lons[0] + 360;
      if (next - l > gap) {
        gap = next - l;
        start = next;
      }
    });
    const extent = 360 - gap;
    return {
      lon: wrap(start + extent / 2),
      lat: (high + low) / 2,
      z: clamp(
        Math.min(
          (width - 110) / Math.max(1, extent),
          (height - 130) / Math.max(1, high - low),
        ),
        size,
        27,
      ),
    };
  }
  function draw() {
    const w = map.clientWidth,
      h = map.clientHeight;
    if (!w || !h) return;
    const { lon, lat, z } = camera || fit(w, h),
      world = z * 360;
    const x = (l) => w / 2 + wrap(l - lon) * z,
      y = (l) => h / 2 + (lat - l) * z;
    const middle = x(0);
    atlas.setAttribute("viewBox", "0 0 " + w + " " + h);
    const land = byId("land");
    [...land.children].forEach((node, i) => {
      node.setAttribute("width", world);
      node.setAttribute("height", world / 2);
      node.setAttribute("x", middle + world * ([0, -1, 1][i] - 0.5));
      node.setAttribute("y", y(90));
    });
    const geo = byId("geography"),
      paths = byId("routes"),
      pins = byId("pins");
    geo.replaceChildren();
    paths.replaceChildren();
    pins.replaceChildren();
    if (!routes.length && z < 12) {
      for (const [a, b, n] of names) {
        if (w < 720 && z < 2.5) continue;
        geo.append(
          svg(
            "text",
            {
              x: x(a),
              y: y(b),
              class: n.includes("Ocean") ? "ocean" : "continent",
            },
            n,
          ),
        );
      }
    }
    for (const r of routes) {
      const first = r.points[0][0],
        origin = x(first);
      const pts = r.points.map(([l, t]) => [origin + (l - first) * z, y(t)]);
      const left = Math.min(...pts.map((p) => p[0])),
        right = Math.max(...pts.map((p) => p[0]));
      const path =
        "M" + pts.map(([a, b]) => a.toFixed(2) + "," + b.toFixed(2)).join("L");
      for (const offset of [0, -world, world]) {
        if (right + offset < 0 || left + offset > w) continue;
        paths.append(
          svg("path", {
            d: path,
            transform: "translate(" + offset + " 0)",
            stroke: "#1265ca",
            "stroke-width": selected ? 2.6 : 2,
            opacity: activeRoute(r) ? 0.84 : 0.13,
            fill: "none",
            "stroke-linecap": "round",
          }),
        );
      }
    }
    const activeCodes = new Set(
      routes.filter(activeRoute).flatMap((r) => [r.from, r.to]),
    );
    const locations = codes.map((c) => ({
      c,
      x: x(places[c].lon),
      y: y(places[c].lat),
    }));
    const labels = [];
    for (const p of locations) {
      if (!activeCodes.has(p.c) || p.x < 0 || p.x > w || p.y < 0 || p.y > h)
        continue;
      const g = svg("g", { "data-code": p.c });
      g.append(
        svg("title", {}, places[p.c].city + " · " + p.c),
        svg("circle", {
          cx: p.x,
          cy: p.y,
          r: 12,
          fill: "#116cd5",
          opacity: ".12",
        }),
        svg("circle", {
          cx: p.x,
          cy: p.y,
          r: 5.4,
          fill: "#1465c7",
          stroke: "#fff",
          "stroke-width": 2,
        }),
      );
      for (const [a, b] of [
        [0, -19],
        [0, 20],
        [29, 0],
        [-29, 0],
      ]) {
        const px = p.x + a,
          py = p.y + b;
        if (
          px < 17 ||
          px > w - 17 ||
          py < 9 ||
          py > h - 9 ||
          labels.some(
            ([a, b]) => Math.abs(a - px) < 35 && Math.abs(b - py) < 18,
          ) ||
          locations.some(
            (q) => Math.abs(q.x - px) < 22 && Math.abs(q.y - py) < 15,
          )
        )
          continue;
        labels.push([px, py]);
        g.append(svg("text", { x: px, y: py }, p.c));
        break;
      }
      g.onclick = () => {
        selected = selected === p.c ? null : p.c;
        camera = null;
        draw();
        renderRows();
      };
      pins.append(g);
    }
    focus.hidden = !selected;
    if (selected)
      focus.textContent =
        (typeof selected === "string"
          ? selected +
            " · " +
            visible.filter((f) => f.from === selected || f.to === selected)
              .length +
            " flights"
          : selected.from + " – " + selected.to) + "  ×";
  }
  function reset() {
    selected = null;
    camera = null;
    draw();
    renderRows();
  }
  function zoom(factor) {
    const w = map.clientWidth;
    const v = camera || fit(w, map.clientHeight);
    camera = { ...v, z: clamp(v.z * factor, w / 360, 90) };
    draw();
  }
  function expand() {
    const open = map.classList.toggle("expanded");
    document.body.style.overflow = open ? "hidden" : "";
    byId("expand").title = open ? "Exit full screen" : "Expand map";
    byId("expand").setAttribute("aria-label", byId("expand").title);
    camera = null;
    draw();
  }
  atlas.addEventListener("pointerdown", (e) => {
    if (e.target.closest("[data-code]")) return;
    drag = {
      x: e.clientX,
      y: e.clientY,
      v: camera || fit(map.clientWidth, map.clientHeight),
    };
    atlas.setPointerCapture(e.pointerId);
  });
  atlas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const { v, x, y } = drag;
    camera = {
      lon: wrap(v.lon - (e.clientX - x) / v.z),
      lat: clamp(v.lat + (e.clientY - y) / v.z, -84, 84),
      z: v.z,
    };
    draw();
  });
  atlas.onlostpointercapture = () => (drag = null);
  byId("plus").onclick = () => zoom(1.55);
  byId("minus").onclick = () => zoom(1 / 1.55);
  byId("reset").onclick = focus.onclick = reset;
  byId("expand").onclick = expand;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (map.classList.contains("expanded")) expand();
      else if (selected) reset();
    }
  });
  new ResizeObserver(() => {
    camera = null;
    draw();
  }).observe(map);
  for (const btn of document.querySelectorAll("#flight-book [data-unit]")) {
    btn.onclick = () => {
      unit = btn.dataset.unit;
      for (const control of btn.parentNode.children)
        control.setAttribute("aria-pressed", String(control === btn));
      if (ready) {
        stats();
        renderRows();
      }
    };
  }
  byId("more").onclick = () => {
    limit += 30;
    renderRows();
  };
  search.oninput = filter;
  year.onchange = () => {
    if (ready) filter();
  };
  async function load() {
    const sequence = ++lastRequest;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    if (!ready) status("Loading flights…");
    try {
      const res = await fetch(feed, {
        credentials: "omit",
        signal: controller.signal,
      });
      if (!res.ok) throw Error("Unavailable");
      const data = await res.json();
      if (
        !Array.isArray(data.flights) ||
        !data.places ||
        data.flights.some((f) => !data.places[f.from] || !data.places[f.to])
      )
        throw Error("Invalid flight feed");
      if (sequence !== lastRequest) return;
      places = data.places;
      all = data.flights;
      const previous = year.value;
      year.replaceChildren(new Option("All years", ""));
      const years = [...new Set(all.map((f) => f.date.slice(0, 4)))]
        .sort()
        .reverse();
      for (const y of years) year.add(new Option(y, y));
      if (years.includes(previous)) year.value = previous;
      year.disabled = !years.length;
      byId("searchbox").hidden = !all.length;
      if (!all.length) search.value = "";
      ready = true;
      filter();
    } catch {
      if (sequence !== lastRequest) return;
      ready = false;
      all = [];
      places = {};
      visible = [];
      routes = [];
      codes = [];
      camera = null;
      selected = null;
      byId("searchbox").hidden = true;
      year.disabled = true;
      for (const k of ["count", "hours", "distance", "airports"]) stat(k, "—");
      renderRows();
      draw();
      status("Flight history is temporarily unavailable.", "Retry", load);
    } finally {
      clearTimeout(timeout);
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) load();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) load();
  });
  load();
})();
