import type { Product } from "../shared/types";

export default function ProductArt({ product: p }: { product: Product }) {
  return <svg className="product-art" viewBox="0 0 180 156" aria-hidden="true">
    <ellipse cx="91" cy="135" rx="44" ry="7" fill="#273d2d" opacity=".07" />
    {p.art === "milk" ? <g transform="rotate(-7 90 80)">
      <path d="M62 38 73 20h37l13 18v91H62Z" fill="#fbfcf4" stroke="#324534" strokeOpacity=".15" />
      <path d="M73 20h37l-5 18H62Z" fill={p.color} /><path d="m105 38 5-18 13 18v91h-18Z" fill={p.color} />
      <path d="M62 63h43v38H62Z" fill={p.color} /><path d="M68 86q8-17 16-1t14-5" fill="none" stroke="#fff" strokeWidth="4" />
      <text x="83" y="52" textAnchor="middle" fontSize="10" fontWeight="800" fill="#234d3b">{p.brand.split(" ")[0]}</text>
      <text x="83" y="113" textAnchor="middle" fontSize="7" fill="#425747">TONED MILK</text>
      <text x="83" y="123" textAnchor="middle" fontSize="6" fill="#425747">1 LITRE</text>
    </g> : p.art === "bread" ? <g transform="rotate(7 90 80)">
      <path d="m63 35 8-13 36 1 10 12-6 10 14 75q-35 23-70 0l14-76Z" fill="#f2e7ce" opacity=".8" />
      <path d="M65 62q-1-22 25-22t25 22v55H65Z" fill={p.color} stroke="#987448" strokeWidth="3" />
      <path d="M73 65q-1-15 17-15t17 15v43H73Z" fill="#e7d0a6" />
      <path d="M57 84h65v27H57Z" fill="#4d6642" /><text x="90" y="96" textAnchor="middle" fill="white" fontSize="8">{p.brand}</text>
      <text x="90" y="105" textAnchor="middle" fill="#edf2cb" fontSize="6">FRESHLY BAKED</text><path d="m72 35 37 1" stroke="#b28348" strokeWidth="4" />
    </g> : p.art === "fruit" ? p.id === "banana" ? <g fill={p.color} stroke="#beab46" strokeWidth="1.5">
      <path d="M49 54q15 63 75 37-41 53-77-3-11-19-8-33Z" /><path d="M58 48q15 55 70 29-31 52-69 3-11-17-10-31Z" /><path d="M68 45q16 43 62 22-23 42-58 2-9-12-12-25Z" /><path d="m49 53-5-10M58 49l-3-12M67 46l-2-12" stroke="#5b6340" strokeWidth="5" />
    </g> : <g>
      <ellipse cx="71" cy="98" rx="29" ry="32" fill={p.color} /><ellipse cx="112" cy="95" rx="29" ry="32" fill={p.color} /><ellipse cx="89" cy="64" rx="29" ry="30" fill={p.color} />
      <path d="m88 40 4-14m-6 13q-18-17-28-5 12 12 28 5" fill="#59754d" stroke="#59754d" strokeWidth="3" />
      <path d="M73 53q-9 9-7 16" stroke="white" strokeWidth="4" strokeLinecap="round" opacity=".4" />
    </g> : p.art === "bottle" ? <g transform="rotate(-6 90 80)">
      <path d="M78 26h25v20q18 8 18 23v58H60V69q0-16 18-23Z" fill={p.color} />
      <rect x="76" y="21" width="29" height="13" rx="3" fill="#486247" /><rect x="60" y="71" width="61" height="38" fill="#fbf8e9" />
      <text x="90" y="86" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#35503c">{p.brand}</text><text x="90" y="99" textAnchor="middle" fontSize="6" fill="#35503c">{p.pack.toUpperCase()}</text>
    </g> : <g transform="rotate(-5 90 80)">
      <path d={p.art === "bag" ? "M62 26h57l-5 12 9 89q-32 12-66 0l10-89Z" : "M59 31h62v98H59Z"} fill={p.color} />
      <path d="M65 31h49M62 125h55" stroke="#fff" strokeOpacity=".5" strokeWidth="3" />
      <rect x="60" y="58" width="61" height="41" rx="1" fill="#fbf8ee" />
      <text x="90" y="74" textAnchor="middle" fontWeight="bold" fontSize="8" fill="#35503c">{p.brand}</text>
      <text x="90" y="88" textAnchor="middle" fontSize="6" fill="#35503c">{p.name.slice(0, 20)}</text>
      <text x="90" y="115" textAnchor="middle" fontSize="8" fill="#35503c">{p.pack}</text>
    </g>}
  </svg>;
}
