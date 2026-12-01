import { useState } from "react";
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
    <label htmlFor="search-district">District <span className="hint">(optional)</span></label>
    <select id="search-district" name="district" aria-describedby="district-hint" value={value} disabled={disabled}
      onChange={(event) => onChange(event.target.value)}>
      <option value="">Anywhere in Odisha</option>
      {districts.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
    </select>
    <div className="district-map-picker">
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
      <p className="district-map-label" aria-hidden="true">{hoveredDistrict || district?.name || "Choose on the map"}</p>
      <figcaption><a href="https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/">geoBoundaries</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a></figcaption>
      </figure>
    </div>
    <p id="district-hint" className="hint">Results may include statewide schemes.</p>
    {district && <details className="district-resources">
      <summary>Local resources for {district.name}</summary>
      <ul>
        <li><a href={district.portal}>Official district portal</a></li>
        {miningDistricts.has(district.id) && <li><a href="https://rh.odisha.gov.in/aboutus.php">Pucca Ghar Yojana (Mining)</a> for eligible households in designated villages</li>}
      </ul>
    </details>}
  </div>;
}
