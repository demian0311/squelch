// Calls into the Rust side, and the shapes it sends back.
import { bytesFromBase64, decodeFeed, guarded } from './feed';
import { invoke, listen, served } from './link';
import * as remote from './served';
import type { ReadSlot, Slot } from './schedule';

export type Mode = 'wfm' | 'nfm' | 'am' | 'usb' | 'lsb' | 'none' | 'p25' | 'dmr';

export interface Bookmark {
  mhz: number;
  name: string;
  mode?: Mode | null;
  /** Free text about the frequency. */
  notes?: string | null;
}

export interface Band {
  id: string;
  group: string;
  name: string;
  icon: string;
  mode: Mode;
  low_mhz: number;
  high_mhz: number;
  start_mhz: number;
  decoder?: string | null;
  /** Shown in the rail instead of the frequency range. */
  sub?: string;
  /** What frequencies are for, known to the app; nobody saved them. */
  names?: { mhz: number; name: string; mode?: Mode | null }[];
  bookmarks: Bookmark[];
}

export interface BandPlan {
  groups: { id: string; name: string }[];
  bands: Band[];
}

export interface Bands {
  plan: BandPlan;
  path: string | null;
  error: string | null;
}

/** One repeater, from the user's own file or Hearham's list. */
export interface Repeater {
  /** Unique even when two share a frequency */
  id: string;
  call: string;
  city: string;
  mhz: number;
  lat: number;
  lon: number;
  /** "+", "-", "s" for a non-standard split, or "" */
  shift: string;
  /** CTCSS Hz ("123.0"), DCS ("D023"), "CSQ", or "" */
  tone: string;
  modes: string[];
}

export interface Detected {
  hz: number;
  width_hz: number;
  snr_db: number;
  /** FM: shows HD Radio sidebands; null when not looked at or too near the capture's edge. */
  hd?: boolean | null;
}

/** A station on the FCC's list near the location. */
export interface FmStation {
  hz: number;
  call: string;
  city: string;
  state: string;
  km: number;
  /** Where the transmitter stands. */
  lat: number;
  lon: number;
  /** How far it should carry, km: a guess from its power and antenna height. */
  reach_km: number;
  /** A guess from its power and antenna height. */
  in_reach: boolean;
}

export interface AmStation {
  hz: number;
  call: string;
  city: string;
  state: string;
  lat: number;
  lon: number;
  km: number;
  /** how far its daytime ground wave carries, km */
  reach_km: number;
  /** By day, a guess from its daytime power. */
  in_reach: boolean;
  /** A clear-channel station heard after dark from far away. */
  at_night: boolean;
}

