const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const file = path.join(__dirname, "../location-lookup.js");
function fresh() { delete require.cache[require.resolve(file)]; return require(file); }
const json = result => ({ ok: true, status: 200, json: async () => ({ result }) });
const geojson = features => ({ ok: true, status: 200, json: async () => ({ type: "FeatureCollection", features }) });
function place(name, country, region, outcode, latitude, longitude, type = "Town", alternate = null) {
  return { name_1: name, name_2: alternate, country, region, county_unitary: region, outcode, latitude, longitude, local_type: type };
}
const niBangor = { geometry: { type: "Point", coordinates: [-5.67, 54.66] }, properties: { PLACE_NAME: "Bangor", COUNTY: "Down" } };
function mock({ gb = [], ni = [], code = null, niFailure = false, failure = false } = {}) {
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (failure) throw Error("offline");
    if (url.includes("spatialni.gov.uk")) {
      if (niFailure) throw Error("offline");
      return geojson(ni);
    }
    if (url.includes("/places?")) return json(gb);
    if (code == null) return { status: 404, ok: false };
    return json(code);
  };
  return { fetcher, calls };
}

test("full postcode and outward code recognition accepts spaces and case", () => {
  const { classify } = fresh();
  for (const value of ["hu1 2ps", "HU12PS", " HU1   2ps "]) {
    assert.equal(classify(value).kind, "postcode");
    assert.equal(classify(value).label, "HU1 2PS");
  }
  assert.equal(classify("sw1a").kind, "district");
  assert.equal(classify("BT48").kind, "district");
  assert.equal(classify("Stoke-on-Trent").kind, "town");
  assert.equal(classify("Bridlington").kind, "town");
  assert.equal(classify("AB123XYZ").kind, "invalid");
});
test("full postcode uses exact endpoint, not an area centre", async () => {
  const api = fresh(), m = mock({ code: { latitude: 53.740, longitude: -0.34, country: "England" } });
  const result = await api.resolve(" hu1 2ps ", m);
  assert.equal(result.status, "found");
  assert.equal(result.candidates[0].label, "HU1 2PS");
  assert.equal(result.candidates[0].precision, "postcode centre");
  assert.equal(m.calls[0], "https://api.postcodes.io/postcodes/HU12PS");
});
test("previously unsupported district and Northern Irish full code use postcode API", async () => {
  const api = fresh();
  const district = mock({ code: { latitude: 57.18, longitude: -2.15, country: ["Scotland"] } });
  assert.equal((await api.resolve("ab22", district)).candidates[0].precision, "postcode district centre");
  assert.equal(district.calls[0], "https://api.postcodes.io/outcodes/AB22");
  const ni = mock({ code: { latitude: 54.99, longitude: -7.32, country: "Northern Ireland" } });
  assert.equal((await api.resolve("bt48 6dq", ni)).status, "found");
  assert.equal(ni.calls[0], "https://api.postcodes.io/postcodes/BT486DQ");
});
test("invalid and unknown postcodes are never mapped to a guessed area", async () => {
  const api = fresh(), m = mock();
  assert.equal((await api.resolve("HU99 9ZZ", m)).status, "not-found");
  assert.equal((await api.resolve("HU1 XX", m)).status, "invalid");
  assert.equal(m.calls.length, 1);
});
test("unlisted towns use gazetteer coordinates, including Welsh alternate names", async () => {
  const api = fresh(), m = mock({ gb: [place("Bridlington", "England", "East Riding of Yorkshire", "YO15", 54.09, -0.19)] });
  const out = await api.resolve("Bridlington", m);
  assert.equal(out.status, "found");
  assert.equal(out.candidates[0].latitude, 54.09);
  const w = mock({ gb: [place("Y Trallwng", "Wales", "Powys", "SY21", 52.66, -3.15, "Town", "Welshpool")] });
  assert.equal((await api.resolve("Welshpool", w)).status, "found");
});
test("two towns with same name can be picked; county qualifier narrows", async () => {
  const api = fresh(), gb = [place("Newport", "Wales", "Newport", "NP20", 51.59, -3), place("Newport", "England", "Isle of Wight", "PO30", 50.70, -1.3)];
  const m = mock({ gb });
  assert.equal((await api.resolve("Newport", m)).status, "choose");
  const result = await api.resolve("Newport, Isle of Wight", m);
  assert.equal(result.status, "found");
  assert.match(result.candidates[0].label, /Isle of Wight/);
});
test("NI and GB ambiguity is surfaced and NI qualifier searches only the NI gazetteer", async () => {
  const api = fresh(), m = mock({ gb: [place("Bangor", "Wales", "Gwynedd", "LL57", 53.22, -4.13, "City")], ni: [niBangor] });
  const result = await api.resolve("Bangor", m);
  assert.equal(result.status, "choose");
  assert.equal(result.candidates.length, 2);
  const ni = await api.resolve("Bangor, Northern Ireland", mock({ failure: true }));
  assert.equal(ni.status, "found");
  assert.match(ni.candidates[0].label, /Northern Ireland/);
  assert.equal(m.calls.filter(url => url.includes("spatialni.gov.uk")).length, 0);
  const saved = await api.resolve("Derry, Northern Ireland", mock({ failure: true }));
  assert.equal(saved.status, "found");
  assert.match(saved.candidates[0].label, /Londonderry/);
  assert.ok(Math.abs(saved.candidates[0].latitude - 54.995) < 0.002);
  assert.equal(require("../ni-places.js").length, 336);
});
test("prefix only suggests rather than setting wrong nearest location", async () => {
  const api = fresh(), m = mock({ gb: [place("Bridlington", "England", "East Riding of Yorkshire", "YO15", 54.09, -0.19)] });
  const result = await api.resolve("Bridl", m);
  assert.equal(result.status, "choose");
  assert.equal(result.candidates.length, 1);
});
test("offline town fallback remains clearly approximate, unknown towns are not guessed", async () => {
  const api = fresh(), m = mock({ failure: true });
  assert.equal((await api.resolve("Hulll", m)).status, "unavailable");
  const result = await api.resolve("Hull", { ...m, fallback: async input => input.key === "hull" ? [api.choice(53.74, -0.33, "Hull", "approximate town centre (offline fallback)")] : [] });
  assert.equal(result.status, "found");
  assert.match(result.candidates[0].precision, /offline/);
});
test("invalid coordinates and non-UK places are not accepted", async () => {
  const api = fresh();
  const m = mock({ gb: [place("York", "England", "York", "YO1", null, -1), place("York", "United States", "New York", "YO1", 54, -1)] });
  assert.equal((await api.resolve("York", m)).status, "not-found");
  assert.equal((await api.resolve("HU1", mock({ code: { latitude: 0, longitude: 0, country: ["England"] } }))).status, "not-found");
});
test("event search handles town punctuation, addresses, full and district postcodes", () => {
  const { matchesEvent } = fresh();
  const event = { name: "Show", location: "Newark-on-Trent", address: "Hall, Newark, NG24 3NH" };
  assert.ok(matchesEvent(event, "newark on trent"));
  assert.ok(matchesEvent(event, "ng243nh"));
  assert.ok(matchesEvent(event, "NG24"));
  assert.ok(!matchesEvent(event, "NG2"));
  assert.ok(!matchesEvent(event, "NG24 3XX"));
  assert.ok(!matchesEvent({ address: "Hall HU12 8AA" }, "HU1"));
});

