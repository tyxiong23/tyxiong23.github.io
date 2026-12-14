(() => {
  "use strict";
  const body = document.querySelector("#flight-years tbody");
  if (!body) return;
  const format = new Intl.NumberFormat("en-US");
  function render(years) {
    if (!Array.isArray(years) || !years.every((entry) =>
      entry && /^\d{4}$/.test(entry.year) &&
      Number.isSafeInteger(entry.count) && entry.count > 0 &&
      Number.isSafeInteger(entry.km) && entry.km >= 0
    )) return;
    const peak = Math.max(1, ...years.map((entry) => entry.km));
    const table = document.createDocumentFragment();
    for (const { year, count, km } of years) {
      const row = document.createElement("tr");
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = year;
      row.append(name);
      row.insertCell().textContent = format.format(count);
      const distance = document.createElement("span");
      distance.className = "fy-distance";
      const track = document.createElement("span");
      track.className = "fy-track";
      track.setAttribute("aria-hidden", "true");
      const bar = document.createElement("span");
      bar.style.width = (100 * km / peak) + "%";
      track.append(bar);
      distance.append(track, format.format(km));
      row.insertCell().append(distance);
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