export interface Status {
  device: string;
  simulated: boolean;
  /** Demo mode: where its made-up data is set (`at` is "lat, lon"); shown instead of the saved location. */
  place?: { at: string; name: string } | null;
  error: string | null;
  sample_rate: number;
  center_hz: number;
  tuned_hz: number;
  mode: Mode;
  playing: boolean;
  gains: number[];
  /** Tuner bypassed below 24 MHz, the antenna sampled straight: no signal boost applies. */
  direct: boolean;
  floor_db: number;
  channel_snr_db: number;
  squelch_db: number | null;
  squelch_open: boolean;
  /** Station data of the tuned FM station, once any has been decoded. */
  rds: Rds | null;
  sondes: Sonde[];
  /** Frequencies the balloon decoders are trying. */
  decoding_hz: number[];
  /** Aircraft decoder, while it runs. */
  adsb: Adsb | null;
  signals: Detected[];
  /** The tuned FM station shows HD Radio sidebands. */
  hd_sidebands: boolean;
  /** HD Radio decoding of the tuned station, while it is on. */
  hd: Hd | null;
  /** HD pictures; only present on the status that follows a change. */
  hd_images: HdImage[] | null;
  play: Playing | null;
  /** Trunked radio receiver, in P25 mode. */
  p25: P25 | null;
  /** Two-slot digital voice receiver, in DMR mode. */
  dmr: Dmr | null;
  /** The Repeaters screen's receiver, while it is on. */
  repeaters: RepeaterScan | null;
  /** All of a wide band in one line per check, while an EMS band is open. `line` rides in the statuses just after a check. */
  look: { looking: boolean; line: { seq: number; parts: { lo_hz: number; hi_hz: number; cells: number[] }[] } | null } | null;
  /** Aircraft messages, while a band with the ACARS decoder is selected. */
  acars: Acars | null;
  /** Utility meters, while the 915 MHz band is selected. */
  meters: Meters | null;
  ships: Ships | null;
  /** Ham stations, while 2 m is open. */
  aprs: Aprs | null;
  /** FT8 messages, while USB sits on a band's FT8 frequency. */
  ft8: Ft8 | null;
  cw: Cw | null;
  /** Crystal correction applied now, ppm; positive means the crystal runs fast. */
  ppm: number;
  /** The crystal error last measured, on a strong FM station or a P25 control channel. */
  crystal: { ppm: number; hz: number } | null;
}
/** A talkgroup call granted by the control channel. */
export interface P25Call {
  group: number;
  /** Radio ID of the talker; 0 until a grant names it. */
  source: number;
  /** Voice channel, true frequency. */
  hz: number;
  encrypted: boolean;
  /** Phase 2 (TDMA) channel, which the receiver cannot play. */
  tdma: boolean;
  emergency: boolean;
  /** Receiver clock (`P25.now_secs`) when granted. */
  at_secs: number;
}
/** A talkgroup heard on this site in the last `WINDOW_MIN` minutes. */
export interface P25Talkgroup {
  group: number;
  /** Calls in the window. */
  calls: number;
  /** Receiver clock (`P25.now_secs`) of the last call. */
  last_secs: number;
  /** Voice channel and talker of the last call. */
  hz: number;
  source: number;
  /** The last call was encrypted, or on a Phase 2 channel: this receiver cannot play it. */
  encrypted: boolean;
  tdma: boolean;
  /** An emergency call in the window. */
  emergency: boolean;
  /** Calls per minute across the window, oldest first. */
  minutes: number[];
}
/** One DMR call: a talkgroup or a private call on one time slot. */
export interface DmrCall {
  /** Time slot 1 or 2. */
  slot: number;
  group: boolean;
  /** Talkgroup or called radio; null until a header or the embedded signalling is read. */
  dst: number | null;
  src: number | null;
  emergency: boolean;
  encrypted: boolean;
  start_secs: number;
  last_secs: number;
  frames: number;
  bad_frames: number;
}
export interface DmrSlot {
  call: DmrCall | null;
  /** This slot's voice goes to the speaker. */
  playing: boolean;
  calls: number;
}
/** One repeater output the Repeaters screen watches. */
export interface RepeaterState {
  hz: number;
  /** The DMR receiver's state, on a DMR repeater in the capture. */
  dmr: Dmr | null;
  /** FM: a carrier is on now. */
  on_air: boolean;
  /** Inside the capture, so it can be heard. */
  heard: boolean;
  /** Engine seconds when it last carried something. */
  last_on_secs: number | null;
}
export interface RepeaterScan {
  now_secs: number;
  playing: number | null;
  hold: number | null;
  channels: RepeaterState[];
}
export interface Dmr {
  now_secs: number;
  /** A DMR sync was seen in the last two seconds. */
  heard: boolean;
  source: 'repeater' | 'radio' | 'direct' | null;
  colour_code: number | null;
  slots: [DmrSlot, DmrSlot];
  /** Calls that ended, newest first. */
  recent: DmrCall[];
  /** Why voice cannot play (mbelib missing). */
  voice_error: string | null;
  bursts_per_sec: number;
  encrypted_calls: number;
}
export interface P25 {
  state: 'searching' | 'control' | 'voice';
  now_secs: number;
  nac: number | null;
  wacn: number | null;
  system: number | null;
  rfss: number | null;
  site: number | null;
  control_hz: number | null;
  /** Dongle frequency error measured on the control channel. */
  ppm: number | null;
  messages_per_sec: number;
  call: P25Call | null;
  /** Talkgroups heard in the window, busiest first. */
  groups: P25Talkgroup[];
  /** Why voice cannot play (mbelib missing). */
  voice_error: string | null;
  voice_errors_pct: number;
  /** Hopping across the band for a control channel: which hop, of how many, and its edges. */
  scan: { hop: number; hops: number; lo_hz: number; hi_hz: number } | null;
  /** Carrier under test while searching. */
  trying_hz: number | null;
  /** Carriers tested since the search started. */
  tried: number[];
}
/** HD Radio decoder state. `program` 0 is HD1. */
export interface Hd {
  error: string | null;
  program: number;
  programs: number[];
  synced: boolean;
  digital: boolean;
  name: string | null;
  slogan: string | null;
  message: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  mer_db: number | null;
  ber: number | null;
  images_rev: number;
  /** How far along the furthest logo or album art still arriving is, 0–1. */
  incoming: number | null;
}
/** `kind`: logo, art, traffic (one tile of a 3×3 map, `row`/`col` from 1) or weather. */
export interface HdImage {
  kind: 'logo' | 'art' | 'traffic' | 'weather';
  name: string;
  row: number;
  col: number;
  data_url: string;
}

