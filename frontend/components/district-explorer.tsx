"use client";

import Image from "next/image";
import { useState } from "react";
import { ArrowRight, ExternalLink, MapPin, Search } from "lucide-react";
import districts from "../data/odisha-districts.json";
import { Button, Card } from "./ui";

type CatalogScheme = { id: string; title: string; description: string; category?: string; url: string };
const miningDistricts = new Set(["angul", "dhenkanal", "jajpur", "jharsuguda", "keonjhar", "koraput", "mayurbhanj", "sundargarh"]);
const featured = ["pmay-g", "cm-kisan", "subhadra"];

export function DistrictExplorer({ schemes, loading, busy, onSearch, onBrowse, onDiscover }: {
  schemes?: CatalogScheme[];
  loading: boolean;
  busy: boolean;
  onSearch: (text: string) => void;
  onBrowse: () => void;
  onDiscover: (district: string) => void;
}) {
  const [districtId, setDistrictId] = useState("");
  const [districtSearch, setDistrictSearch] = useState("");
  const [category, setCategory] = useState("");
  const district = districts.find((item) => item.id === districtId);
  const search = districtSearch.trim().toLowerCase();
  const visibleDistricts = districts.filter((item) =>
    [item.name, ...item.aliases].some((name) => name.toLowerCase().includes(search))
  );
  const hasSelectedResult = visibleDistricts.some((item) => item.id === districtId);
  const categories = Array.from(new Set(schemes?.flatMap((item) => item.category ? [item.category] : []))).sort();
  const statewide = schemes?.filter((item) => category ? item.category === category : featured.includes(item.id)) ?? [];

  return <section className="district-explorer" aria-labelledby="district-heading">
    <header className="hero district-heading">
      <Image className="hero-image" src="/odisha-discovery.webp" alt="" fill sizes="(max-width: 1120px) 100vw, 1120px" preload />
      <div className="hero-orbit" aria-hidden="true"><span /></div>
      <div className="hero-copy">
        <h1 id="district-heading">Explore Odisha</h1>
        <p>Find government schemes by what you need or where you live.</p>
      </div>
    </header>
    <form className="home-search" onSubmit={(event) => {
      event.preventDefault();
      const field = event.currentTarget.querySelector<HTMLInputElement>("#home-question");
      if (!field) return;
      const text = field.value.trim();
      if (text.length < 3) {
        field.setCustomValidity("Enter at least three characters.");
        field.reportValidity();
        return;
      }
      onSearch(text);
    }}>
      <label htmlFor="home-question">Search by need</label>
      <div className="home-search-row">
        <input id="home-question" type="search" required minLength={3} maxLength={600}
          placeholder="What help is available for rural housing?" aria-describedby="home-question-hint"
          onChange={(event) => event.target.setCustomValidity("")} />
        <Button variant="primary" type="submit" disabled={busy}><Search size={17} aria-hidden="true" /> Search schemes</Button>
      </div>
      <p id="home-question-hint" className="hint">AI may process your question. Avoid sharing personal identifiers.</p>
    </form>
    <div className="district-layout">
      <figure className="district-map">
        <svg viewBox="0 0 620 530" role="img" aria-labelledby="odisha-map-title">
          <title id="odisha-map-title">{district ? `Map of Odisha’s 30 districts. Selected district: ${district.name}` : "Map of Odisha’s 30 districts"}</title>
          <g className="district-boundaries">
            {districts.map((item) => <path key={item.id} d={item.path} data-district={item.id}
              className={item.id === districtId ? "district-shape district-selected" : "district-shape"}
              vectorEffect="non-scaling-stroke" fillRule="evenodd" onClick={() => setDistrictId(item.id)}>
              <title>{item.name}</title>
            </path>)}
            {district && <path d={district.path} className="district-outline" fill="none" vectorEffect="non-scaling-stroke" aria-hidden="true" />}
          </g>
        </svg>
        <figcaption>2021 boundaries from <a href="https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/">geoBoundaries</a>, simplified for display. <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>.</figcaption>
      </figure>
      <div className="district-controls">
        <label htmlFor="district-search">Search districts</label>
        <input id="district-search" type="search" placeholder="Find one of 30 districts" value={districtSearch}
          onChange={(event) => setDistrictSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && visibleDistricts.length === 1) setDistrictId(visibleDistricts[0].id);
          }} />
        <label className="visually-hidden" htmlFor="district-list">Choose a district</label>
        {visibleDistricts.length ? <select id="district-list" size={5}
          value={hasSelectedResult ? districtId : ""}
          onChange={(event) => setDistrictId(event.target.value)}>
          {!hasSelectedResult && <option value="" disabled>Choose from results</option>}
          {visibleDistricts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select> : <p className="hint" role="status">No districts match that name.</p>}
        <Card className="district-selection" aria-live="polite">
          {district ? <>
          <h2><MapPin size={21} aria-hidden="true" />{district.name}</h2>
          <div className="source-actions">
            <a href={district.portal}>Official district portal <ExternalLink size={14} aria-hidden="true" /></a>
            <a href="https://district.odisha.gov.in/en">Odisha district directory</a>
          </div>
          <h3>District-specific schemes</h3>
          {miningDistricts.has(district.id) ? <div className="district-local">
            <h4>Pucca Ghar Yojana (Mining)</h4>
            <p>Housing assistance for eligible households in designated mining-affected villages.</p>
            <a href="https://rh.odisha.gov.in/aboutus.php">Official scheme details</a>
          </div> : <p className="hint">No district-specific entries in this catalog yet. Check the district portal for local programmes.</p>}
          <Button type="button" className="district-discover" disabled={busy} onClick={() => onDiscover(district.name)}>
            Search schemes for {district.name} <ArrowRight size={16} aria-hidden="true" />
          </Button>
          </> : <p className="hint">Choose a district on the map or from the list to see local schemes and official links.</p>}
        </Card>
      </div>
    </div>
    <section className="district-statewide" aria-labelledby="statewide-heading">
      <div className="district-statewide-heading">
        <div>
          <h2 id="statewide-heading">Statewide scheme catalog</h2>
          <p className="hint">Check each scheme’s location and eligibility rules before applying.</p>
        </div>
        <label>Category
          <select value={category} onChange={(event) => setCategory(event.target.value)} disabled={!schemes}>
            <option value="">Featured schemes</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      </div>
      {loading && <p className="hint" role="status">Loading statewide schemes…</p>}
      <div className="catalog-grid district-scheme-grid">
        {statewide.map((scheme) => <Card as="article" className="scheme-card" key={scheme.id}>
          <h3>{scheme.title}</h3><p>{scheme.description}</p><p><a href={scheme.url}>Official guidelines</a></p>
        </Card>)}
      </div>
      <Button type="button" className="district-discover" onClick={onBrowse}>Browse the statewide catalog <ArrowRight size={16} aria-hidden="true" /></Button>
    </section>
  </section>;
}
