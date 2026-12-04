import { activitiesFallbackByCity } from "../data/activitiesFallback";
import { experiencesFallbackByCity } from "../data/experiencesFallback";
import { restaurantsFallbackByCity } from "../data/restaurantsFallback";
import { imagesFromTags, normalizeImage } from "./hotelsService";
import { normalizeDataProvenance } from "../utils/dataProvenance";
import { buildOsmLocationUrl, resolveReservationUrl } from "../utils/links";

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();
const inflight = new Map();

const OVERPASS_ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const CUISINE_LABELS = {
  moroccan: "Moroccan",
  italian: "Italian",
  french: "French",
  spanish: "Spanish",
  mediterranean: "Mediterranean",
  seafood: "Seafood",
  pizza: "Pizza",
  burger: "Burger",
  asian: "Asian",
  chinese: "Chinese",
  indian: "Indian",
  japanese: "Japanese",
  sushi: "Sushi",
  vietnamese: "Vietnamese",
  turkish: "Turkish",
  lebanese: "Lebanese",
  international: "International",
  regional: "Regional Moroccan",
  african: "African",
  cafe: "Café",
};

const ACTIVITY_LABELS = {
  museum: "Museum",
  attraction: "Attraction",
  gallery: "Gallery",
  viewpoint: "Viewpoint",
  zoo: "Zoo",
  theme_park: "Theme park",
  castle: "Historic castle",
  fort: "Historic fort",
  monument: "Monument",
  memorial: "Memorial",
  archaeological_site: "Archaeological site",
  ruins: "Historic ruins",
  yes: "Historic site",
  building: "Historic building",
  tomb: "Historic tomb",
  place_of_worship: "Religious site",
  park: "Park",
  garden: "Garden",
  nature_reserve: "Nature reserve",
  beach: "Beach",
  spring: "Natural spring",
  waterfall: "Waterfall",
  square: "Public square",
  cape: "Scenic cape",
  peak: "Mountain peak",
  theatre: "Theatre",
  arts_centre: "Arts centre",
  marina: "Marina",
  university: "Landmark",
  artwork: "Public artwork",
  monument_site: "Monument",
  city_gate: "Historic gate",
  tower: "Landmark",
  garden_site: "Garden",
};

const LANDMARK_TAGS = new Set([
  "museum",
  "attraction",
  "monument",
  "memorial",
  "archaeological_site",
  "ruins",
  "historic",
  "building",
  "yes",
  "tomb",
  "castle",
  "fort",
  "city_gate",
  "tower",
  "place_of_worship",
  "artwork",
  "monument_site",
  "university",
]);

const EXPERIENCE_TAGS = new Set([
  "viewpoint",
  "zoo",
  "theme_park",
  "park",
  "garden",
  "garden_site",
  "nature_reserve",
  "beach",
  "spring",
  "waterfall",
  "square",
  "cape",
  "peak",
  "theatre",
  "arts_centre",
  "marina",
  "gallery",
]);

const LANDMARK_LABELS = new Set([
  "Museum",
  "Historic castle",
  "Historic fort",
  "Monument",
  "Memorial",
  "Archaeological site",
  "Historic ruins",
  "Historic site",
  "Historic building",
  "Historic tomb",
  "Religious site",
  "Historic gate",
  "Landmark",
  "Public artwork",
  "Attraction",
]);