/** RDS station data. `ps` is 8 characters and often scrolls; `call` comes from the PI code. */
export interface Rds {
  pi: number | null;
  call: string | null;
  ps: string | null;
  radiotext: string | null;
  pty: string | null;
  title: string | null;
  artist: string | null;
}

/** An ACARS block. Downlinks (block id a digit) carry `msn` and `flight`; the others leave them empty. */
export interface AcarsMessage {
  /** Counts up from 1 each time decoding starts. */
  id: number;
  at_ms: number;
  /** The channel it was heard on. */
  hz: number;
  mode: string;
  registration: string;
  /** The block it acknowledges; null is NAK. */
  ack: string | null;
  label: string;
  block_id: string;
  /** More blocks of the same message follow. */
  more: boolean;
  msn: string;
  flight: string;
  text: string;
}

/** One FT8 message from one 15 s slot. */
/** CW (Morse) read on the tuned frequency. */
export interface Cw {
  /** the newest characters read */
  text: string;
  /** characters read since the frequency was tuned */
  count: number;
  /** the tone, Hz of audio; 0 before one is found */
  pitch_hz: number;
  /** words per minute; 0 before it is known */
  wpm: number;
  /** a tone is keyed at the pitch now; without one, pitch and speed are guesses on noise */
  tone: boolean;
}
export type Ft8Mode = 'ft8' | 'ft4';
/** One FT8 or FT4 dial (USB carrier) the engine decodes. */
export interface Ft8Dial {
  hz: number;
  mode: Ft8Mode;
}
export interface Ft8Message {
  mode: Ft8Mode;
  /** Start of the slot, UTC ms. */
  slot_ms: number;
  /** Dial (the USB carrier) while the slot was heard. */
  dial_hz: number;
  /** Audio offset above the dial. */
  hz: number;
  /** Start of the transmission after the slot boundary, s. */
  dt: number;
  /** The decoder's sync score: higher is stronger. Not dB. */
  score: number;
  text: string;
}

/** A meter's message: the number on its plate and the running total on its dial. */
export interface MeterMessage {
  /** Counts up from 1 since decoding started. */
  id: number;
  /** When it was decoded, Unix milliseconds. */
  at_ms: number;
  number: number;
  kind: 'gas' | 'water' | 'electric' | 'unknown';
  /** In the meter's own unit. */
  reading: number;
  snr_db: number;
}
export interface Meters {
  /** Messages of the last seconds, newest last; the page keeps its own list. */
  messages: MeterMessage[];
  heard: number;
}

/** A ship heard on AIS, as it stands: every field is what it last said, null until it says it. */
export interface Ship {
  mmsi: number;
  /** what the ship sent */
  name: string | null;
  /** the name on its FCC licence, put on by the page while the ship has sent none */
  listed?: string;
  callsign: string | null;
  /** AIS ship type, 1-99: 60s passenger, 70s cargo, 80s tanker. */
  ship_type: number | null;
  length_m: number | null;
  beam_m: number | null;
  destination: string | null;
  /** When it says it arrives there: month, day, hour and minute, UTC; none from a radio on an older version. */
  eta?: [number, number, number, number] | null;
  draught: number | null;
  /** Navigational status: 0 under way, 1 at anchor, 5 moored, 7 fishing, 8 sailing. */
  status: number | null;
  lat: number | null;
  lon: number | null;
  /** Knots. */
  speed: number | null;
  /** Course over ground, degrees true. */
  course: number | null;
  /** Where the bow points, degrees true. */
  heading: number | null;
  class_b: boolean;
  first_ms: number;
  last_ms: number;
  pos_ms: number;
  messages: number;
  /** Mean of its last few messages, dB full scale. */
  power_db: number;
  channel: 'A' | 'B';
  /** How much of the time since `last_ms` another band was open; none from a radio on an older version. */
  away_ms?: number;
}
export interface Ships {
  /** Channels being decoded now, Hz; empty when neither is in the capture. */
  channels: number[];
  /** Most recently heard first. */
  ships: Ship[];
  heard: number;
  /** The recording of both channels, while one runs. */
  tape: { path: string; bytes: number; full: boolean } | null;
  /** Where the last recording went, once stopped. */
  last_tape: string | null;
}
/** One ship on one day of the ship log. */
export interface ShipSeen {
  mmsi: number;
  name: string | null;
  callsign: string | null;
  ship_type: number | null;
  length_m: number | null;
  destination: string | null;
  class_b: boolean;
  first_ms: number;
  last_ms: number;
  lat: number | null;
  lon: number | null;
}
export interface ShipDay {
  /** "2026-12-17", UTC. */
  day: string;
  ships: ShipSeen[];
}

