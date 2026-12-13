// gs(fn, ...args) → Promise of the backend's answer. One POST per call; the access key travels in the body.
// The key is asked once per browser and kept in localStorage (it is created in the sheet: menu Inbox → Create API key).
// "text/plain" keeps the request "simple", so the browser sends no CORS preflight (Apps Script cannot answer one).
(function () {
  const KEY = "djadmin_key";
  const cfg = window.DJADMIN || {};
  function getKey() {
    let k = localStorage.getItem(KEY);
    if (!k) { k = (prompt("Access key (sheet menu: Inbox → Create API key)") || "").trim(); if (k) localStorage.setItem(KEY, k); }
    return k;
  }
  window.gs = async function (fn, ...args) {
    const key = getKey();
    if (!key) throw new Error("No access key");
    const res = await fetch(cfg.API_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ fn, args, key }) });
    let j;
    try { j = await res.json(); } catch (e) { throw new Error("The backend did not answer (is API_URL in config.js right, and the web app deployed for anyone?)"); }
    if (!j.ok) { if (j.error === "unauthorized") localStorage.removeItem(KEY); throw new Error(j.error); }
    return j.result;
  };
})();