function humanize(value) {
  const cleaned = String(value || "")
    .split(";")[0]
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function cuisineLabel(cuisine) {
  if (!cuisine) return "Restaurant";
  const first = String(cuisine).split(";")[0].trim().toLowerCase();
  const label = CUISINE_LABELS[first] || humanize(first);
  return label ? `${label} restaurant` : "Restaurant";
}

function activityLabel(record) {
  const values = [record.type, record.tourism, record.historic, record.leisure, record.natural];
  for (const value of values) {
    if (!value) continue;
    const key = String(value).toLowerCase();
    if (ACTIVITY_LABELS[key]) return ACTIVITY_LABELS[key];
  }
  return record.type ? humanize(record.type) : "Place of interest";
}

export function activityGroup(record) {
  const values = [
    record.tourism,
    record.historic,
    record.leisure,
    record.natural,
    record.amenity,
    record.osmCategory,
    record.type,
  ];
  for (const value of values) {
    if (!value) continue;
    const key = String(value).toLowerCase();
    if (LANDMARK_TAGS.has(key)) return "landmarks";
    if (EXPERIENCE_TAGS.has(key)) return "experiences";
  }
  return LANDMARK_LABELS.has(activityLabel(record)) ? "landmarks" : "experiences";
}

const NON_SIGHTSEEING_LABELS = new Set([
  "Horse riding",
  "Marina",
  "Orchard",
  "Studio",
  "Town",
  "Village",
]);

export function isAttractionPlace(place) {
  if (!place || place.kind === "restaurant") return false;
  if (NON_SIGHTSEEING_LABELS.has(place.typeLabel)) return false;
  return place.activityGroup === "landmarks" || place.activityGroup === "experiences";
}

export function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function buildAddress(tags) {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  return tags["addr:full"] || street || null;
}

function buildArea(tags) {
  return (
    tags["addr:neighbourhood"] ||
    tags["addr:suburb"] ||
    tags["addr:district"] ||
    tags["addr:city"] ||
    tags["addr:town"] ||
    null
  );
}

function normalizeWebsite(value) {
  if (!value) return null;
  const website = String(value).trim();
  if (!website) return null;
  if (/^https?:\/\//i.test(website)) return website;
  return `https://${website}`;
}


export function formatPlace(record, kind, city) {
  const typeLabel =
    kind === "restaurant"
      ? cuisineLabel(record.cuisine)
      : record.typeLabel || activityLabel(record);
  const location = record.area || record.address || city.name;
  const noun = kind === "restaurant" ? "restaurant" : "place to visit";
  const description =
    record.description ||
    `${typeLabel} in ${city.name}${record.area ? `, ${record.area}` : ""}.`;
  const recordLat = Number(record.lat);
  const recordLon = Number(record.lon);
  const lat = Number.isFinite(recordLat) ? recordLat : city.coords?.[0] ?? null;
  const lon = Number.isFinite(recordLon) ? recordLon : city.coords?.[1] ?? null;

  const images = [];
  const seen = new Set();
  for (const image of Array.isArray(record.images) ? record.images : []) {
    const normalized = normalizeImage(image);
    if (!normalized || seen.has(normalized.url)) continue;
    seen.add(normalized.url);
    images.push(normalized);
  }
  if (!images.length && record.image) {
    const normalized = normalizeImage({
      url: record.image,
      credit: record.imageCredit,
      license: record.imageLicense,
      licenseUrl: record.imageLicenseUrl,
      sourceUrl: record.imageSourceUrl,
      source: record.imageSource || "wikimedia",
    });
    if (normalized) images.push(normalized);
  }
  const first = images[0] || null;
  const provenance = normalizeDataProvenance(
    record,
    record.isFallback ? "bladna_fallback" : "osm"
  );

  return {
    id:
      record.id ||
      (record.osmType != null && record.osmId != null
        ? `${kind}-${record.osmType}-${record.osmId}`
        : `${kind}-${city.slug}-${normalizeText(record.name).replace(/\s+/g, "-")}`),
    ...provenance,
    kind,
    city: city.name,
    citySlug: city.slug,
    name: record.name,
    typeLabel,
    activityGroup:
      kind === "restaurant" ? null : record.activityGroup || activityGroup(record),
    description,
    address: record.address || null,
    area: record.area || null,
    location,
    lat,
    lon,
    cuisine: record.cuisine || null,
    openingHours: record.openingHours || null,
    website: normalizeWebsite(record.website),
    reservationUrl: resolveReservationUrl(record),
    phone: record.phone || null,
    image: first?.url || null,
    images,
    imageCredit: first?.credit || null,
    imageLicense: first?.license || null,
    imageLicenseUrl: first?.licenseUrl || null,
    imageSourceUrl: first?.sourceUrl || null,
    wikimediaCommons: record.wikimediaCommons || null,
    wikidata: record.wikidata || null,
    mapUrl: buildOsmLocationUrl({ lat, lon }),
    sourceUrl: record.sourceUrl || null,
    sourceLabel:
      record.activityGroup === "experiences"
        ? "BLADNA curated experience"
        : kind === "restaurant"
          ? "OpenStreetMap restaurant record"
          : "OpenStreetMap place record",
    searchText: normalizeText(
      [record.name, record.area, record.address, record.cuisine, typeLabel, noun].join(" ")
    ),
  };
}

export function getFallbackPlaces(city, kind, group) {
  let source;
  if (kind === "restaurant") {
    source = restaurantsFallbackByCity[city.slug];
  } else if (group === "experiences") {
    source = experiencesFallbackByCity[city.slug];
  } else {
    source = activitiesFallbackByCity[city.slug];
  }
  return (source || []).map((record) =>
    formatPlace(
      {
        ...record,
        dataProvider: "bladna_fallback",
        verificationStatus: "unreviewed",
        lastCheckedAt: null,
        legacyVerifiedAt: record.verifiedAt || null,
        verifiedAt: null,
        isFallback: true,
      },
      kind,
      city
    )
  );
}

export function mergePlaces(fallback, live, kind, city) {
  const seen = new Set(fallback.map((place) => normalizeText(place.name)));
  const seenIds = new Set(fallback.map((place) => place.id));
  const unique = [];
  for (const record of live) {
    const place = formatPlace(record, kind, city);
    const key = normalizeText(place.name);
    if (
      !key ||
      seen.has(key) ||
      seenIds.has(place.id) ||
      !Number.isFinite(place.lat) ||
      !Number.isFinite(place.lon)
    ) {
      continue;
    }
    seen.add(key);
    seenIds.add(place.id);
    unique.push(place);
  }
  return [...fallback, ...unique];
}

export function sortPlaces(list, sort) {
  const sorted = [...list];
  if (sort === "az") sorted.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "za") sorted.sort((a, b) => b.name.localeCompare(a.name));
  if (sort === "area") {
    sorted.sort((a, b) => (a.area || a.location || "").localeCompare(b.area || b.location || ""));
  }
  return sorted;
}

function buildQuery(city, kind) {
  const [lat, lon] = city.coords;
  const around = kind === "restaurant" ? 12000 : 18000;
  const body =
    kind === "restaurant"
      ? `nwr["amenity"="restaurant"]["name"](around:${around},${lat},${lon});`
      : [
          `nwr["tourism"~"^(attraction|museum|gallery|viewpoint|zoo|theme_park)$"]["name"](around:${around},${lat},${lon});`,
          `nwr["historic"]["name"](around:${around},${lat},${lon});`,
          `nwr["leisure"~"^(park|garden|nature_reserve)$"]["name"](around:${around},${lat},${lon});`,
          `nwr["natural"~"^(beach|spring|cape|peak)$"]["name"](around:${around},${lat},${lon});`,
          `nwr["amenity"~"^(theatre|arts_centre|place_of_worship)$"]["name"](around:${around},${lat},${lon});`,
        ].join("\n  ");
  return `[out:json][timeout:20];\n(\n  ${body}\n);\nout center 90;`;
}

async function requestOverpass(query) {
  let lastError;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Overpass ${response.status}`);
      const json = await response.json();
      return Array.isArray(json.elements) ? json.elements : [];
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("Overpass unavailable");
}

function elementToRecord(element, kind) {
  const tags = element.tags || {};
  const center = element.center || { lat: element.lat, lon: element.lon };
  if (!tags.name || !Number.isFinite(Number(center.lat)) || !Number.isFinite(Number(center.lon))) {
    return null;
  }
  if (kind === "restaurant" && tags.amenity !== "restaurant") return null;
  if (
    kind === "activity" &&
    ["pharmacy", "bar", "pub", "hotel", "guest_house", "hostel", "bus_stop"].includes(tags.amenity)
  ) {
    return null;
  }

  return {
    osmType: element.type,
    osmId: element.id,
    name: tags.name,
    address: buildAddress(tags),
    area: buildArea(tags),
    lat: Number(center.lat),
    lon: Number(center.lon),
    type: tags.tourism || tags.historic || tags.leisure || tags.natural || tags.amenity || null,
    osmCategory: tags.tourism || tags.historic || tags.leisure || tags.natural || tags.amenity || null,
    cuisine: tags.cuisine || null,
    openingHours: tags.opening_hours || null,
    website: normalizeWebsite(tags.website || tags["contact:website"]),
    bookingUrl: tags.booking_url || tags["booking:url"] || tags.reservation_url || null,
    reservationUrl:
      tags.ticket_url || tags.tickets_url || tags["reservation:url"] || tags.tickets || null,
    phone: tags.phone || tags["contact:phone"] || null,
    historic: tags.historic || null,
    tourism: tags.tourism || null,
    leisure: tags.leisure || null,
    natural: tags.natural || null,
    images: imagesFromTags(tags),
    image: tags.image || null,
    wikimediaCommons: tags.wikimedia_commons || null,
    wikidata: tags.wikidata || null,
    sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    dataProvider: "osm",
    verificationStatus: "unreviewed",
    lastCheckedAt: null,
    legacyVerifiedAt: null,
    verifiedAt: null,
  };
}

export function getPlaces(city, kind, options = {}) {
  const { force = false, group } = options;
  if (kind === "activity" && group === "experiences") {
    return Promise.resolve([]);
  }
  const key = `${city.slug}:${kind}:${group || ""}`;
  if (force) {
    cache.delete(key);
  } else {
    const cached = cache.get(key);
    if (cached && Date.now() - cached.time < CACHE_MS) {
      return Promise.resolve(cached.data);
    }
  }
  if (!force && inflight.has(key)) return inflight.get(key);
  if (force && inflight.has(key)) inflight.delete(key);

  const promise = requestOverpass(buildQuery(city, kind))
    .then((elements) =>
      elements.map((element) => elementToRecord(element, kind)).filter(Boolean)
    )
    .then((data) => {
      cache.set(key, { time: Date.now(), data });
      inflight.delete(key);
      return data;
    })
    .catch((error) => {
      inflight.delete(key);
      throw error;
    });

  inflight.set(key, promise);
  return promise;
}