export interface AprsWeather {
  wind_deg: number | null;
  wind_mph: number | null;
  gust_mph: number | null;
  temp_f: number | null;
  /** Rain in the last hour, inches. */
  rain_in: number | null;
  humidity: number | null;
  pressure_mb: number | null;
}

export interface AprsStation {
  /** Its callsign, or the object's own name. */
  name: string;
  /** Who sent it, when it is an object. */
  by: string | null;
  /** Symbol table and code, two characters. */
  symbol: string | null;
  lat: number | null;
  lon: number | null;
  course: number | null;
  speed_kn: number | null;
  alt_ft: number | null;
  weather: AprsWeather | null;
  comment: string;
  status: string | null;
  /** The last message it sent another station: to whom, and the text. */
  message: [string, string] | null;
  /** The relays the last packet came through; '' is one that gave no name. Empty: heard straight from the station. */
  via: string[];
  heard: number;
  at_ms: number;
  pos_ms: number;
  power_db: number;
}

export interface Aprs {
  /** The channel is in the capture. */
  listening: boolean;
  stations: AprsStation[];
  /** Packets since decoding started. */
  heard: number;
}

export interface Ft8 {
  /** Messages of the last few slots, oldest slot first; the panel keeps its own list. */
  messages: Ft8Message[];
  /** Slots decoded since decoding started. */
  slots: number;
  last_slot_ms: number | null;
}

export interface Acars {
  /** Channels being decoded now. */
  channels: number[];
  /** Messages of the last few seconds, oldest first; the panel keeps its own list. */
  messages: AcarsMessage[];
  /** Blocks decoded since decoding started. */
  heard: number;
}

/** A weather balloon heard by the decoders. Position fields are null until a GPS fix arrives. */
export interface Sonde {
  kind: string;
  serial: string;
  hz: number;
  frame: number | null;
  time: string | null;
  lat: number | null;
  lon: number | null;
  alt_m: number | null;
  speed_ms: number | null;
  heading_deg: number | null;
  climb_ms: number | null;
  frames: number;
  age_s: number;
}

/** An aircraft heard on 1090 MHz. Fields are null until a message carrying them arrives. */
export interface Aircraft {
  /** 24-bit address, six hex digits. */
  icao: string;
  callsign: string | null;
  /** Pressure altitude. */
  alt_ft: number | null;
  speed_kt: number | null;
  /** Track over the ground, or heading when `airspeed`. */
  heading_deg: number | null;
  airspeed: boolean;
  vrate_fpm: number | null;
  lat: number | null;
  lon: number | null;
  /** Seconds since the last message, and since the last position. */
  age_s: number;
  pos_age_s: number | null;
  messages: number;
  snr_db: number;
  /** From the address alone; null where no rule is known. */
  registration: string | null;
  country: string | null;
  category: string | null;
  squawk: string | null;
  emergency: string | null;
  /** A collision-avoidance advisory is active. */
  advisory: boolean;
  alert: boolean;
  spi: boolean;
  on_ground: boolean | null;
  gnss_alt_ft: number | null;
  selected_alt_ft: number | null;
  /** The selected altitude comes from the flight computer, not the autopilot panel. */
  selected_alt_fms: boolean;
  selected_heading_deg: number | null;
  baro_hpa: number | null;
  modes: string[];
  adsb_version: number | null;
  /** Has broadcast; otherwise known only from radar replies, and never has a position. */
  broadcasting: boolean;
  seen_s: number;
}
/** One aircraft on one flight in the log. */
export interface Flight {
  icao: string;
  callsign: string | null;
  registration: string | null;
  country: string | null;
  category: string | null;
  squawk: string | null;
  emergency: string | null;
  first_ms: number;
  last_ms: number;
  points: number;
  max_alt_ft: number | null;
  messages: number;
}
export interface TrackPoint {
  t: number;
  la: number;
  lo: number;
  a?: number;
}
export interface Adsb {
  aircraft: Aircraft[];
  frames_per_sec: number;
}

