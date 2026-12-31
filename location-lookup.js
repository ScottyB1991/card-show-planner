// Manual UK place lookup. Only submitted queries leave the device.
// Sources: https://postcodes.io/docs/ and the OSNI Open Data place names gazetteer.
(function (root, factory) {
  const niPlaces = typeof module === "object" && module.exports ? require("./ni-places.js") : root.CardMapNIPlaces;
  const api = factory(niPlaces || []);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CardMapLocation = api;
})(globalThis, function (niPlaces) {
  "use strict";
  const POSTCODES = "https://api.postcodes.io";
  const UK_COUNTRIES = ["England", "Scotland", "Wales", "Northern Ireland"];
  const PLACE_TYPES = /^(capital city|city|town|village|hamlet|suburban area|other settlement)$/i;
  const FULL = /^(?:GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/;
  const OUTWARD = /^[A-Z]{1,2}\d[A-Z\d]?$/;
  const compactPostcode = value => String(value || "").toUpperCase().replace(/\s+/g, "");
  const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  function classify(value) {
    const compact = compactPostcode(value);
    if (FULL.test(compact)) return { kind: "postcode", code: compact, label: compact.slice(0, -3) + " " + compact.slice(-3) };
    if (OUTWARD.test(compact)) return { kind: "district", code: compact, label: compact };
    if (/\d/.test(value) || !normalize(value)) return { kind: "invalid" };
    const [name, ...qualifiers] = value.trim().split(",").map(v => v.trim()).filter(Boolean);
    return { kind: "town", name, qualifier: qualifiers.join(" "), key: normalize(name) };
  }
  function validCoords(latitude, longitude) {
    return Number.isFinite(latitude) && Number.isFinite(longitude) &&
      latitude >= 49 && latitude <= 61.5 && longitude >= -9 && longitude <= 2.5;
  }
  function choice(latitude, longitude, label, precision, details = "") {
    return validCoords(latitude, longitude) && label ? { latitude, longitude, label, precision, details } : null;
  }
  function matchesEvent(event, query) {
    const raw = String(query || "").trim();
    if (!raw) return true;
    const hay = [event.name, event.city, event.location, event.venue, event.address, event.postcode, event.region].filter(Boolean).join(" ");
    // Match a postcode or its outward district even when the user omits spaces.
    // Do not match HU1 against HU12, for example.
    const code = compactPostcode(raw);
    if (!FULL.test(code) && !OUTWARD.test(code)) return normalize(hay).includes(normalize(raw));
    const postcodes = hay.toUpperCase().match(/\b(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/g) || [];
    return postcodes.some(p => {
      const compact = compactPostcode(p);
      return FULL.test(code) ? compact === code : compact.slice(0, -3) === code;
    });
  }
  async function getJSON(url, fetcher, timeout = 6500) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        (async () => {
          const resp = await fetcher(url, { signal: controller.signal, headers: { Accept: "application/json" } });
          if (resp.status === 404) return null;
          if (!resp.ok) throw new Error("Lookup service unavailable");
          return resp.json();
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error("Lookup timed out")); }, timeout);
        })
      ]);
    } finally { clearTimeout(timer); }
  }
  function matchQualifier(info, qualifier) {
    if (!qualifier) return true;
    const context = normalize(info);
    return normalize(qualifier).split(" ").every(word => context.split(" ").includes(word));
  }
  function dedupe(candidates) {
    const keys = new Set();
    return candidates.filter(item => {
      if (!item) return false;
      const key = [normalize(item.label), item.latitude.toFixed(3), item.longitude.toFixed(3)].join("|");
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    });
  }
  function placeCandidates(rows, query) {
    return (Array.isArray(rows) ? rows : []).flatMap(row => {
      if (!row || !PLACE_TYPES.test(row.local_type || "") || !UK_COUNTRIES.includes(row.country)) return [];
      const names = [row.name_1, row.name_2].filter(Boolean);
      const exact = names.some(name => normalize(name) === query.key);
      const prefix = names.some(name => normalize(name).startsWith(query.key));
      if (!exact && !prefix) return [];
      const details = [row.county_unitary, row.district_borough, row.region, row.country, row.outcode].filter(Boolean).join(", ");
      if (!matchQualifier(details, query.qualifier)) return [];
      const label = [row.name_1, row.county_unitary || row.district_borough, row.country, row.outcode].filter(Boolean).join(", ");
      const item = choice(row.latitude, row.longitude, label, "town centre", details);
      return item ? [{ item, exact }] : [];
    });
  }
  // The bundled, openly licensed OSNI gazetteer avoids cross-origin service
  // failures and covers 336 Northern Irish towns and villages even offline.
  const NI_REFERENCE_TOWNS = new Set(["Belfast","Bangor","Lisburn","Newry","Armagh",
    "Londonderry","Enniskillen","Omagh","Coleraine","Dungannon","Ballymena","Larne",
    "Newtownards","Ballycastle","Limavady","Cookstown","Magherafelt","Downpatrick",
    "Banbridge","Strabane","Ballymoney","Portadown","Lurgan"]);
  function nearestReference(latitude, longitude, name) {
    const candidates = niPlaces.filter(row => NI_REFERENCE_TOWNS.has(row[0]) && row[0] !== name);
    const distance = row => (row[1] - latitude) ** 2 + ((row[2] - longitude) * Math.cos(latitude * Math.PI / 180)) ** 2;
    return candidates.sort((a,b) => distance(a) - distance(b))[0]?.[0] || "";
  }
  function niCandidates(query) {
    const duplicate = new Set(niPlaces.filter((row, i) => niPlaces.findIndex(item => item[0] === row[0]) !== i).map(row=>row[0]));
    return niPlaces.flatMap(([name, latitude, longitude]) => {
      const keys = [normalize(name)];
      if (name === "Londonderry") keys.push("derry");
      const exact = keys.includes(query.key);
      const prefix = keys.some(key => key.startsWith(query.key));
      if (!exact && !prefix) return [];
      const nearby = duplicate.has(name) ? nearestReference(latitude, longitude, name) : "";
      const label = name + (name === "Londonderry" ? " / Derry" : "") +
        (nearby ? " (near " + nearby + ")" : "") + ", Northern Ireland";
      const qualified = !query.qualifier || matchQualifier(label, query.qualifier);
      const item = choice(latitude, longitude, label, "town centre", label);
      // The source does not include counties; if one is entered, offer a
      // choice rather than guessing that the county matches.
      return item ? [{ item, exact: exact && qualified }] : [];
    });
  }
  async function resolve(value, options = {}) {
    const input = classify(String(value || ""));
    const fetcher = options.fetcher || fetch;
    if (input.kind === "invalid") return { status: "invalid", candidates: [] };
    if (input.kind === "postcode" || input.kind === "district") {
      try {
        const endpoint = input.kind === "postcode" ? "postcodes" : "outcodes";
        const body = await getJSON(POSTCODES + "/" + endpoint + "/" + encodeURIComponent(input.code), fetcher);
        const row = body?.result;
        const country = Array.isArray(row?.country) ? row.country : [row?.country];
        const item = row && country.some(c => UK_COUNTRIES.includes(c)) &&
          choice(row.latitude, row.longitude, input.label, input.kind === "postcode" ? "postcode centre" : "postcode district centre");
        return item ? { status: "found", candidates: [item] } : { status: "not-found", candidates: [] };
      } catch (_) { return { status: "unavailable", candidates: [] }; }
    }
    let results = [], unavailable = false;
    const qualifier = normalize(input.qualifier);
    const onlyNI = qualifier === "northern ireland" || qualifier === "ni";
    const niQuery = qualifier === "ni" ? { ...input, qualifier: "Northern Ireland" } : input;
    // Check both the live GB lookup and the bundled NI gazetteer for an
    // unqualified town (e.g. Bangor), so neither jurisdiction is hidden.
    const onlyGB = ["england", "scotland", "wales"].includes(qualifier);
    const searches = [];
    if (!onlyNI) searches.push((async () => {
      try {
        const lookupName = input.key === "hull" ? "Kingston upon Hull" : input.name;
        const body = await getJSON(POSTCODES + "/places?q=" + encodeURIComponent(lookupName) + "&limit=100", fetcher);
        return placeCandidates(body?.result, { ...input, key: normalize(lookupName) });
      } catch (_) { unavailable = true; return []; }
    })());
    if (!onlyGB) searches.push(Promise.resolve(niCandidates(niQuery)));
    results = (await Promise.all(searches)).flat();
    const exact = dedupe(results.filter(r => r.exact).map(r => r.item));
    if (exact.length) return { status: exact.length === 1 ? "found" : "choose", candidates: exact };
    // Known offline town centres and already geocoded event locations are
    // exact-name fallbacks only; do not turn arbitrary text into a postcode.
    const local = options.fallback ? await options.fallback(input, unavailable) : [];
    if (local?.length) return { status: local.length === 1 ? "found" : "choose", candidates: dedupe(local) };
    const partial = dedupe(results.map(r => r.item));
    if (partial.length) return { status: "choose", candidates: partial };
    return { status: unavailable ? "unavailable" : "not-found", candidates: [] };
  }
  return { classify, normalize, validCoords, choice, matchesEvent, resolve, getJSON };
});
