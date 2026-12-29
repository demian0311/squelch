// Where a ship is going: the port its crew typed (`destination`, AIS type 5) and when it says it gets there. The text is
// free, 20 characters: mostly port codes ("SXPHI", "US PCV"), also routes ("SXPHI > USMIA") and names, some misspelt.
// What is not in the table below is not guessed at: the map then shows nothing.
// Issue "Ships: show on the map where the picked ship is going" (#149).
import type { Ship } from './api';
import { kmBetween } from './repeaters';

export interface Port {
  name: string;
  lat: number;
  lon: number;
}

/** The harbours of `ui/scripts/harbours.py`, each with the ways it is written, letters only. A name other ports share
 * (Portland, Kingston, St John's) is there only with its country. */
const PORTS: [name: string, lat: number, lon: number, written: string][] = [
  // USPCN is what one cruise line's ship sent on the way there, 2026-12-29; officially that is Port Clinton, Ohio
  ['Port Canaveral', 28.41, -80.61, 'USPCV PCV USPCN USCPV PORTCANAVERAL CANAVERAL CAPECANAVERAL'],
  ['Miami', 25.775, -80.165, 'USMIA MIA MIAMI PORTMIAMI PORTOFMIAMI'],
  ['Port Everglades', 26.085, -80.115, 'USPEF USFLL FLL PORTEVERGLADES FORTLAUDERDALE FTLAUDERDALE'],
  ['Palm Beach', 26.768, -80.05, 'USPBI PALMBEACH WESTPALMBEACH PORTOFPALMBEACH'],
  ['Tampa', 27.935, -82.44, 'USTPA TAMPA'],
  ['Key West', 24.555, -81.8, 'USEYW KEYWEST'],
  ['Jacksonville', 30.4, -81.545, 'USJAX JACKSONVILLE'],
  ['Savannah', 32.1, -81.11, 'USSAV SAVANNAH'],
  ['Charleston', 32.785, -79.92, 'USCHS CHARLESTON'],
  ['Norfolk', 36.9, -76.31, 'USORF NORFOLK'],
  ['Baltimore', 39.255, -76.575, 'USBAL BALTIMORE'],
  ['Philadelphia', 39.91, -75.135, 'USPHL PHILADELPHIA'],
  ['New York', 40.69, -74.04, 'USNYC NEWYORK'],
  ['Cape Liberty', 40.665, -74.075, 'CAPELIBERTY'],
  ['Boston', 42.35, -71.03, 'USBOS BOSTON'],
  ['Newport', 41.485, -71.33, 'USNPT NEWPORTRI'],
  ['Portland, Maine', 43.655, -70.245, 'USPWM PORTLANDME PORTLANDMAINE'],
  ['Bar Harbor', 44.392, -68.2, 'USBHB BARHARBOR'],
  ['Halifax', 44.65, -63.565, 'CAHAL HALIFAX'],
  ['Mobile', 30.69, -88.035, 'USMOB MOBILE'],
  ['New Orleans', 29.94, -90.06, 'USMSY NEWORLEANS'],
  ['Galveston', 29.31, -94.795, 'USGLS GALVESTON'],
  ['Houston', 29.735, -95.2, 'USHOU HOUSTON'],
  ['Corpus Christi', 27.815, -97.4, 'USCRP CORPUSCHRISTI'],
  ['Los Angeles', 33.745, -118.265, 'USLAX LOSANGELES'],
  ['Long Beach', 33.755, -118.2, 'USLGB LONGBEACH'],
  ['San Diego', 32.71, -117.18, 'USSAN SANDIEGO'],
  ['San Francisco', 37.8, -122.39, 'USSFO SANFRANCISCO'],
  ['Oakland', 37.8, -122.31, 'USOAK OAKLAND'],
  ['Seattle', 47.605, -122.35, 'USSEA SEATTLE'],
  ['Vancouver', 49.29, -123.1, 'CAVAN VANCOUVER'],
  ['Victoria', 48.42, -123.39, 'CAVIC VICTORIABC'],
  ['Ketchikan', 55.342, -131.65, 'USKTN KETCHIKAN'],
  ['Juneau', 58.297, -134.405, 'USJNU JUNEAU'],
  ['Skagway', 59.45, -135.325, 'USSGY SKAGWAY'],
  ['Honolulu', 21.305, -157.87, 'USHNL HONOLULU'],
  ['Nassau', 25.08, -77.34, 'BSNAS NAS NASSAU'],
  ['Freeport', 26.52, -78.77, 'BSFPO FREEPORTBS FREEPORTBAHAMAS FREEPORTGRANDBAHAMA'],
  // BSPCC is not on the official list; a ship that sent it then moored there, 2026-12-29
  ['CocoCay', 25.818, -77.94, 'BSCOC BSPCC COCOCAY'],
  ['Great Stirrup Cay', 25.825, -77.9, 'BSGSC GREATSTIRRUPCAY'],
  ['Half Moon Cay', 24.58, -75.955, 'BSHMC HALFMOONCAY'],
  ['Castaway Cay', 26.085, -77.535, 'BSGOC CASTAWAYCAY'],
  ['Ocean Cay', 25.42, -79.21, 'BSOCE OCEANCAY'],
  ['Bimini', 25.735, -79.285, 'BSBIM BIMINI'],
  ['Princess Cays', 24.64, -76.16, 'PRINCESSCAYS'],
  ['Bermuda Dockyard', 32.325, -64.835, 'BMKWF KINGSWHARF BERMUDADOCKYARD ROYALNAVALDOCKYARD'],
  ['Hamilton, Bermuda', 32.29, -64.785, 'BMBDA HAMILTONBERMUDA'],
  ["St George's, Bermuda", 32.38, -64.675, 'BMSGE STGEORGESBERMUDA'],
  ['Havana', 23.14, -82.34, 'CUHAV HAVANA LAHABANA'],
  ['Cozumel', 20.49, -86.965, 'MXCZM CZM COZUMEL'],
  ['Playa del Carmen', 20.62, -87.075, 'MXPCM PLAYADELCARMEN'],
  ['Costa Maya', 18.735, -87.695, 'MXCOM COSTAMAYA'],
  ['Progreso', 21.31, -89.67, 'MXPGO PROGRESO'],
  ['Veracruz', 19.205, -96.13, 'MXVER VERACRUZ'],
  ['Belize City', 17.49, -88.185, 'BZBZE BELIZE BELIZECITY'],
  ['Roatan', 16.315, -86.545, 'HNRTB HNRTM ROATAN'],
  ['Grand Cayman', 19.295, -81.385, 'KYGEC GRANDCAYMAN'],
  ['Montego Bay', 18.465, -77.93, 'JMMBJ MONTEGOBAY'],
  ['Falmouth, Jamaica', 18.495, -77.655, 'JMFMH FALMOUTHJM FALMOUTHJAMAICA'],
  ['Ocho Rios', 18.412, -77.108, 'JMOCJ OCHORIOS'],
  ['Kingston, Jamaica', 17.965, -76.82, 'JMKIN KINGSTONJM KINGSTONJAMAICA'],
  ['Labadee', 19.785, -72.245, 'HTLAB LABADEE'],
  ['Amber Cove', 19.835, -70.73, 'AMBERCOVE'],
  ['Puerto Plata', 19.805, -70.695, 'DOPOP PUERTOPLATA'],
  ['La Romana', 18.415, -68.955, 'DOLRM LAROMANA'],
  ['Santo Domingo', 18.47, -69.88, 'DOSDQ SANTODOMINGO'],
  ['Grand Turk', 21.43, -71.15, 'TCGDT GRANDTURK'],
  // USSJU is officially Sherwood, Oregon; a ship that sent it went to San Juan, 2026-12-26
  ['San Juan', 18.455, -66.105, 'PRSJU USSJU SJU SANJUAN CATANOSANJUAN'],
  ['Ponce', 17.97, -66.62, 'PRPSE PONCE'],
  ['St Thomas', 18.332, -64.935, 'VISTT VICHA STTHOMAS SAINTTHOMAS CHARLOTTEAMALIE'],
  ['Cruz Bay, St John', 18.332, -64.8, 'VICZB CRUZBAY'],
  ['Road Town, Tortola', 18.42, -64.612, 'VGRAD VGTOV TORTOLA ROADTOWN'],
  ['Frederiksted, St Croix', 17.715, -64.885, 'VIFRD FREDERIKSTED'],
  // ANPHI is the code from before the Netherlands Antilles came apart
  ['Philipsburg, St Maarten', 18.015, -63.045, 'SXPHI ANPHI SXSXM SXM PHILIPSBURG PHILLIPSBURG STMAARTEN SINTMAARTEN'],
  ['Basseterre, St Kitts', 17.29, -62.72, 'KNBAS BASSETERRE STKITTS'],
  ["St John's, Antigua", 17.122, -61.855, 'AGSJO AGANU ANTIGUA STJOHNSANTIGUA'],
  ['Pointe-a-Pitre', 16.23, -61.54, 'GPPTP POINTEAPITRE'],
  ['Roseau, Dominica', 15.3, -61.39, 'DMRSU ROSEAU'],
  ['Fort-de-France', 14.595, -61.06, 'MQFDF FORTDEFRANCE'],
  ['Castries, St Lucia', 14.012, -60.995, 'LCCAS CASTRIES'],
  ['Bridgetown, Barbados', 13.105, -59.63, 'BBBGI BRIDGETOWN BARBADOS'],
  ['Kingstown, St Vincent', 13.15, -61.23, 'VCKTN KINGSTOWN'],
  ["St George's, Grenada", 12.048, -61.755, 'GDSTG STGEORGESGRENADA GRENADA'],
  ['Port of Spain', 10.65, -61.52, 'TTPOS PORTOFSPAIN'],
  ['Oranjestad, Aruba', 12.52, -70.045, 'AWORJ AWAUA ORANJESTAD ARUBA'],
  ['Willemstad, Curacao', 12.11, -68.935, 'CWWIL CWCUR WILLEMSTAD CURACAO'],
  ['Kralendijk, Bonaire', 12.15, -68.28, 'BQKRA BQBON KRALENDIJK BONAIRE'],
  ['Cartagena', 10.405, -75.535, 'COCTG CARTAGENA'],
  ['Santa Marta', 11.25, -74.215, 'COSMR SANTAMARTA'],
  ['Colon', 9.36, -79.905, 'PAONX COLON'],
  ['Balboa', 8.945, -79.56, 'PABLB BALBOA'],
  ['Puerto Limon', 9.995, -83.05, 'CRLIO PUERTOLIMON'],
];
const BY_TEXT = new Map<string, Port>(PORTS.flatMap(([name, lat, lon, written]) => written.split(' ').map((w): [string, Port] => [w, { name, lat, lon }])));

