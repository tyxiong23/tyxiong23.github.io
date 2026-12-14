(() => {
  "use strict";
  const body = document.querySelector("#flight-years tbody");
  if (!body) return;
  const formatter = new Intl.NumberFormat("en-US");
  const svgNS = "http://www.w3.org/2000/svg";

  // One SVG scale per metric. Keep the exact value as accessible table text.
  function metric(row, value, maximum, series) {
    const cell = document.createElement("span");
    cell.className = "fy-meter";
    const chart = document.createElementNS(svgNS, "svg");
    chart.setAttribute("aria-hidden", "true");
    chart.setAttribute("focusable", "false");
    for (const [kind, width] of [["track", 100], [series, 100 * value / maximum]]) {
      const bar = document.createElementNS(svgNS, "rect");
      bar.setAttribute("class", "fy-" + kind);
      bar.setAttribute("width", width + "%");
      bar.setAttribute("height", "100%");
      bar.setAttribute("rx", "4");
      chart.append(bar);
    }
    cell.append(chart, formatter.format(value));
    row.insertCell().append(cell);
  }
  function render(years) {
    if (!Array.isArray(years) || !years.every((entry) =>
      entry && typeof entry.year === "string" && /^\d{4}$/.test(entry.year) &&
      Number.isSafeInteger(entry.count) && entry.count > 0 &&
      Number.isSafeInteger(entry.km) && entry.km >= 0
    )) return;
    const maxCount = Math.max(1, ...years.map((entry) => entry.count));
    const maxKm = Math.max(1, ...years.map((entry) => entry.km));
    const table = document.createDocumentFragment();
    for (const { year, count, km } of years) {
      const row = document.createElement("tr");
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = year;
      row.append(name);
      metric(row, count, maxCount, "count");
      metric(row, km, maxKm, "km");
      table.append(row);
    }
    body.replaceChildren(table);
  }

  // The static annual snapshot also works without JavaScript or a network.
  const snapshot = Array.from(body.rows, ({cells}) => ({
    year: cells[0].textContent.trim(),
    count: Number(cells[1].textContent),
    km: Number(cells[2].textContent),
  }));
  render(snapshot);
  async function refresh() {
    try {
      const response = await fetch(
        "https://flightlog-tx27.roundbow22.chatgpt.site/api/public-flights",
        { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" }
      );
      if (response.ok) render((await response.json()).years);
    } catch {
      // Keep the last available annual totals.
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  refresh();
})();
