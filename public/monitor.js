/* Nexelt Website Manager Agent client monitor.
 * Copy the snippet from a website's Client Signals tab. This file collects
 * anonymous Core Web Vitals and, when enabled, renders a feedback / bug widget.
 * It never reads cookies, form fields or customer data.
 */
(function () {
  if (window.__nwmaMonitorLoaded) return;
  window.__nwmaMonitorLoaded = true;

  var script =
    document.currentScript ||
    (function () {
      var all = document.querySelectorAll('script[src*="monitor.js"]');
      return all.length ? all[all.length - 1] : null;
    })();
  if (!script) return;

  var src;
  try {
    src = new URL(script.src, window.location.href);
  } catch (error) {
    return;
  }

  var key = src.searchParams.get("key");
  if (!key) return;
  var endpoint = src.origin + "/api/public/";
  var widgetEnabled = src.searchParams.get("widget") === "1" || script.getAttribute("data-widget") === "1";

  var values = {};
  var sent = false;

  function path() {
    return (window.location.pathname || "/") + (window.location.search || "");
  }

  function record(name, value) {
    if (typeof value !== "number" || !isFinite(value) || value < 0) return;
    values[name] = Math.round(value * 1000) / 1000;
  }

  function observe(type, callback) {
    try {
      var observer = new PerformanceObserver(function (list) {
        callback(list.getEntries());
      });
      observer.observe({ type: type, buffered: true });
    } catch (error) {
      /* Browser does not support this entry type. */
    }
  }

  observe("largest-contentful-paint", function (entries) {
    var last = entries[entries.length - 1];
    if (last) record("LCP", last.startTime);
  });

  observe("paint", function (entries) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].name === "first-contentful-paint") record("FCP", entries[i].startTime);
    }
  });

  var cls = 0;
  observe("layout-shift", function (entries) {
    for (var i = 0; i < entries.length; i++) {
      if (!entries[i].hadRecentInput) cls += entries[i].value;
    }
    record("CLS", cls);
  });

  observe("event", function (entries) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].duration && (!values.INP || entries[i].duration > values.INP)) {
        record("INP", entries[i].duration);
      }
    }
  });

  function readNavigation() {
    try {
      var nav = performance.getEntriesByType("navigation")[0];
      if (nav) record("TTFB", nav.responseStart);
    } catch (error) {
      /* Older browser. */
    }
  }

  function device() {
    var width = window.innerWidth || document.documentElement.clientWidth || 0;
    if (width < 768) return "mobile";
    if (width < 1024) return "tablet";
    return "desktop";
  }

  function connection() {
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return conn && conn.effectiveType ? String(conn.effectiveType).slice(0, 20) : null;
  }

  function flush() {
    if (sent) return;
    readNavigation();
    var metrics = [];
    for (var name in values) {
      if (Object.prototype.hasOwnProperty.call(values, name)) {
        metrics.push({ name: name, value: values[name], path: path() });
      }
    }
    if (!metrics.length) return;
    sent = true;
    var payload = JSON.stringify({
      key: key,
      path: path(),
      device: device(),
      connection: connection(),
      metrics: metrics,
    });
    try {
      var blob = new Blob([payload], { type: "text/plain;charset=UTF-8" });
      if (navigator.sendBeacon && navigator.sendBeacon(endpoint + "rum", blob)) return;
    } catch (error) {
      /* Fall through to fetch. */
    }
    try {
      fetch(endpoint + "rum", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: payload,
        keepalive: true,
        credentials: "omit",
      }).catch(function () {});
    } catch (error) {
      /* Telemetry must never break the host page. */
    }
  }

  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("load", function () {
    readNavigation();
    setTimeout(flush, 12000);
  });

  if (!widgetEnabled || !document.body) {
    if (widgetEnabled) document.addEventListener("DOMContentLoaded", function () {
      if (widgetEnabled) initWidget();
    });
    return;
  }
  initWidget();

  function initWidget() {
    if (document.getElementById("nwma-client-widget")) return;

    var style = document.createElement("style");
    style.textContent =
      "#nwma-client-widget{position:fixed;right:18px;bottom:18px;z-index:2147483000;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}" +
      "#nwma-client-widget *{box-sizing:border-box}" +
      "#nwma-launcher{display:flex;align-items:center;gap:7px;border:0;border-radius:999px;background:#1c6ff5;color:#fff;font-size:13px;font-weight:600;padding:11px 16px;box-shadow:0 8px 24px rgba(15,23,42,.22);cursor:pointer}" +
      "#nwma-panel{display:none;width:min(330px,calc(100vw - 24px));max-height:calc(100vh - 88px);overflow:auto;margin-bottom:10px;border:1px solid #e2e8f0;border-radius:16px;background:#fff;color:#0f172a;box-shadow:0 18px 50px rgba(15,23,42,.24);padding:16px}" +
      "#nwma-panel.open{display:block}" +
      "#nwma-panel h3{margin:0 0 2px;font-size:14px}" +
      "#nwma-panel p{margin:0 0 10px;color:#64748b;font-size:11px;line-height:1.5}" +
      "#nwma-panel .nwma-scores{display:grid;grid-template-columns:repeat(11,1fr);gap:3px;margin:8px 0 10px}" +
      "#nwma-panel .nwma-score{border:1px solid #cbd5e1;background:#f8fafc;color:#475569;border-radius:5px;padding:5px 0;font-size:10px;cursor:pointer}" +
      "#nwma-panel .nwma-score.sel{background:#1c6ff5;border-color:#1c6ff5;color:#fff;font-weight:700}" +
      "#nwma-panel textarea,#nwma-panel input{width:100%;border:1px solid #cbd5e1;border-radius:8px;padding:7px 9px;font:inherit;font-size:11px;margin-bottom:6px;background:#fff;color:#0f172a}" +
      "#nwma-panel textarea{min-height:62px;resize:vertical}" +
      "#nwma-panel .nwma-send{width:100%;border:0;border-radius:8px;background:#1c6ff5;color:#fff;padding:8px;font-size:11px;font-weight:700;cursor:pointer}" +
      "#nwma-panel .nwma-send:disabled{opacity:.6;cursor:default}" +
      "#nwma-panel .nwma-sep{border-top:1px solid #e2e8f0;margin:12px 0 10px}" +
      "#nwma-panel .nwma-status{min-height:14px;color:#16a34a;font-size:10px;margin-top:5px}" +
      "#nwma-panel .nwma-status.err{color:#dc2626}" +
      "@media (prefers-color-scheme:dark){#nwma-panel{background:#0f172a;color:#f8fafc;border-color:#334155}#nwma-panel p{color:#94a3b8}#nwma-panel .nwma-score{background:#1e293b;color:#cbd5e1;border-color:#475569}#nwma-panel textarea,#nwma-panel input{background:#1e293b;border-color:#475569;color:#f8fafc}}";
    document.head.appendChild(style);

    var root = document.createElement("div");
    root.id = "nwma-client-widget";

    var panel = document.createElement("div");
    panel.id = "nwma-panel";
    panel.innerHTML =
      "<h3>Share feedback</h3><p>How likely are you to recommend this website? (0–10)</p>" +
      '<div class="nwma-scores"></div>' +
      '<textarea data-feedback-comment maxlength="2000" placeholder="Anything we should improve? (optional)"></textarea>' +
      '<button class="nwma-send" data-feedback-send>Send feedback</button>' +
      '<div class="nwma-status" data-feedback-status></div>' +
      '<div class="nwma-sep"></div><h3>Report a bug</h3><p>Tell us what went wrong and we will investigate.</p>' +
      '<textarea data-bug-description maxlength="5000" placeholder="What happened? Include the page and steps if possible."></textarea>' +
      '<input data-bug-name maxlength="120" placeholder="Your name (optional)" />' +
      '<input data-bug-email maxlength="200" type="email" placeholder="Email for follow-up (optional)" />' +
      '<button class="nwma-send" data-bug-send>Submit bug report</button>' +
      '<div class="nwma-status" data-bug-status></div>';

    var launcher = document.createElement("button");
    launcher.id = "nwma-launcher";
    launcher.type = "button";
    launcher.textContent = "Feedback";
    launcher.setAttribute("aria-label", "Share feedback or report a bug");

    root.appendChild(panel);
    root.appendChild(launcher);
    document.body.appendChild(root);

    var score = null;
    var scores = panel.querySelector(".nwma-scores");
    for (var i = 0; i <= 10; i++) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "nwma-score";
      button.textContent = String(i);
      button.setAttribute("data-score", String(i));
      button.addEventListener("click", function (event) {
        score = Number(event.currentTarget.getAttribute("data-score"));
        var nodes = scores.querySelectorAll(".nwma-score");
        for (var j = 0; j < nodes.length; j++) nodes[j].classList.toggle("sel", Number(nodes[j].getAttribute("data-score")) === score);
      });
      scores.appendChild(button);
    }

    launcher.addEventListener("click", function () {
      panel.classList.toggle("open");
      launcher.textContent = panel.classList.contains("open") ? "Close" : "Feedback";
    });

    function post(kind, payload, statusNode, button) {
      button.disabled = true;
      statusNode.className = "nwma-status";
      statusNode.textContent = "Sending…";
      fetch(endpoint + kind, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(payload),
        credentials: "omit",
      })
        .then(function (response) {
          return response.json().then(function (body) {
            if (!response.ok) throw new Error((body && body.error && body.error.message) || "Could not send");
            return body;
          });
        })
        .then(function () {
          statusNode.textContent = "Thank you — your message was received.";
          button.disabled = false;
        })
        .catch(function (error) {
          statusNode.className = "nwma-status err";
          statusNode.textContent = error.message || "Could not send. Please try again.";
          button.disabled = false;
        });
    }

    panel.querySelector("[data-feedback-send]").addEventListener("click", function (event) {
      var statusNode = panel.querySelector("[data-feedback-status]");
      if (score === null) {
        statusNode.className = "nwma-status err";
        statusNode.textContent = "Choose a score from 0 to 10 first.";
        return;
      }
      post(
        "feedback",
        {
          key: key,
          score: score,
          comment: panel.querySelector("[data-feedback-comment]").value.trim() || null,
          pageUrl: path(),
        },
        statusNode,
        event.currentTarget
      );
    });

    panel.querySelector("[data-bug-send]").addEventListener("click", function (event) {
      var statusNode = panel.querySelector("[data-bug-status]");
      var description = panel.querySelector("[data-bug-description]").value.trim();
      if (description.length < 5) {
        statusNode.className = "nwma-status err";
        statusNode.textContent = "Please describe the problem first.";
        return;
      }
      post(
        "bug-report",
        {
          key: key,
          description: description,
          pageUrl: path(),
          name: panel.querySelector("[data-bug-name]").value.trim() || null,
          email: panel.querySelector("[data-bug-email]").value.trim() || null,
        },
        statusNode,
        event.currentTarget
      );
    });
  }
})();