/** A space station pass; times are Unix seconds. */
export interface IssPass {
  rise: number;
  top: number;
  set: number;
  /** Degrees above the horizon at `top`. Higher is nearer: louder and longer. */
  max_elevation: number;
  /** Compass bearing (0 = north, 90 = east) where the station comes up and goes down. */
  rise_az: number;
  set_az: number;
  /** Ground track a few minutes either side of the pass. */
  track: GroundPoint[];
}

/** A point under the station; `t` is Unix seconds. */
export interface GroundPoint {
  t: number;
  lat: number;
  lon: number;
  alt_km: number;
}

export interface Iss {
  /** The location text is not a ZIP code, state or "lat, lon". */
  bad_location: boolean;
  /** The location is a whole state, so times are rougher. */
  approximate: boolean;
  site: { lat: number; lon: number } | null;
  /** Unix seconds of the orbit data's epoch; null before the first download. */
  tle_epoch: number | null;
  passes: IssPass[];
}

export interface Setup {
  sample_rate: number;
  fft_size: number;
  below_floor_db: number;
  range_db: number;
}

export interface Row {
  centerHz: number;
  bins: Uint8Array;
}

export type Theme = Record<string, string>;

/** `hf`: a long wire, hears below 24 MHz. `vhf`: a whip, hears 24 MHz and up. `both`: a wideband antenna. */
export type Antenna = 'hf' | 'vhf' | 'both';
/** Bands the antenna can't hear: `show` dimmed in place, `fold` into one closed group at the end, `hide` (Find still reaches them). */
export type Unheard = 'show' | 'fold' | 'hide';

/** settings.toml; a missing key takes the app's default. */
export interface Settings {
  location?: string | null;
  squelch?: number | null;
  /** Set by hand; without it the measured error applies. */
  crystal_ppm?: number | null;
  show_dead_air?: boolean | null;
  /** Which bands the connected antenna hears; missing means both. */
  antenna?: Antenna | null;
  /** What the band list does with bands the antenna can't hear; missing means fold. */
  unheard?: Unheard | null;
  /** Squelch's own light or dark look, where there is no Omarchy theme; missing means the computer's choice. */
  colours?: 'light' | 'dark' | null;
  units?: 'miles' | 'kilometres' | 'nautical' | null;
  /** `cpu` forces the 2D renderer, to check it on a machine that has WebGL. */
  waterfall?: string | null;
}

export interface SettingsFile {
  settings: Settings;
  path: string | null;
  error: string | null;
}

export interface ScheduleFile {
  slots: ReadSlot[];
  path: string | null;
  error: string | null;
}

export const setup = () => invoke<Setup>('setup');
export const settings = () => invoke<SettingsFile>('settings');
export const saveSettings = (settings: Settings) => invoke<void>('save_settings', { settings });
export const schedule = () => invoke<ScheduleFile>('schedule');
export const saveSchedule = (slots: Slot[]) => invoke<ScheduleFile>('save_schedule', { slots });
/** Wake the computer at this time (seconds since the epoch), or at no time. Rejects with why it can't. */
export const setWake = (at: number | null) => invoke<void>('set_wake', { at });
/** The command that lets Squelch set the wake alarm, ready to paste in a terminal. */
export const wakeSetupCommand = () => invoke<string>('wake_setup_command');
/** Keep the computer awake for this many seconds from now; 0 lets it go. */
export const holdAwake = (secs: number) => invoke<void>('hold_awake', { secs });
export const readState = () => invoke<string>('read_state');
export const saveState = (json: string) => invoke<void>('save_state', { json });
/** In a browser the radio keeps the file for every page, so each sends only what it changed. */
export const saveStateChanges = (changes: Record<string, unknown>) => invoke<void>('save_state', { changes });
export const bands = () => invoke<Bands>('bands');
/** Hearham's list: here, on its way, or not to be had; a list that is here answers for the area. */
export type RepeaterList = 'saved' | 'getting' | 'failed';
export const repeaterList = () => invoke<RepeaterList>('repeater_list');
export const repeaters = (location: string) => invoke<Repeater[]>('repeaters', { location });
export interface AirportChannel {
  kind: string;
  mhz: number;
  name: string;
}
export interface Airport {
  ident: string;
  iata: string;
  /** C: an en-route centre's radio site, not an airport */
  size: 'L' | 'M' | 'S' | 'C';
  lat: number;
  lon: number;
  name: string;
  city: string;
  channels: AirportChannel[];
}
export const airportsNear = (lat: number, lon: number) => invoke<Airport[]>('airports_near', { lat, lon });
export const airportsByCode = (codes: string[]) => invoke<Airport[]>('airports_by_code', { codes });
export const fmStations = (location: string) => invoke<FmStation[]>('fm_stations', { location });
export const amStations = (location: string) => invoke<AmStation[]>('am_stations', { location });
/** Puts a RepeaterBook KML export into the user's repeaters file; how many repeaters it held. */
export const addRepeaters = (name: string, kml: string) => invoke<number>('add_repeaters', { name, kml });
export const repeatersMap = (location: string) => invoke<Repeater[]>('repeaters_map', { location });
export const theme = () => invoke<Theme>('theme');
export const tune = (centerHz: number, tunedHz: number) => invoke('tune', { centerHz, tunedHz });
export const setMode = (mode: Mode) => invoke('set_mode', { mode });
export const setGain = (tenths: number | null) => invoke('set_gain', { tenths });
export const setVolume = (volume: number) => invoke('set_volume', { volume });
/** Where recording stands: the file being written, or the last one finished. */
export interface Recording {
  recording: boolean;
  file: string | null;
  secs: number;
  error: string | null;
}
export const record = (on: boolean) => invoke('record', { on });
export const recording = () => invoke<Recording>('recording');

