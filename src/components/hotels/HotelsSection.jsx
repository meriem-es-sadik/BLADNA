import { useEffect, useMemo, useRef, useState } from "react";
import HotelCard from "./HotelCard";
import HotelFilters from "./HotelFilters";
import HotelSearch from "./HotelSearch";
import SectionIntro from "../SectionIntro";
import {
  getFallbackHotels,
  getHotels,
  mergeHotels,
  normalizeText,
  sortHotels,
} from "../../services/hotelsService";
import { fallbackAttribution } from "../../data/hotelsFallback";
import { useI18n } from "../../i18n/LanguageContext";
import { buildItemPath } from "../../utils/itemRoutes";

const PAGE_SIZE = 12;

function SkeletonCard() {
  return (
    <div className="animate-pulse overflow-hidden rounded-[1.25rem] border border-gold/25 bg-white/50">
      <div className="aspect-[16/9] w-full bg-ink/10" />
      <div className="space-y-2 p-4">
        <div className="h-4 w-2/3 rounded-full bg-ink/10" />
        <div className="h-3 w-1/3 rounded-full bg-ink/10" />
        <div className="h-3 w-full rounded-full bg-ink/10" />
        <div className="h-3 w-3/4 rounded-full bg-ink/10" />
        <div className="h-7 w-24 rounded-full bg-ink/10" />
      </div>
    </div>
  );
}