test("manual location UI keeps selected location, restores it and ignores stale requests", async () => {
  const fs = require("node:fs"), vm = require("node:vm");
  const source = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
  function node() {
    return { value:"", hidden:true, disabled:false, textContent:"", children:[],
      attributes:{}, classList:{toggle(){}}, setAttribute(k,v){this.attributes[k]=v;}, removeAttribute(k){delete this.attributes[k];},
      replaceChildren(){this.children=[];this.value="";}, appendChild(c){this.children.push(c);}, focus(){} };
  }
  const ids = Object.fromEntries(["placeInput","placeBtn","placeResults","placeResultsWrap","clearLocationBtn","locationStatus"].map(id=>[id,node()]));
  const storage = new Map(), api = fresh();
  const hull = api.choice(53.74,-0.34,"HU1 2PS","postcode centre");
  const reading = api.choice(51.38,-1.02,"Reading, Berkshire","town centre");
  let pending, result = { status:"found", candidates:[hull] }, renders=0;
  api.resolve = async () => pending ? pending : result;
  const ctx = vm.createContext({
    CardMapLocation: api, $: id => ids[id], document:{createElement:node},
    localStorage: {getItem:key => storage.get(key)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    render:()=>renders++, userLocation:null,userPlace:"",locationRequestId:0,placeChoices:[],
    SAVED_PLACE_KEY:"resolution", currentEvents:[],PLACE_CENTRES:{},postcodeCoordinates:new Map()
  });
  vm.runInContext(source.slice(source.indexOf("function setLocationStatus"),source.indexOf("async function signInOrSignUp")), ctx);
  ids.placeInput.value="hu12ps";
  await ctx.useEnteredPlace();
  assert.equal(ctx.userLocation.latitude,hull.latitude);
  assert.equal(ids.placeInput.value,"HU1 2PS");
  assert.match(ids.locationStatus.textContent,/postcode centre/);
  assert.equal(storage.get("csp_user_place"),"HU1 2PS");
  result={ status:"not-found",candidates:[] };
  ids.placeInput.value="HU99 9ZZ";
  await ctx.useEnteredPlace();
  assert.equal(ctx.userLocation.latitude,hull.latitude);
  assert.match(ids.locationStatus.textContent,/previous distance sorting/);
  // Restoring a prior successful lookup uses the correct result, not a prefix.
  ctx.userLocation=null; ctx.locationRequestId=0;
  ctx.restoreEnteredPlace();
  assert.equal(ctx.userLocation.latitude,hull.latitude);
  let release;
  pending=new Promise(r=>release=r);
  ids.placeInput.value="Reading";
  const stale=ctx.useEnteredPlace();
  ctx.clearLocation();
  release({status:"found",candidates:[reading]}); await stale;
  assert.equal(ctx.userLocation,null);
  assert.equal(storage.has("resolution"),false);
  assert.equal(ids.locationStatus.textContent,"Distance sorting cleared.");
  pending=null;
  result={status:"choose",candidates:[hull,reading]};
  ids.placeInput.value="matching";
  await ctx.useEnteredPlace();
  assert.equal(ids.placeResultsWrap.hidden,false);
  assert.equal(ids.placeResults.children.length,3);
  assert.equal(ctx.userLocation,null);
  ctx.applyEnteredPlace(ctx.placeChoices[1]);
  assert.equal(ctx.userLocation.latitude,reading.latitude);
  assert.ok(renders>=4);
});

test("all 336 official NI records are available without an external gazetteer service", async () => {
  const fs = require("node:fs"), vm = require("node:vm");
  const ctx = vm.createContext({ AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../ni-places.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(file, "utf8"), ctx);
  assert.equal(ctx.CardMapNIPlaces.length, 336);
  const names = [...new Set(ctx.CardMapNIPlaces.map(r=>r[0]))];
  let networkCalls = 0;
  for (const name of names) {
    const result = await ctx.CardMapLocation.resolve(name + ", Northern Ireland", { fetcher: async () => { networkCalls++; throw Error("offline"); } });
    assert.ok(result.status === "found" || result.status === "choose", name);
    assert.ok(result.candidates.length > 0, name);
  }
  assert.equal(networkCalls, 0);
});

test("legacy tester polish retains dark mode without intercepting town or postcode events", () => {
  const fs = require("node:fs"), vm = require("node:vm");
  const listeners = [], storage = new Map();
  const themeBtn = { addEventListener(event, cb) { listeners.push({ id: "themeToggleBtn", event, cb }); }, setAttribute() {} };
  const doc = { documentElement: { dataset: {} }, getElementById(id) {
    if (id === "themeToggleBtn") return themeBtn;
    return { addEventListener(event, cb) { listeners.push({ id, event, cb }); } };
  }, querySelector() { return { setAttribute() {} }; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../tester-polish.js"), "utf8"), {
    document: doc, localStorage: { getItem(k) { return storage.get(k); }, setItem(k,v) { storage.set(k,v); } }
  });
  assert.deepEqual(listeners.map(({id,event}) => [id,event]), [["themeToggleBtn","click"]]);
  assert.equal(doc.documentElement.dataset.theme, "light");
  listeners[0].cb();
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.equal(storage.get("tcm_theme"), "dark");
});