/** One saved recording, as the Recordings screen lists it. */
export interface SavedRecording {
  file: string;
  /** When it started, seconds since the Unix epoch. */
  at: number;
  hz: number;
  mode: Mode;
  secs: number;
  bytes: number;
}
/** A recording being played in place of the live sound. */
export interface Playing {
  file: string;
  secs: number;
  len_secs: number;
  paused: boolean;
  done: boolean;
}
export const recordings = () => invoke<SavedRecording[]>('recordings');
export const deleteRecording = (file: string) => invoke('delete_recording', { file });
export const playRecording = (file: string | null) => invoke('play_recording', { file });
export const playPause = (paused: boolean) => invoke('play_pause', { paused });
export const playSeek = (secs: number) => invoke('play_seek', { secs });
export const setPlaying = (playing: boolean) => invoke('set_playing', { playing });
/** Mute below `db` above the noise floor; null turns squelch off. */
/** Run the weather-balloon decoders on every narrow signal in the capture. */
export const setSondes = (on: boolean) => invoke('set_sondes', { on });
/** Decode ACARS on the US channels in the capture. */
/** Decode FT8 in the USB audio. */
/** Decode FT8/FT4 on these dials wherever they are in the capture; none stops it. */
/** Read CW (Morse) in the tuned sideband audio. */
export const setCw = (on: boolean) => invoke('set_cw', { on });
export const setFt8 = (dials: Ft8Dial[]) => invoke('set_ft8', { dials });
/** Read gas, water and power meters anywhere in the capture. */
export const setMeters = (on: boolean) => invoke('set_meters', { on });
export const setShips = (on: boolean) => invoke('set_ships', { on });
/** Decode ham stations (APRS) on 144.390 MHz. */
export const setAprs = (on: boolean) => invoke('set_aprs', { on });
export const setShipsTape = (on: boolean) => invoke('set_ships_tape', { on });
export const shipsHeard = (days: number) => invoke<ShipDay[]>('ships_heard', { days });
export const setAcars = (on: boolean) => invoke('set_acars', { on });
/** Decode aircraft broadcasts across the capture. */
export const setAdsb = (on: boolean) => invoke('set_adsb', { on });
export const setAirTurns = (turns: { planesS: number; messagesS: number } | null) => invoke('set_air_turns', { planesS: turns?.planesS ?? null, messagesS: turns?.messagesS ?? null });
export const setBandLook = (ranges: [number, number][] | null) => invoke('set_band_look', { ranges });
export const setSite = (lat: number | null, lon: number | null) => invoke('set_site', { lat, lon });
export const airFlights = (days: number) => invoke<Flight[]>('air_flights', { days });
export const airTrack = (icao: string, fromMs: number, toMs: number) => invoke<TrackPoint[]>('air_track', { icao, fromMs, toMs });
/** Where each ship under way was since a time, by MMSI, oldest first. */
export const shipTracks = (sinceMs: number) => invoke<Record<string, TrackPoint[]>>('ship_tracks', { sinceMs });
/** A ship as it was when it last sent its position, from the log; null when that was before `sinceMs`. */
export const shipLastPlaced = (mmsi: number, sinceMs: number) => invoke<Ship | null>('ship_last_placed', { mmsi, sinceMs });
export const airTracks = (sinceMs: number) => invoke<Record<string, TrackPoint[]>>('air_tracks', { sinceMs });
export const airMessages = (days: number, max: number) => invoke<AcarsMessage[]>('air_messages', { days, max });
/** Decode HD Radio on the tuned FM station: 0 = HD1, null = off. */
export const setHd = (program: number | null) => invoke('set_hd', { program });
/** P25: only `hold` plays (null: any talkgroup), and nothing in `skip` does. */
/** The Repeaters screen: watch these outputs at once, play the held one or whoever talks first; an empty list stops. */
export const setRepeaterScan = (channels: { hz: number; dmr: boolean }[], hold: number | null) => invoke('set_repeater_scan', { channels, hold });
export const setP25Picks = (hold: number | null, skip: number[]) => invoke('set_p25_picks', { hold, skip });
export const setSquelch = (db: number | null) => invoke('set_squelch', { db });
/** Correct the dongle's crystal by `ppm`, positive when it runs fast. */
export const setPpm = (ppm: number) => invoke('set_ppm', { ppm });

