const $ = (s) => document.querySelector(s);
const icons = {
  cpu: "M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  gpu: "M2 5h20v13H2z M8 18v2h8v-2 M17 11.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M5 10h2m-2 3h2",
  ram: "M2 6h20v10H2z M6 10v2m4-2v2m4-2v2m4-2v2M5 16v2m4-2v2m6-2v2m4-2v2",
  down: "M7 3v18m-5-5 5 5 5-5M17 21V3m-5 5 5-5 5 5",
  play: "M3 5v14l10-7z M16 5v14m5-14v14",
  sound: "M3 9h4l5-5v16l-5-5H3z M16 9l6 6m0-6-6 6",
  calc: "M5 2h14v20H5z M9 6h6M9 11h.2M12 11h.2M15 11h.2M9 15h.2M12 15h.2M15 15v3M9 18h.2M12 18h.2",
  link: "M14 3h7v7m0-7L10 14M9 5H3v16h16v-6",
};
const icon = (k) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
  (Object.hasOwn(icons, k) ? icons[k] : icons.link) +
  '"/></svg>';
const fields = ["cpu", "gpu", "ram", "down"];
const historyData = [];
for (const [i, name] of ["CPU", "GPU", "Memory", "Network"].entries()) {
  $("#cards").insertAdjacentHTML(
    "beforeend",
    `<article><div class="title">${icon(fields[i])}${name}</div><div class="value"></div><div class="detail"></div><svg class="chart" viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="g${i}" x2="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".35"/><stop offset="100%" stop-color="var(--accent)" stop-opacity=".02"/></linearGradient></defs><path fill="url(#g${i})"/><path stroke="var(--accent)" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg></article>`,
  );
}
function speed(n) {
  if (n == null) return ["—", ""];
  const i = n >= 1048576 ? 2 : n >= 1024 ? 1 : 0;
  return [
    (n / 1024 ** i).toFixed(i === 2 ? 1 : 0),
    ["B/s", "KiB/s", "MiB/s"][i],
  ];
}
function render(m) {
  historyData.push(m);
  if (historyData.length > 60) historyData.shift();
  $("meter").value = m.disk ?? 0;
  $("#disk").textContent = m.disk == null ? "—" : Math.round(m.disk) + "%";
  document.querySelectorAll("article").forEach((el, i) => {
    const k = fields[i],
      v = m[k],
      temp = m[k + "Temp"];
    const [value, unit] =
      i === 3 ? speed(v) : v == null ? ["—", ""] : [Math.round(v), "%"];
    el.querySelector(".value").innerHTML = value + "<span>" + unit + "</span>";
    el.querySelector(".detail").textContent =
      i === 3
        ? "↑ " + speed(m.up).join(" ")
        : i === 2
          ? m.ramUsed == null || !m.ramTotal
            ? "—"
            : (m.ramUsed / 2 ** 30).toFixed(1) +
              " / " +
              (m.ramTotal / 2 ** 30).toFixed(1) +
              " GiB"
          : temp == null
            ? "Temp —"
            : Math.round(temp) + " °C";
    const values = historyData.map((x) => x[k]);
    const max = i === 3 ? Math.max(1024, ...values) * 1.12 : 100;
    const paths = el.querySelectorAll(".chart path");
    const line =
      v == null
        ? ""
        : "M" +
          values
            .map((n, j) =>
              [
                ((60 - values.length + j) * 300) / 59,
                97 - (94 * (n ?? 0)) / max,
              ].join(","),
            )
            .join(" L");
    paths[1].setAttribute("d", line);
    paths[0].setAttribute(
      "d",
      line
        ? line + " L300 100 H" + ((60 - values.length) * 300) / 59 + " Z"
        : "",
    );
  });
}
let timer;
function toast(text) {
  clearTimeout(timer);
  $("output").textContent = text;
  $("output").hidden = false;
  timer = setTimeout(() => ($("output").hidden = true), 1800);
}
function clock() {
  $("time").textContent = new Date().toTimeString().slice(0, 5);
}
clock();
setInterval(clock, 5000);
$("#full").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast("Fullscreen unavailable");
  }
};
const token = location.hash.slice(1) || localStorage.getItem("pulsepad");
history.replaceState(null, "", "/");
function connect() {
  const ws = new WebSocket("ws://" + location.host + "/live");
  ws.onopen = () => ws.send(JSON.stringify({ token }));
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.actions) {
      localStorage.setItem("pulsepad", token);
      $("#intro").hidden = true;
      $("#board").hidden = false;
      $("#state").textContent = "Live";
      $("#state").className = "live";
      $("#actions").replaceChildren();
      for (const a of msg.actions) {
        const b = document.createElement("button");
        b.innerHTML = icon(a.icon);
        b.append(a.label);
        b.onclick = () => {
          if (
            ws.readyState === 1 &&
            (!a.confirm || confirm("Run " + a.label + "?"))
          )
            ws.send(JSON.stringify({ id: a.id }));
        };
        $("#actions").append(b);
      }
    }
    if (msg.metrics) render(msg.metrics);
    if (msg.status) toast(msg.status);
  };
  ws.onclose = (e) => {
    document
      .querySelectorAll("#actions button")
      .forEach((b) => (b.disabled = true));
    $("#state").textContent = "Offline";
    $("#state").className = "";
    if (e.code === 4001) {
      $("#board").hidden = true;
      $("#intro").hidden = false;
      localStorage.removeItem("pulsepad");
      $("#message").textContent =
        "Pair again with the current QR code on your PC.";
      return;
    }
    $("#message").textContent = "Reconnecting to your PC…";
    setTimeout(connect, 2000);
  };
}
if (token) connect();
