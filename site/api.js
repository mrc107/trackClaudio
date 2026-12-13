// gs(fn, ...args) → Promise of the backend's answer. One POST per call to the same-origin worker, which adds the secret key.
(function () {
  const cfg = window.DJADMIN || {};
  window.gs = async function (fn, ...args) {
    const res = await fetch(cfg.API_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fn, args }) });
    let j;
    try { j = await res.json(); } catch (e) { throw new Error(res.status === 401 || res.status === 403 ? "Not signed in: reload the page" : "The backend did not answer (" + res.status + ")"); }
    if (!j.ok) throw new Error(j.error);
    return j.result;
  };
})();
