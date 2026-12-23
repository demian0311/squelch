// The signals behind the Airplanes and Ships lists, named and said in plain words: the line above each list.

export interface SignalName {
  name: string;
  /** What it is, for someone who has never met the name; read after it. */
  say: string;
  /** How the paragraph of the band's guide that explains it starts: a click on the line opens About there. */
  at: string;
}

export const SIGNALS = {
  adsb: { name: 'ADS-B', say: 'each plane broadcasts its own GPS position, height and speed, on 1090 MHz', at: 'ADS-B (' },
  voice: { name: 'Voice (AM)', say: 'pilots and controllers talking, between 118 and 137 MHz', at: 'Voice is AM' },
  acars: { name: 'ACARS', say: 'short texts between planes and their airlines, around 130 MHz', at: 'ACARS (' },
  ais: { name: 'AIS', say: 'each ship sends its own name, position and speed, on 161.975 and 162.025 MHz', at: 'AIS (' },
} satisfies Record<string, SignalName>;
