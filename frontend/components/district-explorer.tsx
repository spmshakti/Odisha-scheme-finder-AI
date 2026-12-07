import { useState } from "react";
import { ArrowUpRight, MapPin, X } from "lucide-react";
import districts from "../data/odisha-districts.json";

const miningDistricts = new Set(["angul", "dhenkanal", "jajpur", "jharsuguda", "keonjhar", "koraput", "mayurbhanj", "sundargarh"]);

export function DistrictPicker({ value, disabled, onChange }: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const district = districts.find((item) => item.name === value);
  const [hoveredDistrict, setHoveredDistrict] = useState("");
  return <div className="district-picker">
    <div className="district-picker-heading">
      <h2>Explore by district</h2>
      <MapPin size={22} strokeWidth={1.5} aria-hidden="true" />
    </div>
    <figure className="district-map district-map--compact">
      <svg viewBox="0 0 620 530" role="img" aria-labelledby="odisha-map-title" data-disabled={disabled || undefined}
        onPointerLeave={() => setHoveredDistrict("")}>
        <title id="odisha-map-title">{district ? `Odisha district map. Selected: ${district.name}` : "Odisha district map"}</title>
        {districts.map((item) => <path key={item.id} d={item.path} data-district={item.id}
          className={item.id === district?.id ? "district-shape district-selected" : "district-shape"}
          vectorEffect="non-scaling-stroke" fillRule="evenodd" onClick={disabled ? undefined : () => onChange(item.name)}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setHoveredDistrict(item.name);
          }} />)}
        {district && <path d={district.path} className="district-outline" fill="none"
          vectorEffect="non-scaling-stroke" aria-hidden="true" />}
      </svg>
      <figcaption className="district-map-caption">
        <span className="district-map-label" aria-hidden="true">{hoveredDistrict || district?.name || "Choose on the map"}</span>
        <span><a href="https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/">geoBoundaries</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a></span>
      </figcaption>
    </figure>
    <div className="district-filter">
      <label className="district-label" htmlFor="search-district">District <span>(optional)</span></label>
      <div className="district-filter-controls">
        <select id="search-district" name="district" aria-describedby="district-hint" value={value} disabled={disabled}
          onChange={(event) => {
            setHoveredDistrict("");
            onChange(event.target.value);
          }}>
          <option value="">Anywhere in Odisha</option>
          {districts.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
        </select>
        {district && <button className="button district-clear" type="button" aria-label="Clear district" disabled={disabled} onClick={() => {
          onChange("");
          setHoveredDistrict("");
          document.getElementById("search-district")?.focus();
        }}>
          <X size={18} aria-hidden="true" />
        </button>}
      </div>
      <span className="visually-hidden" role="status">{district ? `Selected district: ${district.name}` : "Searching anywhere in Odisha"}</span>
      <p id="district-hint" className="hint">{district ? "Results may include statewide schemes." : "Search across all 30 districts."}</p>
    </div>
    {district && <div className="district-resources">
      <a href={district.portal}>Official district portal <ArrowUpRight size={14} aria-hidden="true" /></a>
      {miningDistricts.has(district.id) && <p><a href="https://rh.odisha.gov.in/aboutus.php">Pucca Ghar Yojana (Mining)</a> for eligible households in designated villages.</p>}
    </div>}
  </div>;
}