/** Add or change a bookmark in the bands file (found by frequency within band `band`); resolves to the list as now read. */
export const saveBookmark = (band: string, bookmark: Bookmark) => invoke<Bands>('save_bookmark', { band, bookmark });
export const deleteBookmark = (band: string, mhz: number) => invoke<Bands>('delete_bookmark', { band, mhz });
/** A desktop notification, if the system has one. */
export const notify = (title: string, body: string) => invoke<void>('notify', { title, body });

/** Space station passes over a ZIP code, state or "lat, lon" for the next two days. */
export const iss = (location: string) => invoke<Iss>('iss', { location });

/** The station's ground track, 45 min back to 100 min ahead. */
export const issTrack = () => invoke<GroundPoint[]>('iss_track');
/** One scheduled number-station transmission (`numbers::Event`); `khz` null for a search. */
export interface NumberEvent {
  station: string;
  khz: number | null;
  mode: string;
  note: string;
  /** Unix seconds. */
  start: number;
}
export const numberStations = () => invoke<NumberEvent[]>('number_stations');
/** When the schedule was fetched, Unix seconds; null with none saved. */
export const numbersFetched = () => invoke<number | null>('numbers_fetched');
/** Newer days of the schedule landed. */
export const onNumbers = (f: () => void) => listen('numbers', () => f());
/** One elevation tile (terrarium PNG) as a data URL, or null when neither cached nor downloadable. */
export interface PlaneInfo {
  known: boolean;
  maker: string;
  model: string;
  /** "B738" */
  icao_type: string;
  owner: string;
  registration: string;
  /** the year it was built; empty without the list downloaded in Settings */
  year: string;
  photo: string | null;
}
export const planeInfo = (icao: string) => invoke<PlaneInfo | null>('plane_info', { icao });
/** A free photo of one aircraft; its author and licence must be shown with it. */
export interface PlanePhoto {
  photo: string;
  by: string;
  licence: string;
  page: string;
}
export const planePhoto = (registration: string) => invoke<PlanePhoto | null>('plane_photo', { registration });
/** The airports a flight (CFG144) usually calls at, in the order flown; empty when not known. */
export const usualRoute = (callsign: string) => invoke<string[]>('usual_route', { callsign });
/** The types of these aircraft (B738) by address, from the list downloaded in Settings; one it does not have is left out. */
export const planeTypes = (icaos: string[]) => invoke<Record<string, string>>('plane_types', { icaos });
/** How many aircraft the downloaded list has; 0 without one. */
export const planeTypesSaved = () => invoke<number>('plane_types_saved');
export const getPlaneTypes = () => invoke<number>('get_plane_types');
export const removePlaneTypes = () => invoke<void>('remove_plane_types');
/** The names of US ships by MMSI, from the FCC's licences; a ship it does not know is left out. */
export const shipNames = (mmsis: number[]) => invoke<Record<string, string>>('ship_names', { mmsis });
/** What Wikidata knows about one ship. */
export interface ShipInfo {
  known: boolean;
  name: string;
  about: string;
  kind: string;
  owner: string;
  operator: string;
  /** the year it entered service */
  since: string;
  imo: string;
  /** its Wikipedia article, else its Wikidata page */
  page: string;
  photo: string | null;
  /** the photo's author and licence, and its page */
  credit: string;
  photo_page: string;
}
/** Rejects with the reason ("no network") when there is no answer. */
export const shipInfo = (mmsi: number) => invoke<ShipInfo | null>('ship_info', { mmsi });
/** What the FCC licence record says about a US amateur call. */
export interface CallInfo {
  known: boolean;
  name: string;
  kind: string;
  class: string;
  city: string;
  lat: number | null;
  lon: number | null;
  grid: string;
  uls_url: string;
}
/** The FCC record of a US call sign; null for other calls. Rejects with the reason ("no network") when there is no answer. */
export const callInfo = (call: string) => invoke<CallInfo | null>('call_info', { call });
export const openLink = (url: string) => invoke<void>('open_link', { url });
export const terrainTile = (z: number, x: number, y: number) => invoke<string | null>('terrain_tile', { z, x, y });
export interface Rain {
  /** when the radar saw it, ISO 8601; null where no US radar reaches */
  at: string | null;
  /** PNG data URLs that each cover the whole area */
  pictures: string[];
}
/** The newest rain radar over an area, degrees; null when it cannot be had. */
export const rain = (west: number, south: number, east: number, north: number) => invoke<Rain | null>('rain', { west, south, east, north });
/** One harbour map tile (a vector tile in base64), or null when it is neither saved nor downloadable. */
export const harbourTile = (z: number, x: number, y: number) => invoke<string | null>('harbour_tile', { z, x, y });
/** The harbour maps downloaded in Settings (`data/harbours.json`), or null. */
export const harbourPorts = () => invoke<string | null>('harbour_ports');
export const getHarbourPorts = () => invoke<string>('get_harbour_ports');
export const removeHarbourPorts = () => invoke<void>('remove_harbour_ports');
/** "Ready for offline" (`offline.rs`). */
export interface OfflineState {
  /** the parts still on their way; empty when no job runs */
  getting: string[];
  tiles: number;
  tiles_done: number;
  /** the last job; null when none was done. `at` in Unix seconds */
  saved: { at: number; place: string; missing: string[] } | null;
}
export const offlineState = () => invoke<OfflineState>('offline_state');
export const getOffline = (place: string, tiles: [z: number, x: number, y: number][]) => invoke<void>('get_offline', { place, tiles });
export const removeOffline = () => invoke<void>('remove_offline');
/** A shaded local map saved on disk under `key`, or null. */
export const ground = (key: string) => invoke<string | null>('ground', { key });
export const saveGround = (key: string, dataUrl: string) => invoke<void>('save_ground', { key, dataUrl });

