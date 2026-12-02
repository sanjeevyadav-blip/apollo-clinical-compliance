/* Apollo dashboards — read the twice-daily synced copies instead of the live Google Sheets.
   A Google Apps Script copies only the tabs the dashboards use into two light spreadsheets
   every day around 08:00 and 12:30 IST. This file sends every page's Google Sheets (gviz)
   request for one of those tabs to its synced copy. If the synced copy can't be read or is
   still empty, the request falls back to the live sheet, so nothing breaks.
   Past-data (archive) sheets are not listed here and are still read directly. */
(function (root) {
  if (root.APOLLO_SYNC) return;
  var MAIN = "1r60CNVIf0IAnO93Jo6bvBVZW6yzRGbYn4QmZElcDBds";   // Apollo Dashboard Data (synced) - Audits
  var OPS  = "1cnvNnDBecouFoQmSX7TQ_tY2s99aAJGJ905--VyrTmM";   // Apollo Dashboard Data (synced) - Ops
  /* source file id -> [[source gid, source tab name, synced file, synced gid], ...] */
  var MAP = {
    "1GUocnux4UV3hDTs0fgQuRF9HHN1VJo4sj1j2kd4YkMA": [          // Revised Audit Sheet - QT_updated
      ["1450256701", "Merge Overall Sheet", MAIN, 1007],
      ["324972189", "Non Pharma Audit Sheet", MAIN, 1008],
      ["0", "PDS Audit Sheet", MAIN, 1009],
      ["849247866", "WLP_Audit_BS WLP Audits_Import", MAIN, 1010],
      ["1491140796", "WLP_Audit_PDS-Mounjaro_Import", MAIN, 1011]],
    "15S35EFbog1e00UwEByq0bQomvaw5OaBrHCkib_vHXzQ": [          // WLP Audits
      ["1328268744", "PDS-Mounjaro", MAIN, 1001],
      ["1348901453", "BS WLP Audits", MAIN, 1002]],
    "1AACuecSEz3JvPZPSwpzCj6XVWEkF8kY6NWlYHGZi7cY": [          // PDS Cancellations - Audit Sheet_updated
      ["909502922", "PDS Cancellation Sheet", MAIN, 1003],
      ["796650823", "PDS_Cancellation_Sheet_2", MAIN, 1004]],
    "1vIZ-sIvDExXL8euub4Rh6opkHjqR5ANwuO5yeFFJzVo": [          // login hours (from PDS System Supply)
      [null, "Doctors", MAIN, 1005],
      [null, "LoginDaily", MAIN, 1006]],
    "1NKOgta897n5SJH38fx-Q3rGiCmfd-x0zEUuAliVhhG4": [          // Patient escalation Tickets - Audit
      ["2075545445", "Tickets 2026", OPS, 2001]],
    "19utnwA01R-poW79N2RlkzbzrTHdozns6Jo8TQjGMjqw": [          // CS_MOM
      ["0", "Sheet1", OPS, 2002]],
    "1NQ7mxCPLjjHOM_R_s1QPGo4nUMTs03xfIa3S_eN6Ey8": [          // Trainer Acknowledgement (Responses)
      ["456645703", "Form Responses 1", OPS, 2003]],
    "1ZpL8LwvgG_QNeSbqKtQ5SAmL8wrLg2cbfsXt-AfeDmM": [          // CSAT Rating & Patient Review
      ["1513006442", "Negative Review Appointments", OPS, 2004]],
    "1EaxJ4Y6f2o3g9d5r5-HOnvsjRCGrD8sDAEPyY6lRP3Y": [          // Ms. Mubaraka Consults Tracker
      ["126456079", "GLP1 Leads", OPS, 2005]],
    "1KlB3BOa5VRWux7_6ZTJyP13rA9SRtYoLrBjvtLUcaKU": [          // Doctor Tickets
      ["1767514440", "Orders", OPS, 2006],
      ["0", "Data", OPS, 2007],
      ["544383008", "Medicine", OPS, 2008]],
    "10uJxWSe0jWpfuJRA5girKGafhm7y_GLEw1tW5zz_hHg": [          // Total_Consults
      ["1752463132", "Extract 1", OPS, 2009]]
  };
  var stats = {synced: 0, fallback: 0, direct: 0};

  /* gviz URL of a listed tab -> the same request against the synced copy (or null) */
  function syncedUrl(url) {
    var m = String(url).match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)\/gviz\/tq\?(.*)$/);
    if (!m || !MAP[m[1]]) return null;
    var parts = m[2].split("&"), gid = null, sheet = null, keep = [];
    parts.forEach(function (p) {
      var k = p.split("=")[0];
      if (k === "gid") gid = decodeURIComponent(p.slice(4));
      else if (k === "sheet") sheet = decodeURIComponent(p.slice(6).replace(/\+/g, " "));
      else keep.push(p);
    });
    var hit = null;
    MAP[m[1]].forEach(function (e) {
      if (hit) return;
      if (gid !== null && e[0] !== null && gid === e[0]) hit = e;
      else if (sheet !== null && sheet.trim().toLowerCase() === e[1].toLowerCase()) hit = e;
    });
    if (!hit) return null;
    return "https://docs.google.com/spreadsheets/d/" + hit[2] + "/gviz/tq?" + keep.concat("gid=" + hit[3]).join("&");
  }

  /* true when a synced reply has no usable data (tab not filled yet, or an error page) */
  function emptyOrError(text) {
    var t = String(text || "");
    if (!t.trim()) return true;
    if (/^\s*<(!doctype|html)/i.test(t)) return true;
    if (/^\s*\{\s*"version"/.test(t) && /"status"\s*:\s*"error"/.test(t)) return true;   // csv-mode error reply
    if (/google\.visualization\.Query\.setResponse/.test(t)) {
      if (/"status"\s*:\s*"error"/.test(t)) return true;
      try {                                   // a never-filled tab: no rows and no column labels
        var j = JSON.parse(t.replace(/^[^(]*\(/, "").replace(/\);?\s*$/, ""));
        var tb = j.table || {};
        if (!(tb.rows || []).length && !(tb.cols || []).some(function (c) { return c && c.label; })) return true;
      } catch (e) {}
    }
    return false;
  }

  var nativeFetch = root.fetch && root.fetch.bind(root);
  if (!nativeFetch) return;
  root.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url);
    var su = url ? syncedUrl(url) : null;
    if (!su) { if (url && /docs\.google\.com\/spreadsheets/.test(url)) stats.direct++; return nativeFetch(input, init); }
    return nativeFetch(su, init).then(function (r) {
      if (!r.ok) throw new Error("synced http " + r.status);
      return r.text().then(function (t) {
        if (emptyOrError(t)) throw new Error("synced copy empty");
        stats.synced++;
        return new Response(t, {status: 200, statusText: "OK", headers: {"Content-Type": r.headers.get("Content-Type") || "text/plain"}});
      });
    }).catch(function (e) {
      if (init && init.signal && init.signal.aborted) throw e;
      stats.fallback++;
      return nativeFetch(input, init);
    });
  };

  root.APOLLO_SYNC = {
    main: MAIN, ops: OPS, stats: stats, url: syncedUrl,
    /* when the synced copies were last refreshed (from the _meta tab), e.g. "2026-12-02 12:31" */
    lastSync: function () {
      return nativeFetch("https://docs.google.com/spreadsheets/d/" + MAIN + "/gviz/tq?tqx=out:csv&gid=1000&range=B1&headers=0&_ts=" + Date.now(), {cache: "no-store"})
        .then(function (r) { return r.ok ? r.text() : ""; })
        .then(function (t) { t = String(t).replace(/"/g, "").trim(); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t : null; })
        .catch(function () { return null; });
    }
  };
})(typeof window !== "undefined" ? window : this);