export default function HotelsSection({
  city,
  showHeader = false,
  kicker,
  heading,
  blurb,
}) {
  const { t } = useI18n();
  const [hotels, setHotels] = useState(() => getFallbackHotels(city));
  const [status, setStatus] = useState(hotels.length ? "ready" : "loading");
  const [liveStatus, setLiveStatus] = useState("loading");
  const [query, setQuery] = useState("");
  const [stars, setStars] = useState(null);
  const [type, setType] = useState(null);
  const [sort, setSort] = useState("rating");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [reloadToken, setReloadToken] = useState(0);
  const forceRefresh = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const fallback = getFallbackHotels(city);
    const force = forceRefresh.current;
    forceRefresh.current = false;
    let settled = false;

    setHotels(fallback);
    setStatus(fallback.length ? "ready" : "loading");
    setLiveStatus("loading");
    setQuery("");
    setStars(null);
    setType(null);
    setSort("rating");
    setVisible(PAGE_SIZE);

    const timeoutId = setTimeout(() => {
      if (settled || controller.signal.aborted) return;
      settled = true;
      setLiveStatus("offline");
      setStatus(fallback.length ? "ready" : "error");
    }, 45000);

    getHotels(city, controller.signal, { force })
      .then((list) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        const merged = mergeHotels(fallback, list, city);
        setHotels(merged);
        setStatus(merged.length ? "ready" : "empty");
        setLiveStatus(list.length ? "live" : "offline");
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (err.name === "AbortError" && controller.signal.aborted) return;
        setLiveStatus("offline");
        setStatus(fallback.length ? "ready" : "error");
      });

    return () => {
      settled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [city, reloadToken]);

  const filtered = useMemo(() => {
    let list = hotels;
    const q = normalizeText(query);
    if (q) list = list.filter((h) => h.searchText.includes(q));
    if (stars !== null) list = list.filter((h) => h.stars === stars);
    if (type !== null) list = list.filter((h) => h.typeLabel === type);
    return sortHotels(list, sort);
  }, [hotels, query, stars, type, sort]);

  const availableStars = useMemo(
    () => [...new Set(hotels.map((h) => h.stars).filter(Boolean))],
    [hotels]
  );

  const availableTypes = useMemo(() => {
    const labels = new Set();
    for (const h of hotels) labels.add(h.typeLabel);
    return [...labels].map((label) => ({ value: label, label }));
  }, [hotels]);

  const headingText = heading || t("city.hotelsTitle", { city: city.name });
  const introText = blurb || t("city.hotelsIntro");
  const kickerText = kicker || t("city.hotelsKicker");

  const retry = () => {
    forceRefresh.current = true;
    setReloadToken((current) => current + 1);
  };

  if (status === "error") {
    return (
      <div className="w-full">
        {showHeader ? (
          <SectionIntro kicker={kickerText} title={headingText} intro={introText} className="mb-8" />
        ) : null}
        <div className="rounded-[1.5rem] border border-gold/30 bg-white/60 px-6 py-12 text-center">
          <h2 className="font-display text-2xl font-medium text-ink">
            {t("hotels.emptyTitle", { city: city.name })}
          </h2>
          <p className="mt-2 text-sm text-ink/60">
            {t("hotels.errorBody", { city: city.name })}
          </p>
          <button
            type="button"
            onClick={retry}
            className="mt-5 rounded-full bg-linear-to-r from-[#d9b466] via-[#c9a24b] to-[#b3863d] px-6 py-2.5 text-sm font-semibold text-[#3d270e] shadow transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-deep"
          >
            {t("common.tryAgain")}
          </button>
        </div>
      </div>
    );
  }

  if (status === "loading") {
    return (
      <div className="w-full" aria-busy="true">
        {showHeader ? (
          <SectionIntro kicker={kickerText} title={headingText} intro={introText} className="mb-8" />
        ) : null}
        <div className="mb-6 flex justify-center">
          <div className="h-10 w-64 animate-pulse rounded-full border border-gold/25 bg-white/50" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 6 }, (_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (status === "empty") {
    return (
      <div className="w-full">
        {showHeader ? (
          <SectionIntro kicker={kickerText} title={headingText} intro={introText} className="mb-8" />
        ) : null}
        <div className="rounded-[1.5rem] border border-gold/30 bg-white/60 px-6 py-12 text-center">
          <h2 className="font-display text-2xl font-medium text-ink">
            {t("hotels.emptyTitle", { city: city.name })}
          </h2>
          <p className="mt-2 text-sm text-ink/60">{t("hotels.emptyBody")}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-5 rounded-full border border-gold/50 px-6 py-2.5 text-sm font-semibold text-gold-deep transition hover:bg-[#c9a24b] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-deep"
          >
            {t("common.tryAgain")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      {showHeader ? (
        <SectionIntro kicker={kickerText} title={headingText} intro={introText} className="mb-8" />
      ) : null}
      <div className="mb-6 flex flex-col gap-3 rounded-[1.35rem] border border-gold/25 bg-white/55 p-3 shadow-[0_14px_34px_-28px_rgba(63,42,18,0.45)] backdrop-blur-sm sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <HotelSearch
          value={query}
          onChange={(v) => {
            setQuery(v);
            setVisible(PAGE_SIZE);
          }}
        />
        <HotelFilters
          availableStars={availableStars}
          availableTypes={availableTypes}
          stars={stars}
          type={type}
          sort={sort}
          onStars={(v) => {
            setStars(v);
            setVisible(PAGE_SIZE);
          }}
          onType={(v) => {
            setType(v);
            setVisible(PAGE_SIZE);
          }}
          onSort={(v) => {
            setSort(v);
            setVisible(PAGE_SIZE);
          }}
          onReset={() => {
            setQuery("");
            setStars(null);
            setType(null);
            setVisible(PAGE_SIZE);
          }}
          filtered={filtered.length}
        />
      </div>

      {liveStatus === "offline" && (
        <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/35 bg-[#f6ecd8]/70 px-4 py-3 text-start">
          <p className="text-xs leading-relaxed text-ink/65">
            {t("hotels.offline", { count: hotels.length })}
          </p>
          <button
            type="button"
            onClick={retry}
            className="rounded-full border border-gold/50 px-4 py-1.5 text-xs font-semibold text-gold-deep transition hover:bg-[#c9a24b] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-deep"
          >
            {t("hotels.retryLive")}
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-[1.5rem] border border-gold/30 bg-white/60 px-6 py-12 text-center">
          <h2 className="font-display text-xl font-medium text-ink">
            {t("hotels.noMatchTitle")}
          </h2>
          <p className="mt-2 text-sm text-ink/55">{t("hotels.noMatchBody")}</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setStars(null);
              setType(null);
              setVisible(PAGE_SIZE);
            }}
            className="mt-5 rounded-full border border-gold/50 px-6 py-2.5 text-sm font-semibold text-gold-deep transition hover:bg-[#c9a24b] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-deep"
          >
            {t("hotels.resetFilters")}
          </button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.slice(0, visible).map((h) => (
              <HotelCard
                key={h.id}
                hotel={h}
                cityName={city.name}
                href={buildItemPath(city.slug, "hotels", h.id)}
              />
            ))}
          </div>

          <div className="mt-8 text-center">
            <p className="text-xs text-ink/45">
              {t("hotels.showing", {
                shown: Math.min(visible, filtered.length),
                total: filtered.length,
              })}
              {hotels.length !== filtered.length
                ? t("hotels.showingFrom", { count: hotels.length })
                : ""}
            </p>
            {visible < filtered.length && (
              <button
                type="button"
                onClick={() => setVisible((v) => v + PAGE_SIZE)}
                className="mt-4 rounded-full border border-gold/50 px-7 py-3 text-sm font-semibold text-gold-deep transition-all duration-300 hover:-translate-y-0.5 hover:bg-[#c9a24b] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold-deep"
              >
                {t("hotels.loadMore")}
              </button>
            )}
          </div>
        </>
      )}

      <p className="mt-8 text-center text-[11px] leading-relaxed text-ink/45">
        {t("hotels.attribution", {
          license: fallbackAttribution.license,
        })}
      </p>
    </div>
  );
}