let handlers: { onRow: (r: Row) => void; onStatus: (s: Status) => void } | null = null;

/** Start the engine, then pull its rows and status one request at a time: a page that falls behind skips rows instead of queueing them. */
export async function start(onRow: (r: Row) => void, onStatus: (s: Status) => void) {
  if (served) return remote.start(onRow, onStatus);
  const pulling = handlers !== null;
  handlers = { onRow, onStatus };
  await invoke('start');
  if (!pulling) pull();
}

async function pull() {
  for (;;) {
    const b64 = await invoke<string>('feed').catch(() => null);
    if (b64 === null) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    const got = guarded('decode', () => decodeFeed<Status>(bytesFromBase64(b64)));
    if (!got) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    const { status, rows } = got;
    if (status) guarded('status', () => handlers?.onStatus(status));
    for (const r of rows) guarded('row', () => handlers?.onRow(r));
  }
}

export const onTheme = (f: (t: Theme) => void) => listen<Theme>('theme', (e) => f(e.payload));
export const onRepeaters = (f: () => void) => listen('repeaters', () => f());
export const onSettings = (f: (s: SettingsFile) => void) => listen<SettingsFile>('settings', (e) => f(e.payload));
export const onSchedule = (f: (s: ScheduleFile) => void) => listen<ScheduleFile>('schedule', (e) => f(e.payload));
export const onBands = (f: (b: Bands) => void) => listen<Bands>('bands', (e) => f(e.payload));
/** Fresh orbit data was downloaded. */
export const onIss = (f: () => void) => listen('iss', () => f());

/** Tells the other pages on the same radio; nothing to tell in the app. */
export const share = (key: string, value: unknown) => {
  if (served) invoke('share', { key, value }).catch(() => {});
};
/** This page only follows what another one does, so it saves nothing on its behalf. */
export const following = () => served && remote.following();
export const planStay = () => invoke('plan_stay');
export const planEnd = () => invoke('plan_end');