/** Countries and states crews put before or after a name. */
const LANDS = new Set('US USA FL GA SC VA MD PA NY MA AL LA TX CA WA AK HI PR VI USVI BS BAHAMAS MX DO DR SX JM BB KY'.split(' '));

/** The port a crew's text names, or null. Of a route, the last place in it. */
export function portOf(destination: string | null): Port | null {
  const last = destination?.toUpperCase().split('>').map((x) => x.match(/[A-Z]+/g) ?? []).filter((x) => x.length).at(-1);
  if (!last) return null;
  const at = (words: string[]) => BY_TEXT.get(words.join(''));
  return at(last) ?? (LANDS.has(last.at(-1)!) ? at(last.slice(0, -1)) : undefined) ?? (LANDS.has(last[0]) ? at(last.slice(1)) : undefined) ?? null;
}

const DAY_MS = 86_400_000;
/** The arrival a ship sent, "month, day, hour, minute" UTC without a year, as Unix ms: the time nearest to now. Null once
 * it has passed, as many crews leave an old one in. */
export function etaMs(eta: Ship['eta'], nowMs: number): number | null {
  if (!eta) return null;
  const [month, day, hour, minute] = eta;
  const year = new Date(nowMs).getUTCFullYear();
  const near = [year - 1, year, year + 1].map((y) => Date.UTC(y, month - 1, day, hour, minute)).reduce((a, b) => (Math.abs(b - nowMs) < Math.abs(a - nowMs) ? b : a));
  return near > nowMs ? near : null;
}
/** "Wed 6:00 AM" on this computer's clock; "Jan 9" when that is a week or more away. */
export function etaWord(ms: number, nowMs: number): string {
  const d = new Date(ms);
  if (ms - nowMs > 6 * DAY_MS) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${d.toLocaleDateString([], { weekday: 'short' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** Nearer than this the ship is there. */
export const THERE_KM = 10;
/** A port farther than this, or one it would have to go faster than this to reach in time, is another of the same name. */
export const FAR_KM = 6000;
export const FAST_KMH = 80;

export interface Going {
  port: Port;
  km: number;
  /** when it says it arrives; null for a time not sent or gone by */
  eta: number | null;
}
/** Where a ship with a position is on its way to; null when it is there, or the text names no port it can be. */
export function goingTo(s: Pick<Ship, 'lat' | 'lon' | 'destination' | 'eta'>, nowMs: number): Going | null {
  if (s.lat === null || s.lon === null) return null;
  const port = portOf(s.destination);
  if (!port) return null;
  const km = kmBetween({ lat: s.lat, lon: s.lon }, port);
  const eta = etaMs(s.eta, nowMs);
  if (km < THERE_KM || km > FAR_KM || (eta !== null && km > (FAST_KMH * (eta - nowMs)) / 3600_000)) return null;
  return { port, km, eta };
}
/** The card's "Going to": the port and when, else what the crew typed. */
export function goingWord(s: Pick<Ship, 'lat' | 'lon' | 'destination' | 'eta'>, nowMs: number): string | null {
  const g = goingTo(s, nowMs);
  return g ? g.port.name + (g.eta === null ? '' : `, ${etaWord(g.eta, nowMs)}`) : s.destination;
}
