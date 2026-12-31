<script lang="ts">
  import * as unit from './lib/units.svelte';
  import { onMount, setContext, tick, untrack } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import * as api from './lib/api';
  import { inApp, keepRecording } from './lib/away';
  import { copyText, served } from './lib/link';
  import { dismissNotice, recordingUrl, wakeSound, watchLink, watchShared, type Link, type Shared } from './lib/served';
  import { channelAt, channelList, quietChannels, setRepeaters } from './lib/channels';
  import type { Airport, Band, BandPlan, GroundPoint, Iss, IssPass, Mode, Setup, Status, Theme } from './lib/api';
  import { MODE_NAMES, allBookmarks, bandAt, bandShort, readFrequency, captureCenter, bookmarkNear, namedFrequencies, notOnAir, bandEntryHz, fmtHz, fmtMHz, sayMHz, label, modeAt, Persistence, placeCards, anchor, withoutDeadAir, antennaMissing, fmChannel, rdsName, rdsNow, snapTune, withRds, sondeDrift, sondeName, sondeSummary, withSondes, type Saved, type Signal, keepNewest, onePerFrequency } from './lib/radio';
  import { apply as applyTheme, fromOmarchy, groupHue, type Colours, lut, mix, rampGradient, resolve, terrainColours, waterfallStops } from './lib/theme';
  import { hdLabel, nextHd, trafficGrid } from './lib/hd';
  import { NO_PICKS, folded, groupRows, holdSay, p25Site, p25Summary, systemKey, type Picks } from './lib/p25';
  import { dmrSummary } from './lib/dmr';
  import { keepNamed, mergeMeters, METERS_CENTRE_HZ, metersSay, startMeters, updateNamed, type Hidden, type MeterMap, type Named } from './lib/meters';
  import { MAP_KEEP_MS, dialCounts, dialTitle, filterFt8, ft8Dials, ft8Here, ft8Stations, ft8Summary, mergeFt8, squaresOf, type Ft8Filter, type Ft8Show } from './lib/ft8';
  import Ft8List from './components/Ft8List.svelte';
  import CwPanel from './components/CwPanel.svelte';
  import { cwHere, cwSummary, cwTail } from './lib/cw';
  import Ft8Screen from './components/Ft8Screen.svelte';
  import MetersScreen from './components/MetersScreen.svelte';
  import ShipsScreen from './components/ShipsScreen.svelte';
  import AprsScreen from './components/AprsScreen.svelte';
  import { APRS_CENTRE_HZ, APRS_HZ, NO_STATIONS, aprsSay } from './lib/aprs';
  import { EXACT_KM, heardPlace, measuredFrom, planesHeard, shipHeard, type Whereabouts } from './lib/whereabouts';
  import { ANSWER_MS, comingBy, mineKept, noticeOf, noticeWord, shipName, type Coming, mineStands, withMine, NO_SHIPS, SHIPS_CENTRE_HZ, shipsSay, type Refused, isStation, ownShip, refusedNow, aboardNow } from './lib/ships';
  import { ACARS_CENTRE_HZ, LOG_DAYS, MAX_MESSAGES, acarsPosition, acarsSummary, acarsTime, acarsWho, filterMessages, joinBlocks, labelName, mergeMessages } from './lib/acars';
  import { ageDays, ageLabel, clock, compass, dayLabel, freshness, freshnessNote, groundAt, issRailLine, issTitle, localTime, shortTime, utcTime, overhead, passColour, passWhy, passWord, RECEPTION_DB, until, upcoming } from './lib/iss';
  import BandRail from './components/BandRail.svelte';
  import Waterfall from './components/Waterfall.svelte';
  import BandStrip from './components/BandStrip.svelte';
  import BandPlanRuler from './components/BandPlanRuler.svelte';
  import { BAND_PLANS } from './lib/bandplan';
  import EmsStrip from './components/EmsStrip.svelte';
  import { addLine, emsRanges, isEms, oneEms, railId, type LookLine } from './lib/ems';
  import { bandBlurb, headline, railGroups, SETTINGS_SECTIONS, settingsSection, type SettingsSection } from './lib/nav';
  import StationList from './components/StationList.svelte';
  import NowPlaying from './components/NowPlaying.svelte';
  import { AM_GRID, AM_SLACK_HZ, STRIP_BANDS, SW_GRID, amName, amStationAt, amStripStations, amId, amPoints, amRim, AM_LIMITS, AM_WIDEST_KM, noteCarriers, withAmNames, dialRows, localName, localStations, stationPoints, STATION_LIMITS, STATION_WIDEST_KM, localType, noteHeard, stripTicks, withHeard, type Heard } from './lib/stations';
  import Pane from './components/Pane.svelte';
  import BookmarksScreen from './components/BookmarksScreen.svelte';
  import GuideScreen from './components/GuideScreen.svelte';
  import { guide, guideFor } from './lib/guide';
  import RadioList from './components/RadioList.svelte';
  import RadioScreen from './components/RadioScreen.svelte';
  import RecordingsScreen from './components/RecordingsScreen.svelte';
  import { clockLength, nextAfter, parseRecordingName, timeOfDay } from './lib/recordings';
  import AirplanesScreen from './components/AirplanesScreen.svelte';
  import EmsScreen from './components/EmsScreen.svelte';
  import Talkgroups from './components/Talkgroups.svelte';
  import DmrPanel from './components/DmrPanel.svelte';
  import RepeatersScreen from './components/RepeatersScreen.svelte';
  import StationsScreen from './components/StationsScreen.svelte';
  import AmStationList from './components/AmStationList.svelte';
  import { isDark } from './lib/sun';
  import { viewOf } from './lib/mapview';
  import HomeScreen, { type HomeCard } from './components/HomeScreen.svelte';
  import { STOPS, fmPicks, heardCard, hearing, logNotes, newer, nextPass, nextSlots, nightAm, noteNow, repeaterNote, sunsetAfter, type Kind, type Looked, type Notes } from './lib/home';
  import MapSplit from './components/MapSplit.svelte';
  import { AIR_TURNS, airportPins, airportTalk, airportWindow, followChannel, hearingSay, oneAirplanes, type Hearing, type Talk } from './lib/airplanes';
  import { awakeUntil, newId, nextWake, openWindows, reminders, when, withIds, type Slot, type Window } from './lib/schedule';
  import { bookingOf, earlyMinutes, followPasses, passWindow, recordSpan, slotWindow, toggleBooking, VOICE_MHZ } from './lib/passbook';
  import * as store from './lib/store';
  import IssMap from './components/IssMap.svelte';
  import NumberStations from './components/NumberStations.svelte';
  import { kindOf, numberNames, numberRows, numbersSummary, tuneOf, whatLine } from './lib/numbers';
  import RepeaterMap from './components/RepeaterMap.svelte';
  import AircraftMap from './components/AircraftMap.svelte';
  import { extendWakes, joinWakes, WAKE_MS, type Wakes } from './lib/wake';
  import { ADSB_CENTRE_HZ, TRAIL_KEEP_MS, adsbSummary, aircraftFacts, aircraftLine, aircraftRows, extendTrails, tracksToDraw, trailRunsKept, filterFlights, flightDays, flightLine, flightName, isAlarm, mapFrame, nearSite, pickedFirst, type Trails } from './lib/adsb';
  import Level from './components/Level.svelte';
  import { DEFAULT_VIEW, REACH_KM, WIDEST_KM, heldOutputs, liveOutputs, repeaterPoints, sameLevels, type HeardOutput, type MapView } from './lib/repeaters';
  import { bestCentre, keepRows, outputAt, rememberHeard, repRows, scanChannels, scanTuned, type RepRow } from './lib/repscreen';
  import OfflineReady from './components/OfflineReady.svelte';
  import NoRepeaters from './components/NoRepeaters.svelte';
  import OwnRepeaters from './components/OwnRepeaters.svelte';
  import Icon from './components/Icon.svelte';
  import { IM_HERE, type ImHere } from './components/MapHere.svelte';
  import ChannelBoard from './components/ChannelBoard.svelte';
  import BoardActivity from './components/BoardActivity.svelte';
  import { HAM_BOARD_IDS, hamBoard } from './lib/hamboard';
  import { BOARDS, SHOW_AFTER_MIN, activity, boardFor, channelOn, listened, liveOn, parseHistory, record, sideView, sidesIn, spanText, type Minute } from './lib/board';

  const BANDWIDTH: Record<Mode, number> = { wfm: 200_000, nfm: 12_500, am: 8_000, usb: 2_800, lsb: 2_800, none: 10_000, p25: 12_500, dmr: 12_500 };
  // a card's border and padding, its signal bar and its bookmark, each with its gap
  const CARD_PAD_PX = 15;
  const CARD_BAR_PX = 18;
  const CARD_KEPT_PX = 14;
  const CARD_HD_PX = 36;
  const CARD_MAX_PX = 240;
  // HD signal quality (nrsc5's MER) mapped onto the level bar, empty to full
  const HD_MER_DB = [2, 14];
  const HD_AUDIO_HOLD_MS = 3_000;
  // The signal cards give way before the waterfall does: as the box gets shorter they lose their second line, then
  // their third, then only the dots stay; the spectrum line shrinks from SPEC_H to SPEC_MIN in between.
  const LANES = [34, 14];
  // FM cards have a second line, the station's type
  const FM_LANES = [48, 14];
  const SPEC_H = 130;
  const SPEC_MIN = 48;
  // Waterfall.svelte's frequency axis and its smallest waterfall; BandStrip.svelte's height with its border
  const WF_AXIS = 22;
  const WF_MIN = 60;
  const BAND_STRIP_H = 31;
  // BandPlanRuler.svelte open and folded, border included
  const PLAN_H = 18;
  const PLAN_THIN_H = 10;
  // EmsStrip.svelte: scale, picture and words, with its border
  const EMS_STRIP_H = 80;
  // the waterfall's spectrum line while the panel has the screen
  const STRIP_SPEC_H = 24;
  const MIN_SPAN = 25_000;
  // a measurement past this is a bad one; cheap dongles are within about 100 ppm
  const MAX_PPM = 200;
  // the signal meter's full scale, dB above the noise floor
  const METER_DB = 40;
  // keep the listened-to frequency off the tuner's centre
  const DC_OFFSET = 60_000;

  let setup = $state.raw<Setup>({ sample_rate: 2_400_000, fft_size: 2048, below_floor_db: 8, range_db: 60 });
  let plan = $state.raw<BandPlan>({ groups: [], bands: [] });
  let bandsPath = $state<string | null>(null);
  let bandsError = $state<string | null>(null);
  // light or dark, where there is no Omarchy theme to follow
  let colours = $state<Colours>(store.getSettings().colours ?? 'auto');
  /** What the computer's theme file says; empty without Omarchy. */
  let themeFile = $state.raw<Theme>({});
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  let dark = $state(systemDark.matches);
  let theme = $derived(resolve(themeFile, colours, dark));
  let status = $state.raw<Status | null>(null);

  let bandId = $state<string | null>(null);
  let vs = $state(100_200_000);
  let ve = $state(102_000_000);
  let center = $state(101_400_000);
  let tuned = $state(101_100_000);
  let mode = $state<Mode>('wfm');
  let playing = $state(true);
  // recording: what the engine says, and the moment it started on the clock below
  let rec = $state<api.Recording | null>(null);
  let recAt = $state(0);
  // when the last recording ended, and whether its path was copied since
  let recEndS = $state(0);
  let recCopied = $state(false);
  // the Recordings screen: every saved file, and the row it opens on
  let recordingsOpen = $state(false);
  let recordingsList = $state.raw<api.SavedRecording[]>([]);
  let recFocus = $state<string | null>(null);
  // the recording playing in place of the live sound, and the one already played on from when it ended
  let play = $derived(status?.play ?? null);
  // the top bar, space and the sub-line are the recording's while it plays or its screen is open
  let recOwns = $derived(!!play && (!play.paused || recordingsOpen));
  let barPlay = $derived(recOwns ? play : null);
  let playedOn = $state<string | null>(null);
  /** How long the saved file's copy icon stays after a recording ends. */
  const SAVED_FOR_S = 5 * 60;
  let volume = $state(0.7);
  let gain = $state<string>('auto');
  // crystal correction: measured unless typed in by hand
  let ppm = $state(store.getSettings().crystal_ppm ?? store.getState('ppm.measured', 0));
  let ppmByHand = $state(store.getSettings().crystal_ppm != null);
  let railOpen = $state(store.getState('rail', true));
  let settingsOpen = $state(false);
  // "Near you", and the look round it can start: the stop it is on, while the band and view below are that stop's
  let homeOpen = $state(false);
  let looking = $state.raw<{ at: number; stops: Stop[]; endS: number } | null>(null);
  // dB above the noise floor; 0 means off. Empty channels read 3–10 dB on this dongle.
  const DEFAULT_SQUELCH = 12;
  let squelch = $state(store.getSettings().squelch ?? DEFAULT_SQUELCH);
  // settings.toml does not parse or save: shown with the other problems, and the file is left alone
  let settingsError = $state(store.startupSettings().error);
  let settingsPath = store.startupSettings().path;
  store.onProblem((m) => (settingsError = m));
  // bands that rarely give us anything stay off the rail until someone wants to investigate them
  let showDeadAir = $state(store.getSettings().show_dead_air ?? false);
  // bookmarks keep the two EMS bands apart; the rail and its shortcuts show one entry
  let bookmarkPlan = $derived(oneAirplanes(showDeadAir ? plan : withoutDeadAir(plan)));
  let railPlan = $derived(oneEms(bookmarkPlan));
  // bands the connected antenna can't hear: dimmed, folded at the end of the rail, or hidden (`unheard`)
  let savedAntenna = $state<api.Antenna>(store.getSettings().antenna ?? 'both');
  // demo mode puts everything round a harbour of its own, and hears every band; what is saved is left alone
  let demoPlace = $derived(status?.place?.at ?? null);
  let antenna = $derived<api.Antenna>(demoPlace ? 'both' : savedAntenna);
  let unheard = $state<api.Unheard>(store.getSettings().unheard ?? 'fold');
  const UNHEARD: [api.Unheard, string, string][] = [
    ['fold', 'Fold at the end', 'One closed group at the foot of the band list'],
    ['show', 'Show dimmed', 'Dimmed in their own groups'],
    ['hide', 'Hide', 'Gone from the list; typing a frequency still tunes them'],
  ];
  const homePath = (p: string) => p.replace(/^\/(home|Users)\/[^/]+/, '~');
  function setUnheard(u: api.Unheard) {
    unheard = u;
    store.setSetting('unheard', u === 'fold' ? null : u);
  }
  // the looks to choose from in Settings
  const COLOURS: [Colours, string, string][] = [
    ['auto', 'Computer', 'Same as this computer'],
    ['light', 'Light', 'Always light'],
    ['dark', 'Dark', 'Always dark'],
  ];
  unit.units.now = unit.readUnits(store.getSettings().units);
  function setUnits(u: unit.Units) {
    unit.units.now = u;
    store.setSetting('units', u === unit.DEFAULT_UNITS ? null : u);
  }
  function setColours(c: Colours) {
    colours = c;
    store.setSetting('colours', c === 'auto' ? null : c);
  }
  function setAntenna(a: api.Antenna) {
    savedAntenna = a;
    store.setSetting('antenna', a === 'both' ? null : a);
  }
  function toggleDeadAir() {
    showDeadAir = !showDeadAir;
    store.setSetting('show_dead_air', showDeadAir);
  }
  /** HD Radio program chosen per FM station (by channel Hz); a station without an entry plays analog. */
  let hdPrefs = $state<Record<string, number>>(store.getState('hd', {}));
  /** Last frequency used in each band, so returning to a band picks up where it left off. */
  const lastHz: Record<string, number> = store.getState('lastHz', {});
  function toggleRail() {
    railOpen = !railOpen;
    store.setState('rail', railOpen);
  }
  let full = $state(false);
  let boxW = $state(1000);
  // while the view itself moves, cards jump with it; the slide is only for cards appearing or folding
  let panning = $state(false);
  let panTimer: ReturnType<typeof setTimeout> | undefined;
  let waterfall: Waterfall;
  /** Station data per FM channel, kept after tuning away. */
  let rdsHeard = $state(new Map<number, api.Rds>());
  /** Stations heard per band, across runs, for the band strip; `stations` in the state file. */
  let heard = $state.raw<Record<string, Heard[]>>(store.getState('stations', {}));
  /** Ticks heard before this are from an earlier run, and the station may be gone. */
  const startedAt = Date.now();
  const persist = new Persistence();
  // status arrives every 200 ms, so a 15 s window holds 75 updates
  const UPDATES_PER_WINDOW = 75;
  let showSteady = $state(false);

  let saved = $derived<Saved[]>(allBookmarks(plan));
  // number stations name their frequency from an hour before a start to the end of its on-air window (`numberNames`)
  let numSaved = $state.raw<Saved[]>([]);
  let named = $derived(numSaved.length ? [...namedFrequencies(plan, saved), ...numSaved.filter((n) => !bookmarkNear(saved, n.mhz * 1e6, 1_000))].sort((a, b) => a.mhz - b.mhz) : namedFrequencies(plan, saved));
  let band = $derived(plan.bands.find((b) => b.id === bandId));
  // All of EMS above the waterfall: the engine hops across it now and then, and a line comes back in the status
  let emsLook = $derived(emsRanges(plan, band));
  let emsLookKey = $derived(JSON.stringify(emsLook));
  let emsLines = $state.raw<LookLine[]>([]);
  let emsLineAt = $state<number | null>(null);
  let emsSide = $state<string | null>(null);
  // the trunking side of EMS last used, where "Back to the towers" goes
  let emsTowerSide = $state('ps800');
  $effect(() => {
    if (isEms(band) && band!.mode === 'p25') emsTowerSide = band!.id;
    if (isEms(band)) emsSide = band!.id;
  });
  $effect(() => {
    void emsLookKey;
    api.setBandLook(untrack(() => emsLook));
  });
  let rate = $derived(setup.sample_rate);
  let maxSpan = $derived(rate * 0.8);
  let span = $derived(ve - vs);
  let boxH = $state(0);
  let fit = $derived.by(() => {
    const lanes = band?.id === 'fm' ? FM_LANES : LANES;
    if (!boxH) return { level: 0, lane: lanes[0], spec: SPEC_H };
    const room = boxH - (hasStrip ? BAND_STRIP_H : emsLook ? EMS_STRIP_H : 0) - (hasPlan ? (planOpen ? PLAN_H : PLAN_THIN_H) : 0) - WF_AXIS - WF_MIN;
    const at = lanes.findIndex((h) => room - h >= SPEC_MIN);
    const level = at < 0 ? lanes.length - 1 : at;
    return { level, lane: lanes[level], spec: Math.max(STRIP_SPEC_H, Math.min(SPEC_H, room - lanes[level])) };
  });

  // ── tuning ──────────────────────────────────────────

  let pending = 0;
  function send() {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      api.tune(center, tuned);
    });
  }

  /** Move the dongle only when the view or the tuned frequency leaves the usable capture. */
  function recenter() {
    const half = rate * 0.45;
    // ACARS listens on channels, not on what is in view: stay where the most of them fit while the view allows it
    const fitsAcars = [vs, ve, tuned].every((f) => Math.abs(f - ACARS_CENTRE_HZ) <= half);
    // a control-channel scan owns the dongle until a hand tune (the engine's tuned frequency still matches)
    const scanning = !!p25?.scan && status !== null && Math.abs(status.tuned_hz - tuned) < 1;
    center = repScreen && repCentre !== null ? repCentre : scanning ? status!.center_hz : band?.decoder === 'acars' && fitsAcars ? ACARS_CENTRE_HZ : metersScreen ? METERS_CENTRE_HZ : shipsScreen ? SHIPS_CENTRE_HZ : aprsScreen ? APRS_CENTRE_HZ : captureCenter(center, vs, ve, tuned, half, DC_OFFSET);
    send();
  }

  // the scan hops the dongle across the band: the waterfall follows each hop
  $effect(() => {
    const c = status?.center_hz;
    if (!p25?.scan || c === undefined || Math.abs(c - untrack(() => center)) < 1) return;
    untrack(() => {
      center = c;
      setView(c - span / 2, c + span / 2);
    });
  });

  // the control channel a scan found becomes the tuned frequency, so the band remembers it; the engine keeps the site
  $effect(() => {
    const hz = p25?.control_hz;
    if (hz === null || hz === undefined || p25?.state === 'searching' || airWatching || Math.abs(hz - untrack(() => tuned)) < 5_000) return;
    untrack(() => {
      if (status) center = status.center_hz;
      tuneCentered(hz);
    });
  });

  function setView(nvs: number, nve: number) {
    let s = Math.min(Math.max(nve - nvs, MIN_SPAN), maxSpan);
    const mid = (nvs + nve) / 2;
    nvs = Math.max(0, mid - s / 2); // below the tuner the view goes down to 0 Hz; the engine keeps the capture above it
    // a band the view holds whole stays whole in it: a drag never slides AM radio off its edge
    if (band && s >= (band.high_mhz - band.low_mhz) * 1e6) nvs = Math.min(band.low_mhz * 1e6, Math.max(band.high_mhz * 1e6 - s, nvs));
    vs = nvs;
    ve = nvs + s;
    panning = true;
    clearTimeout(panTimer);
    panTimer = setTimeout(() => (panning = false), 200);
    recenter();
  }

  function tuneTo(hz: number, keepMode = false) {
    stopLook();
    // anything tuning by hand while the planes screen owns the radio means they want the radio
    if (airWatching) rememberView('radio');
    tuned = Math.round(hz);
    if (tuned < vs || tuned > ve) {
      // `span` follows `vs`: read once, or a long jump turns the view backwards
      const s = span;
      vs = tuned - s / 2;
      ve = tuned + s / 2;
    }
    if (!keepMode) {
      const m = modeAt(plan, named, tuned, mode);
      if (m !== mode) {
        mode = m;
        api.setMode(m);
      }
    }
    const b = bandAt(plan, tuned);
    if (b && b.id !== bandId && !(band && tuned / 1e6 >= band.low_mhz && tuned / 1e6 <= band.high_mhz)) {
      bandId = b.id;
      leaveRepeaters();
    }
    if (repScreen) landOnRepeater(tuned);
    recenter();
  }

  /** Tunes and slides the view so the station sits in the middle. */
  function tuneCentered(hz: number) {
    tuneTo(hz);
    slideView(tuned - span / 2, tuned + span / 2);
  }

  const tuneSnapped = (hz: number) => tuneCentered(snapTune(hz, status?.signals ?? [], named, span / boxW, mode, band?.id));

  /** A click on a frequency: tune it and bring it to the middle; a channel on a board shows its whole side. */
  function tuneClick(hz: number) {
    if (!board || !channelOn(board, hz)) return tuneCentered(hz);
    tuneTo(hz);
    const [a, b] = sideView(board, hz);
    slideView(a, b);
  }

  // an eased glide to a new view; dragging or zooming meanwhile stops it
  const SLIDE_MS = 260;
  let slideFrame = 0;
  function slideView(nvs: number, nve: number) {
    cancelAnimationFrame(slideFrame);
    // the Repeaters screen shows its whole capture
    if (repScreen) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setView(nvs, nve);
    const [a, b] = [vs, ve];
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / SLIDE_MS);
      const k = 1 - (1 - t) ** 3;
      setView(a + (nvs - a) * k, b + (nve - b) * k);
      if (t < 1) slideFrame = requestAnimationFrame(frame);
    };
    slideFrame = requestAnimationFrame(frame);
  }

  $effect(() => {
    if (!band || tuned < band.low_mhz * 1e6 || tuned > band.high_mhz * 1e6) return;
    lastHz[band.id] = tuned;
    store.setState('lastHz', lastHz);
  });

  let outside = $derived(!!band && (tuned < band.low_mhz * 1e6 || tuned > band.high_mhz * 1e6));
  // the current band is one the connected antenna can't hear: a hint by the frequency points at Settings
  let antennaNeed = $derived(band ? antennaMissing(band, antenna) : null);

  function pickBand(picked: Band) {
    closeYours();
    enterBand(picked);
  }
  /** Tunes a band where it was last left, whatever screen is open over it. */
  function enterBand(picked: Band) {
    // the one EMS entry goes back to the side of EMS last tuned
    const b = isEms(picked) ? (plan.bands.find((x) => x.id === emsSide) ?? picked) : picked;
    airListen = null;
    if (b.id !== bandId) leaveRepeaters();
    bandId = b.id;
    panelPick = null;
    const s = Math.min(maxSpan, (b.high_mhz - b.low_mhz) * 1e6);
    const entering = boardFor(b.id);
    const start = lastHz[b.id] === undefined && entering?.home ? entering.home : bandEntryHz(b, lastHz);
    let nvs = start - s / 2;
    nvs = Math.max(b.low_mhz * 1e6, Math.min(nvs, b.high_mhz * 1e6 - s));
    if (s >= (b.high_mhz - b.low_mhz) * 1e6) nvs = (b.low_mhz * 1e6 + b.high_mhz * 1e6) / 2 - s / 2;
    vs = nvs;
    ve = nvs + s;
    // a band of channels: just the channels, not the empty air around them
    if (entering) [vs, ve] = sideView(entering, start);
    tuned = Math.round(start);
    mode = modeAt(plan, named, tuned, b.mode);
    api.setMode(mode);
    recenter();
  }

  // ── signals ─────────────────────────────────────────

  // the FCC's stations near the location; with them, memory counts only where it agrees
  let fmNearby = $state.raw<api.FmStation[]>([]);
  $effect(() => {
    const at = placeText;
    api.fmStations(at).then((list) => {
      if (at === placeText) fmNearby = list;
    });
  });
  let fmLocal = $derived(localStations(fmNearby, heard.fm ?? [], rdsHeard));
  // the FCC's AM stations near the location, asked for once the AM band opens
  let amNearby = $state.raw<api.AmStation[]>([]);
  let onAm = $derived(band?.id === 'am');
  $effect(() => {
    const at = placeText;
    if (!onAm && !homeOpen) return;
    api.amStations(at).then((list) => {
      if (at === placeText) amNearby = list;
    });
  });
  const amNameAt = (hz: number) => {
    const s = onAm ? amStationAt(amNearby, hz) : undefined;
    return s ? amName(s) : undefined;
  };
  const stationName = (hz: number) => localName(fmNearby.length > 0, fmLocal, heard.fm ?? [], hz);

  let signals = $derived<(Signal & { steady: boolean })[]>(
    withSondes(
      withAmNames(
        withHeard(
          withRds(
            (status?.signals ?? []).map((d) => label(plan, named, d)),
            rdsHeard,
          ),
          (hz) => stationName(hz),
        ),
        amNameAt,
      ),
      status?.sondes ?? [],
    ).map((s) => ({ ...s, title: dialTitle(s.title, s.hz, ft8Counts), steady: persist.steady(s, Date.now(), UPDATES_PER_WINDOW) })),
  );
  let steadyCount = $derived(signals.filter((s) => s.steady && s.hz >= vs && s.hz <= ve).length);
  let listening = $derived(signals.find((s) => Math.abs(s.hz - tuned) <= Math.max(s.widthHz / 2, 3_000)));
  let listeningMark = $derived(named.find((s) => Math.abs(s.mhz * 1e6 - tuned) < 1_500));

  // placing cards must not depend on laying them out, so a title is measured on a canvas; the ttl style's font
  const titleWidths = new Map<string, number>();
  const TITLE_WIDTHS = 500;
  let titlePen: CanvasRenderingContext2D | null = null;
  function titleWidth(title: string) {
    let w = titleWidths.get(title);
    if (w === undefined) {
      titlePen ??= document.createElement('canvas').getContext('2d')!;
      titlePen.font = `600 12px ${getComputedStyle(document.body).fontFamily}`;
      w = Math.ceil(titlePen.measureText(title).width);
      // RDS and ship or balloon names keep coming for as long as the app runs
      keepNewest(titleWidths, title, w, TITLE_WIDTHS);
    }
    return w;
  }

  // an FM card's second line: what the station says it plays, from memory until RDS comes in
  const stationType = (hz: number) => (mode === 'wfm' ? (rdsHeard.get(fmChannel(hz))?.pty ?? localType(fmNearby.length > 0, fmLocal, heard.fm ?? [], hz) ?? null) : null);

  // last frame's card frequencies, so cards don't follow every wobble of a measured centre
  let anchors: number[] = [];
  let cards = $derived.by(() => {
    const heard = signals.filter((s) => s.hz >= vs && s.hz <= ve && (showSteady || !s.steady));
    const isTuned = (s: Signal) => s === listening || (!!s.quiet && Math.abs(s.hz - tuned) < 1_000);
    // a card means on air, bookmarked or special, in that order; an ordinary channel gets one only once zooming leaves room for all of them
    const cardType = (s: Signal) => (s.quiet && !isTuned(s) ? null : stationType(s.hz));
    const cardW = (s: Signal) => {
      const first = titleWidth(s.title) + CARD_PAD_PX + (s.quiet ? 0 : CARD_BAR_PX) + (bookmarkNear(saved, s.hz, Math.max(s.widthHz / 2, 5_000)) ? CARD_KEPT_PX : 0) + (isTuned(s) && mode === 'wfm' && (hd || status?.hd_sidebands || hdProgram !== null) ? CARD_HD_PX : 0);
      const type = cardType(s);
      return Math.min(CARD_MAX_PX, type ? Math.max(first, titleWidth(type) + CARD_PAD_PX) : first);
    };
    const quietCard = (hz: number, title: string, snrDb: number, isSaved: boolean) => ({ hz, widthHz: 0, snrDb, title, sub: 'Nothing on it now', tag: 'QUIET', saved: isSaved, channelHz: hz, quiet: true, steady: false });
    const yours = notOnAir(saved, vs, ve, heard).map((m) => quietCard(m.mhz * 1e6, m.name, -1, true));
    const special = notOnAir(named, vs, ve, heard)
      .filter((m) => !bookmarkNear(saved, m.mhz * 1e6, 1_000))
      .map((m) => quietCard(m.mhz * 1e6, dialTitle(m.name, m.mhz * 1e6, ft8Counts), -2, false));
    const ordinary = quietChannels(band?.id, vs, ve, heard)
      .filter((c) => !bookmarkNear(named, c.hz, 5_000))
      .map((c) => quietCard(c.hz, c.name, -3, false));
    const roomy = ordinary.reduce((w, c) => w + cardW(c) + 6, 0) <= boxW;
    const inView = [...heard, ...yours, ...special, ...(roomy ? ordinary : [])];
    const pxHz = span / boxW;
    const minSep = (a: Signal, b: Signal) => ((cardW(a) + cardW(b)) / 2 + 6) * pxHz;
    const placed = placeCards<Signal & { steady: boolean }>(inView, minSep, isTuned).map((p) => {
      const at =
        p.item === listening ? tuned : p.item.channelHz !== undefined ? p.item.channelHz : band?.mode === 'wfm' ? fmChannel(p.item.hz) : anchor(p.item.hz, anchors, Math.max(p.item.widthHz / 2, 10 * pxHz));
      const x = ((at - vs) / span) * boxW;
      return {
        ...p,
        at,
        x,
        w: cardW(p.item),
        type: cardType(p.item),
        meter: Math.max(0, Math.min(100, Math.round((p.item.snrDb / 40) * 100))),
        selected: isTuned(p.item),
        mark: bookmarkNear(saved, at, Math.max(p.item.widthHz / 2, 5_000)),
      };
    });
    anchors = placed.map((c) => c.at);
    return onePerFrequency(placed);
  });

  const cardLeft = (x: number, w: number) => Math.min(Math.max(x - w / 2, 6), boxW - w - 6);

  let dots = $derived.by(() => {
    const hidden = cards.flatMap((c) =>
      c.hidden.map((h) => ({ hz: h.hz, x: ((h.hz - vs) / span) * boxW, cls: h.quiet ? 'quiet' : 'hidden', title: `${fmtMHz(h.hz)} ${h.title} — ${h.quiet ? 'quiet' : 'no room for a card'}; click to tune` })),
    );
    const steady = showSteady
      ? []
      : signals
          .filter((s) => s.steady && s.hz >= vs && s.hz <= ve)
          .map((s) => ({ hz: s.hz, x: ((s.hz - vs) / span) * boxW, cls: 'steady', title: `${fmtMHz(s.hz)} — steady carrier, probably interference; click to tune` }));
    return [...hidden, ...steady];
  });

  let hasStrip = $derived(!!band && STRIP_BANDS.includes(band.id));
  // the band plan ruler: on bands lib/bandplan.ts has a plan for; folded or open is remembered
  let hasPlan = $derived(!!band && !!BAND_PLANS[band.id]);
  let planOpen = $state(store.getState('plan.open', true));
  function togglePlan() {
    planOpen = !planOpen;
    store.setState('plan.open', planOpen);
  }
  // below the tuner stations are remembered by channel only; the band's own names and the bookmarks name them
  let stripMarks = $derived(
    !band || !hasStrip
      ? []
      : band.id === 'fm'
        ? stripTicks(heard.fm ?? [], saved.filter((x) => x.band.id === 'fm'), startedAt, band.low_mhz * 1e6, band.high_mhz * 1e6)
        : stripTicks(band.id === 'am' ? amStripStations(amNearby, heard.am ?? []) : (heard[band.id] ?? []), [...(band.names ?? []), ...saved.filter((x) => x.band.id === band!.id), ...(band.id === 'sw' ? numSaved : [])], startedAt, band.low_mhz * 1e6, band.high_mhz * 1e6, AM_SLACK_HZ),
  );

  function step(dir: 1 | -1) {
    const heard = signals.filter((s) => showSteady || !s.steady).map((s) => s.hz);
    const lo = band ? band.low_mhz * 1e6 : -Infinity;
    const hi = band ? band.high_mhz * 1e6 : Infinity;
    const marks = named.map((s) => s.mhz * 1e6).filter((hz) => hz >= lo && hz <= hi);
    const pick = (list: number[]) =>
      dir > 0 ? list.filter((f) => f > tuned + 1_000).sort((a, b) => a - b)[0] : list.filter((f) => f < tuned - 1_000).sort((a, b) => b - a)[0];
    const next = pick(heard) ?? pick(marks);
    if (next !== undefined) tuneTo(snapTune(next, status?.signals ?? [], named, span / boxW, mode, band?.id));
  }

  // ── location ────────────────────────────────────
  // one setting for everything that depends on where you are: station passes, nearby repeaters

  let savedLocation = $state(store.getSettings().location ?? '');
  let location = $derived(demoPlace ?? savedLocation);
  function startDemo() {
    store.pretend();
    whereabouts = null;
    shipAboard = null;
    // each band opens on its own first view, where the demo's data is, not where it was last left
    viewBy = {};
    for (const k in lastHz) delete lastHz[k];
    // the first status may come after the page opened on FM, which has the least to show
    if (openedOnFm && bandId === 'fm') pickBand(plan.bands.find((b) => b.id === DEMO_BAND) ?? plan.bands[0]);
  }
  const DEMO_BAND = 'air';
  let openedOnFm = false;
  $effect(() => {
    if (demoPlace) untrack(loadIss);
  });
  function setLocation(v: string) {
    savedLocation = v.trim();
    store.setSetting('location', savedLocation || null);
    loadIss();
  }

  let repeaters = $state.raw<api.Repeater[]>([]);
  async function loadRepeaters() {
    mapFor = null;
    const at = placeText;
    const list = await api.repeaters(at);
    if (at !== placeText) return;
    repeaters = list;
    setRepeaters(repeaters, plan.bands);
    // channel lookups aren't reactive; a new plan object recomputes everything that uses them
    plan = { ...plan };
  }

  // ── space station ───────────────────────────────

  // at the saved location
  let home = $state.raw<Iss | null>(null);
  let nowS = $state(Date.now() / 1000);
  // where the radio really is, by your ship or the planes heard, while the saved location is far off; it outlives a
  // restart, else a booked pass would move back to the saved location's times
  let whereabouts = $state.raw<Whereabouts | null>(store.getState<Whereabouts | null>('heardPlace', null));
  function setHeard(h: Whereabouts | null) {
    if (h === whereabouts) return;
    const key = (x: Whereabouts | null) => JSON.stringify([x?.from, heardPlace(x, x?.saved ?? '', x?.ms ?? 0)]);
    // saved when the place moves, or each `HEARD_SAVE_MS` so its age is right; the simulator's ship is nowhere
    if (!status?.simulated && (key(h) !== key(heardSaved) || (h?.ms ?? 0) - (heardSaved?.ms ?? 0) > HEARD_SAVE_MS)) store.setState('heardPlace', (heardSaved = h));
    whereabouts = h;
  }
  const HEARD_SAVE_MS = 10 * 60_000;
  let heardSaved = untrack(() => whereabouts);
  let skyAt = $derived(heardPlace(whereabouts, location, Math.floor(nowS / 60) * 60_000));
  let skyKey = $derived(skyAt ? `${skyAt.lat}, ${skyAt.lon}` : null);
  // the space station from that place; null while the saved location stands
  let sky = $state.raw<Iss | null>(null);
  $effect(() => {
    void home;
    const key = skyKey;
    if (!key) {
      sky = null;
      return;
    }
    let stale = false;
    api.iss(key).then((s) => { if (!stale) sky = s; }, () => {});
    return () => (stale = true);
  });
  let passes = $derived((skyKey ? sky?.passes : home?.passes) ?? []);
  // where you are for everything else: that place once it is near enough to tell which stations are near, else the saved one
  let exact = $derived(skyKey !== null && sky !== null && (whereabouts?.reachKm ?? Infinity) <= EXACT_KM);
  let iss = $derived(exact ? sky : home);
  let placeText = $derived(exact ? skyKey! : location);
  let repeatersFor = untrack(() => placeText);
  $effect(() => {
    if (placeText === repeatersFor) return;
    repeatersFor = placeText;
    untrack(loadRepeaters);
  });
  // the record button blinks once a second while recording: a steady style per tick, not an animation
  let recLit = $derived(!!rec?.recording && Math.floor(nowS) % 2 === 0);
  let issAge = $derived(ageDays(iss?.tle_epoch ?? null, nowS));
  let issUp = $derived(overhead(passes, nowS, issAge));
  let issNext = $derived(upcoming(passes, nowS).slice(0, 8));
  let issNote = $derived(freshnessNote(issAge));
  let railMarks = $derived<Record<string, { live: boolean; title: string; line?: string }>>(
    passes.length ? { iss: { live: issUp !== null, title: issTitle(passes, nowS, issAge), line: issRailLine(passes, nowS, issAge) } } : {},
  );

  // Ground track for the map; it covers 100 min ahead, so it is reloaded well before it runs out.
  let issTrack = $state.raw<GroundPoint[]>([]);
  // The pass under the pointer (or focused): the map draws it instead of the live position.
  let issHover = $state.raw<IssPass | null>(null);
  // a booked pass recording follows its pass: fresh orbit data moves the slot, old data widens it
  $effect(() => {
    if (!passes.length) return;
    const next = followPasses(slots, passes, issAge, nowS);
    if (next) setSlots(next);
  });
  let anyBooked = $derived(passes.some((p) => bookingOf(slots, p)));
  let issHere = $derived(groundAt(issTrack, nowS));
  // Zoom the map to the listener only while a pass is under way and its channel has signal.
  let issLocal = $derived(issUp !== null && (status?.channel_snr_db ?? 0) >= RECEPTION_DB);
  let issMapSummary = $derived(
    !issHere
      ? 'No orbit data yet'
      : `Over ${Math.abs(issHere.lat).toFixed(0)}° ${issHere.lat >= 0 ? 'N' : 'S'}, ${Math.abs(issHere.lon).toFixed(0)}° ${issHere.lon >= 0 ? 'E' : 'W'}` +
          (issLocal ? ' · zoomed to you while it is heard' : issUp ? ' · overhead, nothing heard yet' : ''),
  );

  // ── number stations (Shortwave) ─────────────────
  // Priyom's calendar, asked for once Shortwave opens and every NUM_RELOAD_MS while it stays open; the shell answers
  // with what is saved, fetches stale days behind it (`numbers.rs`) and says when they land.
  const NUM_RELOAD_MS = 30 * 60_000;
  let numEvents = $state.raw<api.NumberEvent[]>([]);
  let numLoaded = $state(false);
  let numFetchedAt = $state<number | null>(null);
  async function loadNumbers() {
    try {
      numEvents = await api.numberStations();
      // a radio of an older version does not say
      numFetchedAt = await api.numbersFetched().catch(() => null);
    } finally {
      numLoaded = true;
    }
  }
  let onSw = $derived(band?.id === 'sw');
  $effect(() => {
    if (!onSw && !homeOpen) return;
    loadNumbers();
    const t = setInterval(loadNumbers, NUM_RELOAD_MS);
    const landed = api.onNumbers(loadNumbers);
    return () => {
      clearInterval(t);
      landed.then((stop) => stop());
    };
  });
  let numMinute = $derived(Math.floor(nowS / 60));
  $effect(() => {
    const sw = plan.bands.find((b) => b.id === 'sw');
    numSaved = sw ? numberNames(numEvents, numMinute * 60).map((n) => ({ ...n, band: sw })) : [];
  });
  let numRows = $derived(numberRows(numEvents, nowS));

  async function loadIss() {
    issTrack = await api.issTrack();
    home = await api.iss(location);
  }
  // the repeater panel: only on bands with a reach estimate, centred on the location
  let repReachKm = $derived(band ? REACH_KM[band.id] : undefined);
  // the map's list: fetched the first time a band with a map opens, kept until the location or the file changes
  let mapRepeaters = $state.raw<api.Repeater[]>([]);
  let mapFor = $state<string | null>(null);
  let mapLoaded = $state(false);
  $effect(() => {
    if (repReachKm === undefined || mapFor === placeText) return;
    const at = placeText;
    mapFor = at;
    mapLoaded = false;
    api.repeatersMap(at).then((list) => {
      if (at !== mapFor) return;
      mapRepeaters = list;
      mapLoaded = true;
    });
  });
  let repInBand = $derived(band && repReachKm !== undefined ? mapRepeaters.filter((r) => r.mhz >= band.low_mhz && r.mhz <= band.high_mhz) : []);
  let repPoints = $derived(band && iss?.site ? repeaterPoints(repInBand, band, iss.site) : []);
  /** the repeater pointed at, on the map or in the list: both light it */
  let repHover = $state<string | null>(null);
  let repTuned = $derived(repPoints.find((p) => Math.abs(p.hz - tuned) < 2_500) ?? null);
  let repHeard = new Map<number, HeardOutput>();
  // replaced only when a level changes, so the map does not regroup and relabel on every status
  let repLive = $state.raw(new Map<number, number>());
  $effect(() => {
    const live = liveOutputs(repPoints, status?.signals ?? [], squelch);
    repHeard = heldOutputs(repHeard, live, Date.now());
    const levels = new Map([...repHeard].map(([hz, h]) => [hz, h.snr]));
    if (!sameLevels(untrack(() => repLive), levels)) repLive = levels;
  });
  // where the map looks: every run opens fully zoomed out
  let repView = $state<MapView>(DEFAULT_VIEW);
  const setRepView = (v: MapView) => (repView = v);
  let repSummary = $derived.by(() => {
    if (!iss?.site) return 'Set your location to see which are near';
    if (!repInBand.length) return 'None near your location';
    const shown = repPoints.filter((p) => p.km <= WIDEST_KM);
    const hear = shown.filter((p) => p.reach && !p.digital).length;
    const dmr = shown.filter((p) => p.digital === 'DMR').length;
    return `${shown.length} within ${unit.far(WIDEST_KM)} · green: ${hear} FM you should hear · ${repLive.size} on air` + (dmr ? ` · blue: ${dmr} DMR, click to listen` : '');
  });
  let locationInput = $state<HTMLInputElement | undefined>();
  /** The map title's pin: Settings, with the location ready to type over. */
  async function changeLocation() {
    openSettings('location');
    await tick();
    locationInput?.focus({ preventScroll: true });
    locationInput?.select();
  }

  // ── weather balloons ────────────────────────────

  let decoding = $derived(band?.decoder === 'radiosonde');
  let sondes = $derived(status?.sondes ?? []);
  let sondeLatest = $derived(sondes.reduce<(typeof sondes)[number] | null>((a, o) => (a && a.age_s <= o.age_s ? a : o), null));
  let sondeLine = $derived(sondeLatest ? `${sondes.length} heard · latest ${sondeName(sondeLatest)}, ${sondeSummary(sondeLatest)}` : 'None decoded yet');
  $effect(() => {
    api.setSondes(decoding);
  });

  // ── aircraft messages ───────────────────────────

  // The Airplanes screen, on the voice band's entry. Watching, the dongle takes turns between planes and messages;
  // listening, it sits on one channel and the screen says the map is paused; the Radio view is the ordinary voice band.
  let airListen = $state<Talk | null>(null);
  /** What the channel has given since Listen: the squelch opening is a call. The screen's strip and the sub-line say it. */
  let airHearing = $state<Hearing>({ talking: false, calls: 0, lastAt: null });
  $effect(() => {
    const open = !!airListen && playing && status?.squelch_open === true;
    const h = untrack(() => airHearing);
    if (open && !h.talking) airHearing = { talking: true, calls: h.calls + 1, lastAt: Date.now() };
    else if (!open && h.talking) airHearing = { ...h, talking: false };
  });
  // ── views ───────────────────────────────────────
  // Every band has the same views under its name in the top bar: its own screen when it has one (Map, Towers, Repeaters,
  // FT8 map), Radio (the waterfall and its panel) and About (the guide). The view is the user's: it is remembered per
  // band and nothing switches it by itself. Esc goes from Radio back to the band's own screen.
  type BandView = 'air' | 'ems' | 'rep' | 'fm' | 'am' | 'meters' | 'ships' | 'aprs' | 'ft8' | 'radio';
  const VIEW_TAB: Record<BandView, { name: string; icon: string; tip: string }> = {
    air: { name: 'Map', icon: 'map', tip: 'Planes overhead on a map, their messages, and the channels pilots talk on' },
    ems: { name: 'Towers', icon: 'tower', tip: 'The receiver finds the trunked system, reads it and follows calls' },
    rep: { name: 'Repeaters', icon: 'tower', tip: 'Every repeater near you, nearest first; whoever talks plays' },
    fm: { name: 'Map', icon: 'map', tip: 'Every FM station near you on a map: green should reach you' },
    am: { name: 'Map', icon: 'map', tip: 'Every AM station near you on a map, and the far ones that come in after dark' },
    meters: { name: 'Meters', icon: 'gauge', tip: 'Gas, water and power meters near you: their numbers and readings' },
    ships: { name: 'Ships', icon: 'ship', tip: 'Ships around you on a map, from what they send about themselves (AIS)' },
    aprs: { name: 'APRS map', icon: 'pin', tip: 'Hams near you who send where they are (APRS): cars, walkers, balloons and weather stations' },
    ft8: { name: 'FT8 map', icon: 'map', tip: 'Hams around the world sending FT8, on a globe; tunes the FT8 frequency' },
    radio: { name: 'Radio', icon: 'waterfall', tip: 'The waterfall: every signal in the band, click one to listen' },
  };
  let viewBy = $state<Record<string, BandView>>(store.getState('view', {}));
  let viewKey = $derived(railId(railPlan, bandId) ?? '');
  /** The band as the band list shows it: one Airplanes, one EMS. */
  let railBand = $derived(railPlan.bands.find((b) => b.id === viewKey) ?? band ?? null);
  let bandViews = $derived.by<BandView[]>(() => {
    const out: BandView[] = [];
    if (band?.id === 'air') out.push('air');
    if (isEms(band)) out.push('ems');
    if (repReachKm !== undefined) out.push('rep');
    if (band?.mode === 'wfm') out.push('fm');
    if (band?.id === 'am') out.push('am');
    if (band?.id === 'ism915') out.push('meters');
    if (band?.id === 'marine') out.push('ships');
    if (band?.id === '2m') out.push('aprs');
    if (ft8DialList.length) out.push('ft8');
    out.push('radio');
    return out;
  });
  /** What a view needs before it can show: a location for the maps, the FT8 dial tuned for FT8. */
  function viewReady(v: BandView): boolean {
    if ((v === 'rep' || v === 'fm' || v === 'am' || v === 'ft8') && !iss?.site) return false;
    if (v === 'ft8' && !ft8On) return false;
    return bandViews.includes(v);
  }
  // a band opens on its own screen, except FT8, which needs a tune first
  let wantView = $derived<BandView>(looking?.stops[looking.at].view ?? viewBy[viewKey] ?? (bandViews[0] === 'ft8' ? 'radio' : bandViews[0]));
  let view = $derived<BandView>(viewReady(wantView) ? wantView : 'radio');
  let seeRadio = $derived(view === 'radio');
  /** The band's own screen, where Esc goes back to from Radio. */
  let homeView = $derived<BandView>(bandViews.find((v) => v !== 'radio' && v !== 'ft8' && v !== 'aprs' && viewReady(v)) ?? 'radio');
  function rememberView(v: BandView) {
    viewBy = { ...viewBy, [viewKey]: v };
    store.setState('view', viewBy);
  }
  // ── a radio on another computer ─────────────────
  // Every page on it hears the same thing: what one tunes, the others take up. Their views are their own, except the
  // two that steer the dongle themselves (planes by turns, repeaters by scan).
  let link = $state.raw<Link | null>(null);
  const steers = (v: string | null | undefined) => (v === 'air' || v === 'rep' ? v : null);
  function follow(s: Shared) {
    if (s.mode && s.mode !== 'none') mode = s.mode;
    if (s.squelch !== undefined) squelch = s.squelch ?? 0;
    if (s.gain !== undefined) gain = s.gain === null ? 'auto' : String(s.gain);
    if (s.ppm !== undefined) ppm = s.ppm;
    if (s.hd) {
      const next = { ...hdPrefs };
      if (s.hd.program === null) delete next[s.hd.ch];
      else next[s.hd.ch] = s.hd.program;
      hdPrefs = next;
    }
    const key = systemKey(p25);
    if (s.picks && key !== null) p25Picks = { ...p25Picks, [key]: s.picks };
    if (s.tune || s.band !== undefined) {
      cancelAnimationFrame(slideFrame);
      const was = bandId;
      if (s.tune) ({ center, tuned } = s.tune);
      const inBand = !!band && tuned >= band.low_mhz * 1e6 && tuned <= band.high_mhz * 1e6;
      bandId = s.band ?? (inBand ? bandId : (bandAt(plan, tuned)?.id ?? bandId));
      const b = plan.bands.find((x) => x.id === bandId);
      if (isEms(b)) emsSide = b!.id;
      const s0 = was === bandId || !b ? span : Math.min(maxSpan, (b.high_mhz - b.low_mhz) * 1e6);
      // the view moves only when it would lose the tuned frequency or look outside the capture
      if (was !== bandId || tuned < vs || tuned > ve || vs < center - rate / 2 || ve > center + rate / 2) {
        const mid = Math.max(center - rate / 2 + s0 / 2, Math.min(tuned, center + rate / 2 - s0 / 2));
        [vs, ve] = [mid - s0 / 2, mid + s0 / 2];
      }
      if (repScreen && repCentre !== null) repCentre = center;
    }
    if (s.airListen !== undefined) airListen = s.airListen as Talk | null;
    if (s.repHold !== undefined) repHold = s.repHold;
    if (s.view !== undefined && steers(view) !== s.view) {
      const v = (s.view ?? 'radio') as BandView;
      if (s.view === null || bandViews.includes(v)) viewBy = { ...viewBy, [viewKey]: v };
    }
  }
  /** The radio on the other computer started afresh: it gets this page's state. */
  function tellAll() {
    api.share('band', bandId);
    api.share('view', steers(view));
    api.setMode(airWatching ? 'none' : mode);
    api.setSquelch(squelch > 0 ? squelch : null);
    api.setGain(gain === 'auto' ? null : +gain);
    api.setPpm(ppm);
    api.setSite(iss?.site?.lat ?? null, iss?.site?.lon ?? null);
    api.tune(center, tuned);
  }
  let joined = false;
  if (served) {
    watchLink((l) => (link = l));
    watchShared((s, whole) => {
      if (!whole || s.tune) follow(s);
      else if (joined) tellAll();
      if (s.tune) joined = true;
    });
    $effect(() => api.share('band', bandId));
    $effect(() => api.share('view', steers(view)));
    $effect(() => api.share('airListen', airListen));
    $effect(() => api.share('repHold', repHold));
    $effect(() => {
      const on = link?.radio?.recording;
      if (on !== undefined) untrack(readRecording);
    });
    $effect(() => {
      wakeError = link?.radio?.wake_error ?? null;
    });
  }
  let lost = $derived(link?.lostAt ?? null);
  let radiosEl = $state<HTMLElement>();
  /** Settings, at the list of radios. */
  async function showRadios() {
    openSettings('radio');
    await tick();
    radiosEl?.scrollIntoView({ block: 'center' });
  }
  // No dongle here: the list of radios in place of an empty waterfall. A dongle that drops off USB for a moment is not that.
  const NO_DONGLE_MS = 3000;
  let noDongle = $state(false);
  let unplugged = $derived(inApp && !served && status?.device === 'No dongle');
  $effect(() => {
    if (!unplugged) {
      noDongle = false;
      return;
    }
    const t = setTimeout(() => (noDongle = true), NO_DONGLE_MS);
    return () => clearTimeout(t);
  });
  /** "Safari on Mac tuned here 4 s ago": only while it is news, and only when it was somebody else. */
  const TUNED_NEWS_S = 60;
  let tunedSay = $derived.by(() => {
    const t = link?.radio?.tuned;
    const ago = t ? Math.max(0, Math.round(nowS - t.at_ms / 1000)) : 0;
    return t && t.viewer !== link?.viewer && ago < TUNED_NEWS_S ? `${t.by} tuned here ${ago} s ago` : null;
  });

  /** A click on a view's tab: closes your own screens, and does what the view needs first. */
  function showView(v: BandView) {
    closeYours();
    if ((v === 'rep' || v === 'fm' || v === 'am' || v === 'ft8') && !iss?.site) {
      changeLocation();
      return;
    }
    if (v === 'ft8' && !ft8On) {
      const dial = ft8DialList.find((d) => d.mode === 'ft8') ?? ft8DialList[0];
      if (dial) tuneSaved(dial.hz, 'usb');
    }
    if (v === 'air') airListen = null;
    rememberView(v);
  }
  let planesScreen = $derived(view === 'air');
  // The EMS screen: the receiver's steps, a verdict, the tower's channels and the talkgroups.
  let emsScreen = $derived(view === 'ems');
  // The Repeaters screen: every repeater in reach as a row, every one in the capture heard at once, the held one or
  // whoever talks first plays. Issue #34, mockup https://claude.ai/artifact/P4XjQ1zc3Bg5BS71oJxeFM
  let repScreen = $derived(view === 'rep');
  // The FM station map: the FCC's stations around you beside the Stations list. Mockup https://claude.ai/artifact/H8b3ji9Pv6irgjbkKoJsnH
  let stScreen = $derived(view === 'fm');
  let stPoints = $derived(stScreen && iss?.site ? stationPoints(fmNearby, fmLocal, iss.site) : []);
  let stReach = $derived(new Map(fmNearby.map((s) => [`${s.call}@${s.hz}`, s.reach_km])));
  let stTuned = $derived.by(() => {
    const s = fmLocal.get(fmChannel(tuned));
    return s && Math.abs(fmChannel(tuned) - tuned) < 50_000 ? `${s.call}@${s.hz}` : null;
  });
  // The AM map: the stations whose daytime ground wave reaches you, the far clear channels as arrows on its edge, lit
  // after local sunset. Issue "AM radio: a Map view, with the far stations heard at night" (#69), mockup https://claude.ai/artifact/NTErgW2ytNCmPepL1WJzxo, option 1.
  let amScreen = $derived(view === 'am');
  let amPts = $derived(amScreen && iss?.site ? amPoints(amNearby, iss.site) : []);
  let amFarPts = $derived(amScreen && iss?.site ? amRim(amNearby, iss.site) : []);
  let amReach = $derived(new Map(amNearby.map((s) => [amId(s), s.reach_km])));
  let amTuned = $derived.by(() => {
    const s = onAm ? amStationAt(amNearby, tuned) : undefined;
    return s ? amId(s) : null;
  });
  /** After sunset where you are: asked once a minute while the AM map shows. */
  let amDark = $state(false);
  $effect(() => {
    const site = iss?.site;
    if (!amScreen || !site) return;
    const check = () => (amDark = isDark(site.lat, site.lon, Date.now()));
    check();
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  });
  let amView = $state<MapView>(viewOf(AM_WIDEST_KM));
  let amHover = $state<string | null>(null);
  // nothing on the FM map pulses: a station is always on air
  const NO_LIVE = new Map<number, number>();
  // every run opens fully zoomed out
  let stView = $state<MapView>(viewOf(STATION_WIDEST_KM));
  let repShown = $derived(repPoints.filter((p) => p.km <= WIDEST_KM));
  /** Where the capture sits while the screen is open: over the most repeaters, or over a clicked row. */
  let repCentre = $state<number | null>(null);
  let repHold = $state<number | null>(null);
  /** Per output frequency, when it last carried something; kept across runs. */
  let repMemory = $state.raw<Record<string, number>>(store.getState('repeaters.heard', {}));
  /** Every detected carrier on a repeater's output, no squelch: the rows show a carrier under the mark too. */
  let repLevels = $derived(liveOutputs(repShown, status?.signals ?? []));
  let repRowsWas: RepRow[] = [];
  let repRowList = $derived((repRowsWas = keepRows(repRowsWas, repRows(repShown, status?.repeaters ?? null, repMemory, nowS * 1000, repLevels))));
  // the map's arc to the tuned repeater is solid while someone talks on it, dashed while it is quiet
  let repTunedTalking = $derived.by(() => {
    const r = repTuned ? repRowList.find((x) => x.p.id === repTuned!.id) : undefined;
    return r?.state === 'playing' || r?.state === 'talking';
  });
  let repPlayingRow = $derived(repRowList.find((r) => r.state === 'playing') ?? null);
  let repScanOn = false;
  $effect(() => {
    if (repScreen) {
      repScanOn = true;
      api.setRepeaterScan(scanChannels(repShown), repHold);
    } else if (repScanOn) {
      repScanOn = false;
      api.setRepeaterScan([], null);
      // the engine ignored any tune sent while a repeater played
      if (!api.following()) untrack(() => api.tune(center, tuned));
    }
  });
  // entering: the capture goes where it hears the most, as plain FM; leaving: the playing repeater's own mode
  $effect(() => {
    const on = repScreen;
    const pts = repShown;
    const loaded = mapLoaded;
    untrack(() => {
      if (on && repCentre === null && repHold !== null && !api.following() && (pts.length || loaded)) {
        // a frequency was asked for before the list was here
        landOnRepeater(repHold);
        recenter();
      } else if (on && repCentre === null && pts.length) {
        // taken there by another page: it chose the place
        const led = api.following();
        repCentre = led ? center : bestCentre(pts, rate);
        if (repCentre !== null) {
          vs = repCentre - maxSpan / 2;
          ve = repCentre + maxSpan / 2;
        }
        if (mode !== 'nfm') {
          mode = 'nfm';
          api.setMode(mode);
        }
        // the digits show the nearest repeater in the capture until something plays
        const c = repCentre;
        const first = c === null ? undefined : pts.find((p) => Math.abs(p.hz - c) < rate * 0.45);
        if (first && !led) tuned = first.hz;
        recenter();
      } else if (!on && repCentre !== null) {
        repCentre = null;
        repHold = null;
        const m = modeAt(plan, named, tuned, 'nfm');
        if (m !== mode) {
          mode = m;
          api.setMode(m);
        }
      }
    });
  });
  // the scan moves the tuned frequency to what plays: the page follows
  $effect(() => {
    const playing = status?.repeaters?.playing ?? null;
    if (!repScreen) return;
    untrack(() => {
      const t = scanTuned(playing, repHold, repShown);
      if (t !== null && Math.abs(t - tuned) > 1) tuned = Math.round(t);
    });
  });
  $effect(() => {
    const next = rememberHeard(untrack(() => repMemory), status?.repeaters ?? null, Date.now());
    if (next) {
      repMemory = next;
      store.setState('repeaters.heard', next);
    }
  });
  /** Another band: its Repeaters screen finds its own place and holds nothing yet. */
  function leaveRepeaters() {
    repCentre = null;
    repHold = null;
  }
  /** Holds the repeater on `hz`, moving the capture only when it is outside. */
  function holdRepeater(hz: number) {
    if (repCentre === null || Math.abs(repCentre - hz) >= rate * 0.45) {
      repCentre = bestCentre(repShown, rate, hz);
      if (repCentre !== null) {
        vs = repCentre - maxSpan / 2;
        ve = repCentre + maxSpan / 2;
      }
    }
    repHold = hz;
  }
  /** Something asked for this very frequency while the Repeaters screen is up: its repeater is held, or the waterfall shows when none is there. */
  function landOnRepeater(hz: number) {
    const out = outputAt(repShown, hz);
    if (out !== null) {
      holdRepeater(out);
      tuned = out;
      if (mode !== 'nfm') {
        mode = 'nfm';
        api.setMode(mode);
      }
    } else if (!repShown.length && !mapLoaded) {
      repHold = hz; // the list is on its way: the entering effect lands on it
    } else {
      leaveRepeaters();
      rememberView('radio');
      const m = modeAt(plan, named, hz, 'nfm');
      if (m !== mode) {
        mode = m;
        api.setMode(m);
      }
    }
  }
  /** A row or its mark clicked: hold it, let it go, or move the capture onto it. */
  function repRowClick(hz: number) {
    const st = status?.repeaters?.channels.find((c) => Math.abs(c.hz - hz) < 1);
    if (!st?.heard) {
      holdRepeater(hz);
      recenter();
      return;
    }
    repHold = repHold !== null && Math.abs(repHold - hz) < 1 ? null : hz;
  }
  /** Arrow keys on the screen: hold the next or previous repeater that can be heard. */
  function repStepHold(dir: 1 | -1) {
    const heard = repRowList.filter((r) => r.heard);
    if (!heard.length) return;
    const i = heard.findIndex((r) => r.held);
    repHold = heard[(i + dir + heard.length) % heard.length].p.hz;
  }
  let repSub = $derived(
    repPlayingRow ? `${repPlayingRow.p.city} · ${unit.far(repPlayingRow.p.km)} · ${repPlayingRow.detail}` : `Hearing ${repRowList.filter((r) => r.heard).length} repeaters at once · ${repHold !== null ? 'holding one' : 'whoever talks first plays'}`,
  );
  let airWatching = $derived(planesScreen && !airListen);
  // while watching, the waterfall shows the whole capture wherever the turns have put the dongle
  let airCentre = $derived(status?.center_hz ?? ACARS_CENTRE_HZ);
  let airVs = $derived(airCentre - rate * 0.4);
  let airVe = $derived(airCentre + rate * 0.4);
  // the big digits say where the radio is, which while watching is wherever the turn has put it
  let shownHz = $derived(airWatching ? airCentre : tuned);
  let onPlanesTurn = $derived(Math.abs(airCentre - ADSB_CENTRE_HZ) < rate / 2);
  $effect(() => {
    api.setAirTurns(airWatching ? AIR_TURNS : null);
  });
  let airWasWatching = false;
  $effect(() => {
    const on = airWatching;
    if (band?.id === 'air') api.setMode(on ? 'none' : untrack(() => mode));
    // no sound comes while the radio takes turns: a file left open would only count
    if (on && untrack(() => rec?.recording)) setRecording(false);
    // the turns held the dongle: put it back where the page thinks it is
    if (airWasWatching && !on) untrack(recenter);
    airWasWatching = on;
  });
  function listenTo(t: Talk) {
    airListen = t;
    airHearing = { talking: false, calls: 0, lastAt: null };
    tuned = Math.round(t.channel.mhz * 1e6);
    mode = 'am';
    // a view wider than the capture would win over the channel, and nothing would be heard
    const wide = Math.min(span, rate * 0.9);
    if (t.follow) {
      // the view covers every channel the capture holds, so the radio can move between them without retuning the dongle
      const w = airportWindow(t.airport, rate * 0.45).map((c) => c.mhz * 1e6);
      const pad = Math.max(50_000, (wide - (Math.max(...w) - Math.min(...w))) / 2);
      vs = Math.min(...w) - pad;
      ve = Math.max(...w) + pad;
    } else {
      vs = tuned - wide / 2;
      ve = tuned + wide / 2;
    }
    if (!playing) togglePlay();
  }
  /** Hearing the airport: whichever of its channels in the capture is busy. */
  function listenAirport(a: Airport) {
    const t = airportTalk(a, rate * 0.45);
    if (t) listenTo(t);
  }
  // the radio moves to a busy channel once the tuned one has been quiet a moment, never mid-call
  const FOLLOW_HOLD_MS = 1500;
  let followedAt = 0;
  $effect(() => {
    const t = airListen;
    const s = status;
    if (!t?.follow || !s || !playing) return;
    if (Date.now() - followedAt < FOLLOW_HOLD_MS) return;
    const next = followChannel(t.channel, airportWindow(t.airport, rate * 0.45), s.signals, s.squelch_open === true);
    if (!next) return;
    followedAt = Date.now();
    untrack(() => {
      airListen = { ...t, channel: next };
      tuned = Math.round(next.mhz * 1e6);
    });
  });

  let acarsOn = $derived(band?.decoder === 'acars' || airWatching);
  // the engine sends only the last few seconds; the list is kept here
  let acarsList = $state.raw<api.AcarsMessage[]>([]);
  let acarsQuery = $state('');
  let acarsShown = $derived(filterMessages(joinBlocks(acarsList), acarsQuery));
  $effect(() => {
    const incoming = status?.acars?.messages;
    if (incoming?.length) acarsList = mergeMessages(untrack(() => acarsList), incoming);
  });
  // what earlier runs heard, once, the first time an aircraft band opens
  let airLogLoaded = false;
  $effect(() => {
    if (!(acarsOn || adsbOn) || airLogLoaded) return;
    airLogLoaded = true;
    api.airMessages(LOG_DAYS, MAX_MESSAGES).then((old) => (acarsList = mergeMessages(untrack(() => acarsList), old)));
    api.airTracks(Date.now() - TRAIL_KEEP_MS).then((t) => (trails = { ...t, ...untrack(() => trails) }));
  });
  $effect(() => {
    api.setAcars(acarsOn);
  });
  // Meters are read anywhere in the capture while 915 MHz is open. The Meters screen parks the capture where the most are
  // heard; the Radio view leaves it there until the user drags.
  let metersOn = $derived(band?.id === 'ism915');
  let metersScreen = $derived(view === 'meters');
  let metersNamed = $state.raw<Named>(store.getState('meters.named', {}));
  let metersHidden = $state.raw<Hidden>(store.getState('meters.hidden', {}));
  let meters = $state.raw<MeterMap>(startMeters(untrack(() => metersNamed)));
  $effect(() => {
    api.setMeters(metersOn);
  });
  // Ships are decoded while the Marine band is open and both AIS channels are in the capture; the Ships screen parks the
  // capture on them. Which ship you are on is a guess; "My ship" settles it, "Not my ship" moves it on and "I'm on
  // land" stops it. All are in memory only and run out by themselves, so a click on the pier cannot spoil the cruise.
  let shipsScreen = $derived(view === 'ships');
  let shipsOn = $derived(band?.id === 'marine');
  let shipsHeard = $derived(status?.ships?.ships ?? NO_SHIPS);
  // your ship as last heard with a position: it stays on the map after the engine has dropped it
  let mineLast = $state.raw<api.Ship | null>(null);
  let mineShown = $derived(mineKept(mineLast, nowS * 1000));
  let shipList = $derived(status?.ships ? withMine(shipsHeard, mineShown ? mineLast : null) : NO_SHIPS);
  let shipsTape = $derived(status?.ships?.tape ?? null);
  let shipsLastTape = $derived(status?.ships?.last_tape ?? null);
  let shipsNotMine = $state.raw<Refused[]>([]);
  function setNotMine(mmsi: number, on: boolean) {
    const rest = shipsNotMine.filter((r) => r.mmsi !== mmsi);
    shipsNotMine = on ? [...rest, { mmsi, ms: Date.now() }] : rest;
    if (on && shipsMine === mmsi) shipsMine = null;
  }
  let shipsMine = $state<number | null>(null);
  // when that ship was last in the list; 0 while no list is kept, so leaving Marine does not forget it
  let mineSeenMs = 0;
  function setMine(mmsi: number) {
    mineSeenMs = Date.now();
    landUntilS = 0;
    shipsMine = mmsi;
  }
  $effect(() => {
    if (shipsMine === null) {
      mineLast = null;
      return;
    }
    const nowMs = Date.now();
    const heard = shipsHeard.find((s) => s.mmsi === shipsMine);
    if (heard?.lat != null) mineLast = heard;
    else if (untrack(() => mineLast)?.mmsi !== shipsMine) mineLast = null;
    if (!status?.ships) mineSeenMs = 0;
    else if (!mineSeenMs || heard || untrack(() => mineShown)) mineSeenMs = nowMs;
    else if (!mineStands(mineSeenMs, nowMs)) shipsMine = null;
  });
  let landUntilS = $state(0);
  let onLand = $derived(nowS < landUntilS);
  function setOnLand(on: boolean) {
    landUntilS = on ? Date.now() / 1000 + ANSWER_MS / 1000 : 0;
    if (on) shipsMine = null;
  }
  // your ship as last heard: the status has no ships while another band is open. It outlives a restart
  let shipAboard = $state.raw<api.Ship | null>(store.getState<api.Ship | null>('shipAboard', null));
  const ABOARD_SAVE_MS = 60_000;
  let aboardSaved = untrack(() => shipAboard);
  $effect(() => {
    const [now, was] = [shipAboard, aboardSaved];
    // the simulator's ship is nowhere
    if (now === was || !status || status.simulated) return;
    const isSame = now && was && now.mmsi === was.mmsi && now.name === was.name && now.length_m === was.length_m;
    if (!isSame || now.pos_ms - was.pos_ms > ABOARD_SAVE_MS) store.setState('shipAboard', (aboardSaved = now));
  });
  $effect(() => {
    if (!status?.ships) return;
    const nowMs = Date.now();
    const refused = refusedNow(shipsNotMine, nowMs);
    const own = onLand ? null : ownShip(shipList.filter((s) => !isStation(s.mmsi)), shipsMine, refused, nowMs);
    const was = untrack(() => shipAboard);
    if (own?.lat != null) {
      shipAboard = own;
      // one kept from before must not replace a place heard since
      if (home && shipsHeard.some((s) => s.mmsi === own.mmsi && s.lat !== null)) setHeardLater(shipHeard(own, home.site, location));
    } else if (was && (onLand || refused.has(was.mmsi))) shipAboard = null; // still close by, so `whereabouts` stays
  });
  // A ship that will pass close to "My ship", told in the notices while the Ships screen is not in sight. Ships are heard
  // on Marine only: on another band the passes worked out last count down, and none are added.
  const COMING_STEP_S = 10;
  let comingStep = $derived(Math.floor(nowS / COMING_STEP_S));
  let shipsLive = $derived(!!status?.ships);
  let coming = $state.raw<Coming[]>([]);
  let comingHidden = $state.raw<ReadonlyMap<number, number>>(new Map());
  $effect(() => {
    void comingStep;
    const mine = shipsMine;
    if (mine === null) coming = [];
    else if (shipsLive) coming = untrack(() => comingBy(shipList, shipList.find((s) => s.mmsi === mine) ?? null, Date.now()));
  });
  // "I'm here" on a map: the saved location, unless your ship already says where you are
  const UNDO_MS = 30_000;
  let hereSet = $state.raw<{ lat: number; lon: number; was: string; heard: Whereabouts | null; text: string } | null>(null);
  let hereTimer: ReturnType<typeof setTimeout> | undefined;
  setContext<ImHere>(IM_HERE, {
    get offered() {
      return !aboard && !demoPlace;
    },
    set(lat, lon) {
      const text = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      hereSet = { lat, lon, was: location, heard: whereabouts, text };
      clearTimeout(hereTimer);
      hereTimer = setTimeout(() => (hereSet = null), UNDO_MS);
      setHeard(null);
      setLocation(text);
    },
    // a location typed since is not taken back
    get last() {
      return hereSet?.text === location ? hereSet : null;
    },
    undo() {
      if (!hereSet) return;
      const { was, heard } = hereSet;
      hereSet = null;
      setHeard(heard);
      setLocation(was);
    },
    keep() {
      hereSet = null;
    },
  });
  const setHeardLater = (h: Whereabouts | null) => untrack(() => setHeard(h));
  let nowMin = $derived(Math.floor(nowS / 60));
  let aboard = $derived(aboardNow(shipAboard, nowMin * 60_000));
  let planesFrom = $derived(measuredFrom(aboard, home?.site ?? null));
  // where the Airplanes map opens before any plane is heard: a saved location far from the planes last heard is no help
  let planesStart = $derived(aboard?.at ?? skyAt ?? planesFrom);
  let shipsLine = $derived(shipsSay(shipsHeard, status?.ships?.channels ?? []));
  $effect(() => {
    api.setShips(shipsOn);
  });
  $effect(() => {
    if (shipsScreen) untrack(() => {
      tuned = SHIPS_CENTRE_HZ;
      [vs, ve] = [SHIPS_CENTRE_HZ - maxSpan / 2, SHIPS_CENTRE_HZ + maxSpan / 2];
      recenter();
    });
  });
  // Ham stations (APRS) are decoded on 2 m, but not on the Repeaters screen, which hops the dongle elsewhere. The list
  // changes when a packet came or a station was forgotten, not with every status.
  let aprsScreen = $derived(view === 'aprs');
  let aprsOn = $derived(band?.id === '2m' && (aprsScreen || seeRadio));
  let aprsHeard = $derived(status?.aprs?.heard ?? 0);
  let aprsCount = $derived(status?.aprs?.stations.length ?? 0);
  let aprsListening = $derived(status?.aprs?.listening ?? false);
  let aprsList = $derived.by(() => {
    aprsHeard;
    aprsCount;
    return untrack(() => status?.aprs?.stations) ?? NO_STATIONS;
  });
  $effect(() => {
    api.setAprs(aprsOn);
  });
  $effect(() => {
    if (aprsScreen) untrack(() => {
      tuned = APRS_HZ;
      // the Repeaters or FT8 screen may have left DMR or USB
      if (mode !== 'nfm') {
        mode = 'nfm';
        api.setMode(mode);
      }
      [vs, ve] = [APRS_CENTRE_HZ - maxSpan / 2, APRS_CENTRE_HZ + maxSpan / 2];
      recenter();
    });
  });
  $effect(() => {
    if (metersScreen) untrack(() => {
      tuned = METERS_CENTRE_HZ;
      [vs, ve] = [METERS_CENTRE_HZ - maxSpan / 2, METERS_CENTRE_HZ + maxSpan / 2];
      recenter();
    });
  });
  $effect(() => {
    const incoming = status?.meters?.messages;
    if (!incoming?.length) return;
    untrack(() => {
      meters = mergeMeters(meters, incoming, metersNamed, Date.now());
      const next = updateNamed(metersNamed, meters);
      if (next !== metersNamed) saveNamed(next);
    });
  });
  function saveNamed(next: Named) {
    metersNamed = next;
    store.setState('meters.named', next);
  }
  function nameMeter(n: number, typed: string) {
    const m = meters.get(n);
    const name = typed.trim();
    const { [n]: _, ...rest } = metersNamed;
    saveNamed(name && m ? { ...rest, [n]: keepNamed(m, name) } : rest);
  }
  function hideMeter(n: number, hide: boolean) {
    const { [n]: _, ...rest } = metersHidden;
    metersHidden = hide ? { ...rest, [n]: { name: metersNamed[n]?.name ?? '', kind: meters.get(n)?.kind ?? 'unknown' } } : rest;
    store.setState('meters.hidden', metersHidden);
  }
  let ft8On = $derived(ft8Here(band, tuned, mode));
  // Morse is read while a sideband sits in the band plan's CW or beacon blocks
  let cwOn = $derived(cwHere(band?.id, tuned, mode));
  $effect(() => {
    api.setCw(cwOn);
  });
  let cw = $derived(cwOn ? (status?.cw ?? null) : null);
  let ft8List = $state.raw<api.Ft8Message[]>([]);
  $effect(() => {
    const incoming = status?.ft8?.messages;
    if (incoming?.length) ft8List = mergeFt8(untrack(() => ft8List), incoming);
  });
  // every FT8/FT4 dial the band names is decoded wherever it sits in the capture, whatever is tuned
  let ft8DialList = $derived(ft8Dials(band));
  let ft8DialKey = $derived(JSON.stringify(ft8DialList));
  $effect(() => {
    api.setFt8(JSON.parse(ft8DialKey));
  });
  // messages per dial over the last two minutes, for the dial's card
  const DIAL_COUNT_MS = 120_000;
  let ft8Counts = $derived(dialCounts(ft8List, DIAL_COUNT_MS));
  let ft8Heard = $derived(ft8DialList.some((d) => ft8Counts.has(d.hz)));
  let ft8Newest = $derived(ft8List[0]?.slot_ms ?? 0);
  let ft8Map = $derived(ft8Stations(ft8List, ft8Newest, MAP_KEEP_MS));
  // what the list keeps: one station (its card opens), one square, or everything; and which kinds of message
  let ft8Filter = $state<Ft8Filter>(null);
  let ft8Show = $state<Ft8Show>('all');
  let ft8Squares = $derived(squaresOf(ft8List));
  let ft8Shown = $derived(filterFt8(ft8List, ft8Filter, ft8Show, ft8Squares));
  const ft8Call = (c: string) => (ft8Filter = ft8Filter && 'call' in ft8Filter && ft8Filter.call === c ? null : { call: c });
  // the FT8 screen's own split: its rows are one short line each, so the map takes most of the width
  let ft8Share = $state(store.getState('ft8.split', 30));
  function setFt8Share(v: number, save: boolean) {
    ft8Share = v;
    if (save) store.setState('ft8.split', v);
  }
  // FT8 with a location is a screen: the map over `main`, like the Repeaters screen; the FT8 map tab opens it
  let ft8Screen = $derived(view === 'ft8');

  // ── aircraft ────────────────────────────────────

  let adsbOn = $derived(band?.decoder === 'adsb' || airWatching);
  let adsb = $derived(status?.adsb ?? null);
  let planeSite = $derived(nearSite(adsb?.aircraft ?? [], planesFrom));
  let planeRows = $derived(aircraftRows(adsb?.aircraft ?? [], planeSite));
  let planeZero: { lat: number; lon: number } | null = null;
  let planeMap = $derived.by(() => {
    const f = mapFrame(adsb?.aircraft ?? [], [], planeZero);
    if (f) planeZero = f.centre;
    return f;
  });
  let adsbLine = $derived(adsbSummary(adsb));
  $effect(() => {
    const list = adsb?.aircraft;
    // the saved location is not known yet while the page starts
    if (list?.length && home) setHeardLater(planesHeard(untrack(() => whereabouts), list, home.site, location, Date.now()));
  });
  $effect(() => {
    api.setAdsb(adsbOn);
  });
  $effect(() => {
    api.setSite(iss?.site?.lat ?? null, iss?.site?.lon ?? null);
  });
  // where each has been: from the log at first, then from each status
  let trails = $state.raw<Trails>({});
  $effect(() => {
    const list = adsb?.aircraft;
    if (list) trails = extendTrails(untrack(() => trails), list, Date.now());
  });
  // where each ship has been, the same way
  let wakes = $state.raw<Wakes>({});
  $effect(() => {
    const list = status?.ships?.ships;
    if (list) wakes = extendWakes(untrack(() => wakes), list, Date.now());
  });
  let shipLogLoaded = false;
  $effect(() => {
    if (!shipsOn || shipLogLoaded) return;
    shipLogLoaded = true;
    api.shipTracks(Date.now() - WAKE_MS).then((t) => (wakes = joinWakes(t, untrack(() => wakes))));
  });
  let planePick = $state<string | null>(null);
  let planeTracks = $derived(planeMap ? tracksToDraw(trails, planeMap.planes, planePick, planeMap.centre, Date.now()) : {});
  let pickedPlane = $derived(planeRows.find((r) => r.a.icao === planePick)?.a ?? null);
  // messages from the same airframe, matched on the registration both carry
  let pickedMessages = $derived(pickedPlane?.registration ? acarsList.filter((m) => m.registration === pickedPlane?.registration).slice(0, 5) : []);
  const pickPlane = (icao: string) => (planePick = planePick === icao ? null : icao);
  let planeList = $state<HTMLElement>();
  $effect(() => {
    if (planePick) planeList?.scrollTo(0, 0);
  });

  // the log: every flight heard, across runs
  const FLIGHT_LOG_DAYS = 60;
  const FLIGHT_REFRESH_MS = 60_000;
  let flightList = $state.raw<api.Flight[]>([]);
  let flightQuery = $state('');
  let flightShown = $derived(flightDays(filterFlights(flightList, flightQuery), Date.now()));
  let flightPick = $state.raw<api.Flight | null>(null);
  let flightTrack = $state.raw<api.TrackPoint[]>([]);
  let flightMap = $derived(flightPick && flightTrack.length ? mapFrame([], flightTrack) : null);
  let flightPath = $derived(flightPick && flightMap ? { [flightPick.icao]: trailRunsKept(flightTrack, flightMap.centre, Date.now(), Infinity) } : {});
  function pickFlight(f: api.Flight) {
    if (flightPick && flightPick.icao === f.icao && flightPick.first_ms === f.first_ms) {
      flightPick = null;
      flightTrack = [];
      return;
    }
    flightPick = f;
    api.airTrack(f.icao, f.first_ms, f.last_ms).then((t) => (flightTrack = t));
  }

  // weather services launch twice a day at about 00:00 and 12:00 UTC
  const launchTimes = [0, 12]
    .map((h) => {
      const d = new Date();
      d.setUTCHours(h, 0, 0, 0);
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    })
    .join(' and ');

  // a date only on messages from other days
  const acarsDay = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString() ? '' : `${new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' })} `);
  function ago(secs: number): string {
    if (secs < 5) return 'just now';
    if (secs < 90) return `${Math.round(secs)} s ago`;
    return `${Math.round(secs / 60)} min ago`;
  }

  // ── header text ─────────────────────────────────────

  let rds = $derived(status?.rds && status.mode === 'wfm' ? status.rds : null);

  // ── HD Radio ────────────────────────────────────────

  let hdProgram = $derived(mode === 'wfm' ? (hdPrefs[fmChannel(tuned)] ?? null) : null);
  $effect(() => {
    api.setHd(hdProgram);
  });
  let hd = $derived(status?.hd && status.mode === 'wfm' ? status.hd : null);
  let hdImages = $state.raw<api.HdImage[]>([]);
  let hdPicture = $derived(hdImages.find((i) => i.kind === 'art') ?? hdImages.find((i) => i.kind === 'logo'));
  let hdTraffic = $derived(trafficGrid(hdImages));
  let hdWeather = $derived(hdImages.find((i) => i.kind === 'weather'));
  let p25 = $derived(status?.mode === 'p25' ? (status.p25 ?? null) : null);
  let dmr = $derived(status?.mode === 'dmr' ? (status.dmr ?? null) : null);
  // ── P25 picks: the one talkgroup that plays and those that never do, per system ──
  let p25Picks = $state<Record<string, Picks>>(store.getState('p25.picks', {}));
  let picks = $derived(p25Picks[systemKey(p25) ?? ''] ?? NO_PICKS);
  let tgRows = $derived(p25 ? groupRows(p25.groups, picks) : []);
  let fold = $derived(p25 ? folded(p25.groups) : { encrypted: null, tdma: null });
  $effect(() => {
    api.setP25Picks(picks.hold, picks.skip).catch(() => {});
  });
  // when the lock came: the control channel's own frequency changes, or the search ends
  let lockAt = $state(0);
  $effect(() => {
    const hz = p25?.control_hz;
    const searching = p25?.state === 'searching';
    untrack(() => {
      if (hz === null || hz === undefined || searching) lockAt = 0;
      else if (!lockAt) lockAt = nowS;
    });
  });
  let lockSecs = $derived(lockAt ? Math.max(0, nowS - lockAt) : 0);
  let otherEmsBand = $derived(plan.bands.find((b) => isEms(b) && b.mode === 'p25' && b.id !== band?.id));
  // on a plain-FM EMS band the screen shows what is tuned instead of a tower
  let emsAnalog = $derived(emsScreen && band?.mode === 'nfm' ? { tuned, open: status?.squelch_open ?? null, lo: band.low_mhz * 1e6, hi: band.high_mhz * 1e6 } : null);
  /** Plain voice the look found: tune it as narrow FM on whichever EMS band holds it. */
  function listenPlain(hz: number) {
    const b = bandAt(plan, hz);
    if (b && isEms(b)) emsSide = b.id;
    goTo(hz, 'nfm');
  }
  function backToTowers() {
    const b = plan.bands.find((x) => x.id === emsTowerSide) ?? plan.bands.find((x) => isEms(x) && x.mode === 'p25');
    if (!b) return;
    emsSide = b.id;
    pickBand(b);
  }
  /** A quiet tower: start the search again on the other EMS band, at its own start. */
  function goOtherEmsBand() {
    const b = otherEmsBand;
    if (!b) return;
    delete lastHz[b.id];
    emsSide = b.id;
    pickBand(b);
  }
  function setPicks(next: Picks) {
    const k = systemKey(p25);
    if (k === null) return;
    p25Picks = { ...p25Picks, [k]: next };
    store.setState('p25.picks', p25Picks);
  }
  /** Click a row: only that talkgroup plays; click it again and every talkgroup plays. */
  function holdGroup(g: number) {
    setPicks({ hold: picks.hold === g ? null : g, skip: picks.skip.filter((x) => x !== g) });
  }
  /** A skipped talkgroup never plays; skipping the held one releases the hold. */
  function skipGroup(g: number) {
    const on = picks.skip.includes(g);
    setPicks({ hold: picks.hold === g ? null : picks.hold, skip: on ? picks.skip.filter((x) => x !== g) : [...picks.skip, g] });
  }
  // digital audio drops out for a moment on a weak signal; hold the speaker lit through that
  let hdAudioAt = $state(0);
  let hdAudio = $derived(!!hd && (hd.digital || nowS * 1000 - hdAudioAt < HD_AUDIO_HOLD_MS));
  function setHdProgram(p: number | null) {
    const key = String(fmChannel(tuned));
    const next = { ...hdPrefs };
    if (p === null) delete next[key];
    else next[key] = p;
    hdPrefs = next;
    store.setState('hd', next);
    api.share('hd', { ch: +key, program: p });
  }
  function toggleHd(e: Event) {
    e.stopPropagation();
    setHdProgram(nextHd(hdProgram, hd?.programs ?? []));
  }
  let tunedChannel = $derived(channelAt(band?.id, tuned));
  let playTitle = $derived.by(() => {
    if (!recOwns || !play) return null;
    const p = parseRecordingName(play.file);
    return p ? (recordingName(p.hz, p.mode) ?? `${fmtMHz(p.hz)} MHz`) : 'Recording';
  });
  let playSub = $derived.by(() => {
    if (!recOwns || !play) return null;
    const p = parseRecordingName(play.file);
    const when = p ? `${timeOfDay(p.at)} ${dayWord(p.at)}` : 'a recording';
    const state = play.done ? 'ended' : play.paused ? 'paused · the live sound plays meanwhile' : 'playing · live sound waits';
    return `The recording from ${when} · ${clockLength(play.secs)} of ${clockLength(play.len_secs)} · ${state} · Esc stops`;
  });
  function dayWord(at: number) {
    const d = new Date(at * 1000);
    const t = new Date(nowS * 1000);
    const same = d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
    return same ? 'today' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  }
  // What is going on, beside the screen's name and never repeating it: with nothing to name, the state line is the headline.
  let nowName = $derived(playTitle ?? airListen?.name ?? (airWatching || emsScreen || metersScreen || shipsScreen || aprsScreen ? null : repScreen ? repPlayingRow?.p.call : ((rds && rdsName(rds)) || (listeningMark?.name ?? (mode === 'wfm' ? stationName(tuned) : undefined) ?? amNameAt(tuned) ?? (listening?.byFreq ? null : listening?.title) ?? tunedChannel?.name ?? (cw?.text ? 'Morse' : null)))));
  let muted = $derived(playing && status?.squelch_open === false);
  let metersLine = $derived(metersSay(meters, nowS * 1000));
  let nowSub = $derived(
    playSub ? playSub :
    airWatching ? `${onPlanesTurn ? 'Listening for planes (ADS-B)' : 'Listening for messages (ACARS)'} · ${adsb?.aircraft.length ?? 0} overhead` :
    p25 && p25.state === 'searching' ? p25Summary(p25) :
    p25 && !p25.call && picks.hold !== null ? holdSay(p25, picks.hold) :
    emsScreen && p25 ? p25Summary(p25) :
    repScreen ? repSub :
    metersScreen ? metersLine :
    shipsScreen ? shipsLine :
    aprsScreen ? aprsSay(aprsCount, aprsListening) :
    dmr ? dmrSummary(dmr) :
    airListen ? hearingSay(airHearing, nowS * 1000) :
    cw?.text ? cwTail(cw.text) :
    muted ? 'Quiet · nothing above the mute line' :
    hd?.digital && hd.title ? [hd.title, hd.artist].filter(Boolean).join(' — ') :
    rds && rdsNow(rds) ? rdsNow(rds)! : listening ? listening.sub : listeningMark ? 'Quiet right now' : 'Between stations · → finds the next',
  );
  let now = $derived(looking ? { title: 'Looking around', sub: railBand?.name ?? '' } : headline(nowName, nowSub));
  // Only "Listening for…" and a count the screen's own list also shows: hidden rather than given a second row.
  let nowSpare = $derived(!looking && !playTitle && (airWatching || metersScreen || shipsScreen || aprsScreen));
  // the sub-line's glyph says the state before the words do
  let nowGlyph = $derived(
    looking ? 'search' :
    playSub ? 'tape' :
    airWatching ? 'plane' :
    p25 && p25.state === 'searching' ? 'search' :
    p25 && !p25.call && picks.hold !== null ? 'users' :
    repScreen ? (repPlayingRow ? 'speaker' : 'tower') :
    metersScreen ? 'gauge' :
    shipsScreen ? 'ship' :
    aprsScreen ? 'pin' :
    dmr ? 'users' :
    airListen ? 'headphones' :
    cw?.text ? 'zap' :
    muted ? 'quiet' :
    hd?.digital && hd.title ? 'speaker' :
    rds && rdsNow(rds) ? 'speaker' : listening ? 'speaker' : listeningMark ? 'quiet' : 'search',
  );
  let meter = $derived(playing ? Math.max(0, Math.min(100, ((status?.channel_snr_db ?? 0) / METER_DB) * 100)) : 0);

  // ── theme ───────────────────────────────────────────

  let hues = $derived(Object.fromEntries(plan.groups.map((g) => [g.id, groupHue(theme, g.id, plan.groups.map((x) => x.id))])));
  let hue = $derived((band && hues[band.group]) ?? theme.accent);
  let stops = $derived(waterfallStops(theme));
  let stripPalette = $derived(lut(stops));
  // every strength bar in the page wears the waterfall's ramp on the meter's dB scale
  let ramp = $derived(rampGradient(stops, METER_DB, setup.below_floor_db, setup.range_db));
  // the local maps' shaded terrain (repeaters, stations and airplanes alike), in the chart colours of every other map
  let mapPalette = $derived(terrainColours(theme));
  let wfColors = $derived({
    bg: stops[0],
    grid: mix(stops[0], theme.light_foreground, 0.16),
    line: theme.foreground,
    fill: hue + '2e',
    accent: hue,
    tick: theme.light_foreground,
  });

  // ── panels ──────────────────────────────────────────
  // One panel beside the waterfall: the most relevant one. Others that matter right now are tabs in its title.

  type PanelId = 'numbers' | 'cw' | 'ft8' | 'sondes' | 'acars' | 'aircraft' | 'flights' | 'stations' | 'hd' | 'p25' | 'dmr' | 'iss' | 'repeaters' | 'board' | 'activity' | 'channels';
  let panelPick = $state<PanelId | null>(null);
  // every saved frequency, over the waterfall and its panel
  let bookmarksOpen = $state(false);
  // the category's guide (`?`), under the top bar; it follows the rail while open
  let guideOpen = $state(false);
  // Your own screens, at the foot of the band list: one at a time, over the band's view, which stays as it was.
  type Yours = 'home' | 'recordings' | 'bookmarks' | 'settings';
  // These belong to no band: their name takes the band's place in the bar, and the band's tabs go
  const YOURS: Record<Yours, [string, string]> = {
    home: ['Near you', 'What is on the air here, one click each'],
    bookmarks: ['Bookmarks', 'Every saved frequency, and times to tune in'],
    recordings: ['Recordings', 'Everything saved with the record button'],
    settings: ['Settings', 'Saved as you change them'],
  };
  let yours = $derived<Yours | null>(homeOpen ? 'home' : bookmarksOpen ? 'bookmarks' : recordingsOpen ? 'recordings' : settingsOpen ? 'settings' : null);
  function closeYours() {
    stopLook();
    homeOpen = false;
    bookmarksOpen = false;
    settingsOpen = false;
    guideOpen = false;
    leaveRecordings();
  }
  let section = $state(settingsSection(store.getState('settings.section', 'radio')));
  function pickSection(s: SettingsSection) {
    section = s;
    store.setState('settings.section', s);
  }
  function openSettings(s: SettingsSection) {
    pickSection(s);
    openYours('settings', true);
  }
  /** Opens one of your screens; a second click on the open one goes back to the band. */
  function openYours(y: Yours, stay = false) {
    const was = yours === y;
    closeYours();
    if (was && !stay) return;
    if (y === 'home') homeOpen = true;
    else if (y === 'bookmarks') bookmarksOpen = true;
    else if (y === 'recordings') openRecordings();
    else settingsOpen = true;
  }
  // ── near you ────────────────────────────────────
  // Issue "Home screen: what is on the air near you, one click each" (#119). The radio is asked for nothing here unless
  // the look round is started: then each stop is the band's own screen, opened under this one with the sound off.
  type Stop = { kind: Kind; band: Band; view: BandView; secs: number };
  let homeNotes = $state.raw<Notes>(store.getState('home.heard', {}));
  let homeLooked = $state.raw<Looked>(store.getState('home.looked', {}));
  let homeLog = $state.raw<Notes>({});
  $effect(() => {
    const s = status;
    if (!s) return;
    untrack(() => {
      const next = noteNow(homeNotes, hearing(s, bandId), Date.now());
      if (next === homeNotes) return;
      homeNotes = next;
      store.setState('home.heard', next);
    });
  });
  $effect(() => {
    if (!homeOpen) return;
    Promise.all([api.airFlights(2), api.shipsHeard(2)]).then(([f, d]) => (homeLog = logNotes(f, d, Date.now())), () => {});
  });
  /** Without a list there is nothing to watch, and silence would say nothing. */
  const hasRepeaters = (b: Band) => !!iss?.site && repeaters.some((r) => r.mhz >= b.low_mhz && r.mhz <= b.high_mhz);
  let lookStops = $derived.by<Stop[]>(() =>
    STOPS.flatMap(({ kind, bands, view, secs }) => {
      const b = bands.map((id) => plan.bands.find((x) => x.id === id)).find((x) => x && !antennaMissing(x, antenna));
      return b && (view !== 'rep' || hasRepeaters(b)) ? [{ kind, band: b, view, secs }] : [];
    }),
  );
  let lookSecs = $derived(lookStops.reduce((n, s) => n + s.secs, 0));
  let othersHere = $derived((link?.radio?.listeners.length ?? 0) > 1);
  let cantLook = $derived.by(() =>
    !lookStops.length ? 'Nothing here suits this antenna' : noDongle ? 'No radio is connected' : rec?.recording ? 'A recording is running' : planNow ? 'A booking has the radio' : barPlay && !barPlay.paused ? 'A recording is playing' : othersHere ? 'Others are listening to this radio' : null,
  );
  /** Everything a stop changes, put back when the look ends. */
  let lookBack: (() => void) | null = null;
  /** The band it goes back to, for the top bar. */
  let lookFrom = $state<string | undefined>();
  function startLook() {
    if (looking || cantLook) return;
    const was = { bandId, vs, ve, center, tuned, mode, emsSide, airListen, repHold, last: { ...lastHz } };
    lookFrom = railBand?.name;
    lookBack = () => {
      ({ bandId, vs, ve, center, tuned, mode, emsSide, airListen, repHold } = was);
      Object.assign(lastHz, was.last);
      store.setState('lastHz', lastHz);
      // so the Repeaters effect neither corrects the mode on leaving nor keeps the last stop's place
      repCentre = null;
      api.setMode(mode);
      recenter();
    };
    lookAt(0, lookStops);
  }
  async function lookAt(at: number, stops: Stop[]) {
    const s = stops[at];
    // through the plain radio first, so a second Repeaters stop finds its own place
    const mine = { at, stops: stops.map((x, i) => (i === at ? { ...x, view: 'radio' as BandView } : x)), endS: Date.now() / 1000 + s.secs };
    looking = mine;
    airListen = null;
    if (isEms(s.band)) emsSide = s.band.id;
    enterBand(s.band);
    await tick();
    if (looking === mine) looking = { ...mine, stops };
  }
  /** Ends the look and puts the radio back; does nothing when there is none. */
  function stopLook() {
    if (!looking) return;
    looking = null;
    lookBack?.();
    lookBack = null;
  }
  $effect(() => {
    void nowS;
    const l = looking;
    if (!l) return;
    untrack(() => {
      const s = l.stops[l.at];
      // someone on another page tuned the radio, or it is needed for something else: leave it where they put it
      if (bandId !== s.band.id) {
        looking = lookBack = null;
        return;
      }
      if (cantLook) return stopLook();
      const early = s.kind === 'ems' && (homeNotes.ems?.at ?? 0) > (l.endS - s.secs) * 1000;
      if (!early && Date.now() / 1000 < l.endS) return;
      homeLooked = { ...homeLooked, [s.kind]: Date.now() };
      store.setState('home.looked', homeLooked);
      if (l.at + 1 < l.stops.length) lookAt(l.at + 1, l.stops);
      else stopLook();
    });
  });

  /** A band the antenna can hear, or undefined: its card is left out, as Settings → Display does by default. */
  const homeBand = (id: string) => plan.bands.find((b) => b.id === id && !antennaMissing(b, antenna));
  const bandCard = (b: Band, o: Partial<HomeCard> = {}): HomeCard => ({ id: b.id, icon: b.icon, short: bandShort(b) || undefined, hue: hues[b.group] ?? hue, name: b.name, when: '', tip: `Opens ${b.name}`, go: () => pickBand(b), ...o });
  function homeTune(b: Band, hz: number, m: Mode) {
    pickBand(b);
    tuneSaved(hz, m);
    if (!playing) togglePlay();
  }
  // by the minute: nothing on the screen moves faster, except the look
  let homeMs = $derived(Math.floor(nowS / 60) * 60_000);
  let homeDark = $derived(iss?.site ? isDark(iss.site.lat, iss.site.lon, homeMs) : null);
  let homeAm = $derived(homeOpen ? nightAm(amNearby) : []);
  const amSay = (list: api.AmStation[]) => `${list.slice(0, 2).map(amName).join(', ')}${list.length > 2 ? ` and ${list.length - 2} more` : ''}`;
  const numberCard = (sw: Band, e: api.NumberEvent, whenSay: string, big: string): HomeCard => {
    const t = tuneOf(e)!;
    return bandCard(sw, { id: `${e.station}@${e.start}`, name: 'Number station', when: whenSay, big, sub: `${e.station} · ${whatLine(e)}`, tip: `Tunes ${fmtMHz(t.hz)} MHz`, go: () => homeTune(sw, t.hz, t.mode) });
  };
  let homeNow = $derived.by<HomeCard[]>(() => {
    if (!homeOpen) return [];
    const out: HomeCard[] = [];
    const [fm, am, sw, wx, sky] = ['fm', 'am', 'sw', 'wx', 'iss'].map(homeBand);
    if (sky && issUp) out.push(bandCard(sky, { when: 'now', big: 'Overhead', sub: `${passWord(issUp.max_elevation)} · until ${shortTime(issUp.set)}` }));
    const talking = numRows.onAir.find((e) => kindOf(e) === 'voice' && tuneOf(e));
    if (sw && talking) out.push(numberCard(sw, talking, 'now', `${fmtMHz(tuneOf(talking)!.hz)} MHz`));
    const picks = fmPicks(fmNearby, heard.fm ?? []);
    if (fm && !picks.length) out.push(bandCard(fm, { big: 'Music and news', sub: iss?.site ? 'No station listed in reach of here' : 'Finds the stations by ear' }));
    else if (fm) {
      const reach = new Set(fmNearby.filter((s) => s.in_reach).map((s) => s.hz)).size;
      out.push(bandCard(fm, { when: `${reach} in reach`, rows: picks.map((s) => ({ left: (s.hz / 1e6).toFixed(1), name: stationName(s.hz) ?? s.call, right: localType(true, fmLocal, heard.fm ?? [], s.hz) ?? `${s.city} · ${unit.far(s.km)}`, go: () => homeTune(fm, s.hz, 'wfm') })) }));
    }
    if (am && homeDark && homeAm.length) out.push(bandCard(am, { name: 'AM from far away', when: 'after dark', big: `${homeAm.length} station${homeAm.length === 1 ? '' : 's'}`, sub: amSay(homeAm) }));
    if (wx) out.push(bandCard(wx, { big: 'Forecast', sub: 'Read aloud day and night' }));
    if (sw) {
      // the time signal: lower frequencies carry at night
      const mhz = homeDark ? 5 : 10;
      out.push(bandCard(sw, { id: 'wwv', big: `WWV, ${mhz} MHz`, sub: 'The time, spoken every minute', tip: `Tunes ${mhz} MHz`, go: () => homeTune(sw, mhz * 1e6, 'am') }));
    }
    return out;
  });
  let homeNext = $derived.by<HomeCard[]>(() => {
    if (!homeOpen) return [];
    const nowSecs = homeMs / 1000;
    const out: { at: number; card: HomeCard }[] = [];
    const say = (t: number) => (dayLabel(t, nowSecs) === 'Today' ? shortTime(t) : `${dayLabel(t, nowSecs)} ${shortTime(t)}`);
    const [am, sw, sky] = ['am', 'sw', 'iss'].map(homeBand);
    const pass = sky && nextPass(passes, nowSecs);
    if (pass) out.push({ at: pass.rise, card: bandCard(sky, { when: until(pass.rise, nowSecs), big: say(pass.rise), sub: `${passWord(pass.max_elevation)} · climbs to ${Math.round(pass.max_elevation)}° · ${Math.max(1, Math.round((pass.set - pass.rise) / 60))} minutes` }) });
    const num = numRows.next.filter((e) => tuneOf(e));
    const e = num.find((x) => kindOf(x) === 'voice') ?? num[0];
    // before the start there is nothing to tune to: the panel has the schedule and the booking
    if (sw && e) out.push({ at: e.start, card: { ...numberCard(sw, e, until(e.start, nowSecs), say(e.start)), tip: 'Opens Shortwave and its number stations', go: () => pickBand(sw) } });
    const set = am && homeAm.length && iss?.site ? sunsetAfter(iss.site.lat, iss.site.lon, homeMs) : null;
    if (am && set) out.push({ at: set / 1000, card: bandCard(am, { name: 'AM from far away', when: 'after dark', big: say(set / 1000), sub: amSay(homeAm) }) });
    for (const { slot, start } of nextSlots(slots, new Date(homeMs))) {
      const t = start.getTime() / 1000;
      out.push({ at: t, card: { id: `slot${slot.id}`, icon: 'bookmark', hue: theme.accent!, name: slot.name || `${fmtMHz(slot.mhz * 1e6)} MHz`, when: until(t, nowSecs), big: say(t), sub: { remind: 'Your reminder', tune: 'Tunes by itself', record: 'Records by itself' }[slot.action], tip: 'Opens Bookmarks', go: () => openYours('bookmarks', true) } });
    }
    return out.sort((a, b) => a.at - b.at).map((x) => x.card);
  });
  const HEARD_NAME: Partial<Record<Kind, string>> = { '2m': 'Ham repeaters', '70cm': 'Ham repeaters', ems: 'EMS', ships: 'Ships' };
  let homeHeard = $derived.by<HomeCard[]>(() => {
    if (!homeOpen) return [];
    const ms = nowS * 1000;
    return STOPS.flatMap(({ kind, bands }) => {
      const b = bands.map(homeBand).find((x) => x);
      if (!b) return [];
      const note = kind === '2m' || kind === '70cm' ? repeaterNote(repMemory, b.low_mhz, b.high_mhz, ms) : newer(homeLog[kind], homeNotes[kind], ms);
      const c = heardCard(kind, note, homeLooked[kind], ms);
      const lit = !!looking && looking.stops[looking.at].kind === kind;
      // up for two hours twice a day: a card only once one is heard
      if (kind === 'sonde' && !note && !lit) return [];
      if ((kind === '2m' || kind === '70cm') && !note && !hasRepeaters(b)) c.big = iss?.site ? 'No repeater list yet' : 'Needs where you are';
      return [bandCard(b, { ...c, name: HEARD_NAME[kind] ?? (kind === 'air' ? 'Airplanes' : b.name), when: lit ? `listening · ${Math.max(0, Math.ceil(looking!.endS - nowS))} s` : c.when, lit, faint: !note })];
    });
  });

  // The FT8, Repeaters and EMS screens show the one waterfall as a strip under their lists; a click there is `seeRadio`.
  // Issue "A way back to the waterfall from the FT8 screen" (#61).
  let shipsSeen = $derived(shipsScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen);
  let shipNotice = $derived(shipsSeen ? null : noticeOf(coming, comingHidden, nowS * 1000));
  // a ship that has sent no name yet: the one on its licence
  let noticeNameless = $derived(shipNotice && !shipNotice.ship.name?.trim() ? shipNotice.ship.mmsi : null);
  let noticeListed = $state.raw<Record<string, string>>({});
  $effect(() => {
    if (noticeNameless !== null) api.shipNames([noticeNameless]).then((n) => (noticeListed = n), () => {});
  });
  function seeShips() {
    const marine = plan.bands.find((b) => b.id === 'marine');
    if (!marine) return;
    if (band?.id === 'marine') closeYours();
    else pickBand(marine);
    rememberView('ships');
  }
  let wfMini = $derived((ft8Screen || repScreen || stScreen || amScreen || emsScreen || metersScreen || shipsScreen || aprsScreen) && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen);
  // The strip looks closer than the full waterfall, around what the screen listens to: on FT8 the dial's 3 kHz passband
  // (above the dial) at the narrowest view, the whole capture for meters (they hop all over it), else `MINI_SPAN_HZ` around the tuned channel. The full view is left as it was.
  const MINI_SPAN_HZ = 200_000;
  let miniMid = $derived(ft8Screen ? tuned + 1_500 : tuned);
  let miniHalf = $derived((ft8Screen ? MIN_SPAN : metersScreen ? maxSpan : MINI_SPAN_HZ) / 2);
  // on FT8 the strip names what is in its view (the dial, `FT8 · n`), as the full waterfall's cards do
  let miniMarks = $derived(
    ft8Screen
      ? named
          .filter((m) => Math.abs(m.mhz * 1e6 - miniMid) <= miniHalf)
          .map((m) => ({ at: (m.mhz * 1e6 - (miniMid - miniHalf)) / (2 * miniHalf), title: dialTitle(m.name, m.mhz * 1e6, ft8Counts) }))
      : [],
  );
  let guideDoc = $derived.by(() => {
    const id = guideFor(bandId);
    return id ? guide(id, view) : null; // the open view's own sections first
  });
  function toggleGuide() {
    if (!guideOpen) {
      stopLook();
      homeOpen = false;
      bookmarksOpen = false;
      settingsOpen = false;
      leaveRecordings();
    }
    guideOpen = !guideOpen;
  }

  // Times to tune in. The list is kept in schedule.toml; a reminder shows in the header from LEAD_MS
  // before a start until it is dismissed or a grace period after, and goes to the desktop once per start.
  let slots = $state<Slot[]>(withIds([], store.startupSchedule().slots));
  let schedulePath = store.startupSchedule().path;
  let scheduleError = $state(store.startupSchedule().error);
  function applySchedule(f: api.ScheduleFile) {
    scheduleError = f.error;
    // a file that does not parse keeps the list on screen
    if (!f.error) slots = withIds(slots, f.slots);
  }
  async function setSlots(next: Slot[]) {
    slots = next;
    try {
      applySchedule(await api.saveSchedule(next));
    } catch (e) {
      scheduleError = String(e);
    }
  }
  /** settings.toml changed, by hand or by our own save. */
  function applySettings(f: api.SettingsFile) {
    settingsError = f.error;
    if (f.error || !store.adoptSettings(f.settings)) return;
    const s = f.settings;
    squelch = s.squelch ?? DEFAULT_SQUELCH;
    showDeadAir = s.show_dead_air ?? false;
    savedAntenna = s.antenna ?? 'both';
    unheard = s.unheard ?? 'fold';
    colours = s.colours ?? 'auto';
    unit.units.now = unit.readUnits(s.units);
    ppmByHand = s.crystal_ppm != null;
    if (s.crystal_ppm != null) ppm = s.crystal_ppm;
    if ((s.location ?? '') !== savedLocation) setLocation(s.location ?? '');
  }
  let fileError = $derived(settingsError ?? scheduleError);
  let dismissed = $state(new Set<string>());
  // plans that tune by themselves give no reminder, unless another plan already has the radio
  let due = $derived(reminders(slots, new Date(nowS * 1000)).filter((r) => !dismissed.has(r.key) && (r.slot.action === 'remind' || (r.phase === 'now' && !!onPlan && r.key !== onPlan.key))));
  const notified = new Set<string>();
  $effect(() => {
    for (const r of due) {
      const key = r.key + r.phase;
      if (notified.has(key)) continue;
      notified.add(key);
      if (r.slot.action === 'remind') api.notify(`${r.slot.name || 'Time to tune in'} ${r.phase === 'now' ? 'is starting' : when(r.start, new Date())}`, `${fmtMHz(r.slot.mhz * 1e6)} MHz ${MODE_NAMES[r.slot.mode]}`).catch(() => {});
    }
  });
  // A plan that tunes by itself: takes the radio when it starts, gives it back when it ends if asked to.
  let onPlan = $state<(Window & { back: { hz: number; mode: Mode } | null; recording: boolean; toRecord: boolean }) | null>(null);
  const planSeen = new Set<string>();
  function startPlan(w: Window) {
    planSeen.add(w.key);
    const back = w.slot.go_back ? { hz: tuned, mode } : null;
    const hz = Math.round(w.slot.mhz * 1e6);
    goTo(hz, w.slot.mode);
    if (!playing) togglePlay();
    onPlan = { ...w, back, recording: false, toRecord: w.slot.action === 'record' && !rec?.recording };
  }
  function endPlan() {
    if (!onPlan) return;
    const { back, recording, slot } = onPlan;
    onPlan = null;
    if (recording) setRecording(false);
    // moved away by hand: stay where they went
    if (back && Math.abs(tuned - slot.mhz * 1e6) < 1_000) goTo(back.hz, back.mode);
  }
  function goTo(hz: number, m?: Mode) {
    stopLook();
    const b = bandAt(plan, hz);
    if (b && b.id !== bandId) pickBand(b);
    tuneSaved(hz, m);
    // `send` waits for a frame, and a window nobody can see (lid shut, screen off) never draws one
    cancelAnimationFrame(pending);
    pending = 0;
    api.tune(center, tuned);
  }
  /** Called each second: starts and ends plans, and keeps the wake alarm and the awake hold up to date. */
  let wakeAt: number | null | undefined;
  let holdTo: number | null = null;
  let wakeError = $state<string | null>(null);
  function runPlans() {
    // the radio's computer runs them, with or without a page
    if (served) return;
    const now = new Date();
    if (onPlan && now >= onPlan.end) endPlan();
    // only once the engine is there, so the file has the plan's frequency in its name and nothing from before
    if (onPlan?.toRecord && status && Math.abs(status.tuned_hz - onPlan.slot.mhz * 1e6) < 1_000) {
      onPlan.toRecord = false;
      onPlan.recording = true;
      setRecording(true);
    }
    if (!onPlan) {
      const w = openWindows(slots, now).find((x) => !planSeen.has(x.key));
      if (w) startPlan(w);
    }
    const wake = nextWake(slots, now);
    const at = wake && Math.round(wake.getTime() / 1000);
    // while it can't, keep trying: the setup command runs in a terminal and nothing tells us when it is done
    if (at !== wakeAt || (wakeError && now.getSeconds() % 5 === 0)) {
      wakeAt = at;
      api.setWake(at).then(
        () => (wakeError = null),
        (e) => (wakeError = String(e)),
      );
    }
    const until = awakeUntil(slots, now)?.getTime() ?? null;
    if (until !== holdTo) {
      holdTo = until;
      api.holdAwake(until ? Math.ceil((until - now.getTime()) / 1000) : 0).catch(() => {});
    }
  }
  /** The plan that has the radio, here or on the radio's computer. */
  let planNow = $derived.by(() => {
    if (onPlan) return { name: onPlan.slot.name, hz: onPlan.slot.mhz * 1e6, endS: onPlan.end.getTime() / 1000, recording: onPlan.recording, back: onPlan.back ? `then back to ${fmtMHz(onPlan.back.hz)}` : null };
    const p = link?.radio?.plan;
    return p ? { name: p.name, hz: p.mhz * 1e6, endS: p.end_ms / 1000, recording: p.recording, back: p.back ? 'then back to where it was' : null } : null;
  });
  function stayAfterPlan() {
    if (onPlan) onPlan.back = null;
    else api.planStay();
  }
  function followReminder(r: (typeof due)[number]) {
    dismissed = new Set(dismissed).add(r.key);
    tuneSaved(Math.round(r.slot.mhz * 1e6), r.slot.mode);
  }
  function tuneSaved(hz: number, m: Mode | null | undefined) {
    tuneCentered(hz);
    // the Repeaters screen plays each row in its own way
    if (m && m !== mode && !repScreen) {
      mode = m;
      api.setMode(m);
    }
  }
  /** Tunes a bookmark from the Bookmarks screen, entering its band first, and goes back to the waterfall. */
  function tuneBookmark(m: Saved) {
    if (m.band.id !== bandId) pickBand(m.band);
    tuneSaved(Math.round(m.mhz * 1e6), m.mode);
    bookmarksOpen = false;
  }
  /** The top bar's frequency: back to the waterfall with it in the middle. */
  function showTuned() {
    closeYours();
    leaveRecordings();
    if (!repScreen) tuneCentered(tuned);
  }
  // typing a frequency: the digits become the field; Enter tunes it, entering whichever band covers it, Esc keeps the old one
  let typing = $state(false);
  let typed = $state('');
  let typedRead = $derived(readFrequency(typed));
  /** The band a typed frequency lands in: the current band when it covers it, else the narrowest that does. */
  let typedBand = $derived(typedRead.hz === undefined ? undefined : band && typedRead.hz / 1e6 >= band.low_mhz && typedRead.hz / 1e6 <= band.high_mhz ? band : bandAt(plan, typedRead.hz));
  let typedMode = $derived(typedRead.hz === undefined ? undefined : modeAt(plan, named, typedRead.hz, mode));
  function startTyping() {
    typed = '';
    typing = true;
  }
  function typedKey(e: KeyboardEvent) {
    if (e.key === 'Escape') typing = false;
    else if (e.key === 'Enter') {
      if (typed.trim() === '') {
        typing = false;
        showTuned();
      } else if (typedRead.hz !== undefined) {
        typing = false;
        goTo(typedRead.hz);
      }
    } else return;
    e.preventDefault();
  }
  const focusNow = (node: HTMLElement) => node.focus();
  // the one bookmark control: saved under the name this frequency already has, else its number
  let tunedMark = $derived(bookmarkNear(saved, tuned, 1_500));
  function toggleBookmark() {
    if (tunedMark) return deleteBookmark(tunedMark.band.id, tunedMark.mhz);
    const b = bandAt(plan, tuned);
    if (b) saveBookmark(b.id, { mhz: Math.round(tuned / 100) / 1e4, name: (rds && rdsName(rds)) ?? listeningMark?.name ?? tunedChannel?.name ?? fmtMHz(tuned), mode: mode === b.mode ? undefined : mode });
  }
  async function saveBookmark(bandId: string, b: api.Bookmark) {
    try {
      applyBands(await api.saveBookmark(bandId, b));
    } catch (e) {
      bandsError = String(e);
    }
  }
  async function deleteBookmark(bandId: string, mhz: number) {
    try {
      applyBands(await api.deleteBookmark(bandId, mhz));
    } catch (e) {
      bandsError = String(e);
    }
  }
  function applyBands(nb: api.Bands) {
    setRepeaters(repeaters, nb.plan.bands);
    plan = nb.plan;
    bandsPath = nb.path;
    bandsError = nb.error;
  }
  let dial = $derived(band?.mode === 'wfm' ? dialRows(fmNearby.length > 0, fmLocal, heard.fm ?? [], status?.signals ?? [], rdsHeard, startedAt) : []);
  let dialSummary = $derived(`${dial.filter((r) => r.hz >= vs && r.hz <= ve).length} in view · ${dial.length} in all`);
  let panels = $derived.by(() => {
    const own: PanelId[] = [];
    if (band?.id === 'iss') own.push('iss');
    if (onSw) own.push('numbers');
    if (cwOn) own.push('cw');
    if ((ft8On || ft8Heard) && !ft8Screen) own.push('ft8');
    if (decoding) own.push('sondes');
    if (band?.decoder === 'acars') own.push('acars');
    if (band?.decoder === 'adsb') own.push('aircraft');
    if (band?.decoder === 'adsb' || band?.decoder === 'acars') own.push('flights');
    if (p25 && !emsScreen) own.push('p25');
    if (dmr) own.push('dmr');
    // a ham band's repeaters have a screen of their own, so beside the waterfall its channels come first
    const ham = !!board && HAM_BOARD_IDS.includes(board.id);
    if (ham) own.push('board');
    if (repReachKm !== undefined && !repScreen && (repInBand.length || (mapLoaded && iss?.site))) own.push('repeaters');
    if (band?.mode === 'wfm' && !stScreen) own.push('stations');
    // what HD stations send besides audio, once there is some
    if (hdTraffic || hdWeather) own.push('hd');
    if (board) {
      if (!ham) own.push('board');
      // the history is worth a tab once there are a few minutes of it
      if (boardListened >= SHOW_AFTER_MIN) own.push('activity');
    } else if (chList.length) own.push('channels');
    // a pass overhead is worth a tab on any band, but never opens a panel by itself
    if (own.length && issUp && !own.includes('iss') && !ft8On) own.push('iss');
    return own;
  });
  let chList = $derived(channelList(band?.id, status?.signals ?? []));

  // Bands of channels: tiles, and each minute's channels on air for the Activity tab (`<board id>.history` in the
  // state file, last KEEP_MIN minutes, recorded whenever a side of that band is in the capture, whichever band is open).
  let hamBoards = $derived(HAM_BOARD_IDS.map((id) => hamBoard(id, saved.filter((m) => m.band.id === id))!));
  let board = $derived(boardFor(band?.id) ?? hamBoards.find((b) => b.id === band?.id));
  let boardSides = $derived(board ? sidesIn(board, center - rate * 0.45, center + rate * 0.45) : []);
  let boardLive = $derived(board ? liveOn(board, status?.signals ?? []) : new Map<string, number>());
  const boardHist = new Map<string, Minute[]>([...BOARDS.map((b) => b.id), ...HAM_BOARD_IDS].map((id) => [id, parseHistory(store.getState(`${id}.history`, []), Date.now())]));
  // bumped when a minute ends, so the grid redraws once a minute and not per status
  let boardRev = $state(0);
  let boardListened = $derived.by(() => {
    void boardRev;
    return board ? listened(boardHist.get(board.id)!, Date.now()) : 0;
  });
  let boardAct = $derived.by(() => {
    void boardRev;
    return board ? activity(board, boardHist.get(board.id)!, Date.now()) : { spanMin: 0, rows: [] };
  });
  function recordBoards(signals: { hz: number; snr_db?: number }[]) {
    for (const b of [...BOARDS, ...hamBoards]) {
      const sides = sidesIn(b, center - rate * 0.45, center + rate * 0.45);
      if (!sides.length) continue;
      const hist = boardHist.get(b.id)!;
      if (record(b, hist, Date.now(), sides, liveOn(b, signals).keys())) {
        store.setState(`${b.id}.history`, hist);
        boardRev++;
      }
    }
  }
  let boardSummary = $derived.by(() => {
    const busiest = boardAct.rows.map((r) => ({ key: r.channel.name ?? r.channel.key, sum: r.cells.reduce<number>((a, v) => a + (v ?? 0), 0) })).sort((a, b) => b.sum - a.sum)[0];
    return `Last ${spanText(boardAct.spanMin)}${busiest?.sum ? ` · busiest: ${busiest.key}` : ' · nothing heard'}`;
  });
  let panel = $derived(panelPick && panels.includes(panelPick) ? panelPick : (panels[0] ?? null));
  let chLive = $derived(chList.reduce((n, s) => n + s.channels.filter((c) => c.live).length, 0));
  let chOn = $derived(panel === 'board' ? boardLive.size : chLive);
  let chSummary = $derived(chOn ? `${chOn} on air` : 'Nothing on air right now');
  // the airports round whichever of the two panel maps shows
  let panelAirports = $state.raw<Airport[]>([]);
  let panelAirportsAt = '';
  let panelMap = $derived(panel === 'aircraft' ? planeMap : panel === 'flights' ? flightMap : null);
  $effect(() => {
    if (!panelMap) return;
    const { lat, lon } = panelMap.centre;
    const key = `${lat.toFixed(0)},${lon.toFixed(0)}`;
    if (key === panelAirportsAt) return;
    panelAirportsAt = key;
    // the small fields would fill a map this size
    api.airportsNear(lat, lon).then((a) => (panelAirports = a.filter((x) => x.size !== 'S')));
  });
  let panelPins = $derived(panelMap ? airportPins(panelAirports, panelMap.centre, panelMap.view) : []);
  $effect(() => {
    if (panel !== 'flights') return;
    const load = () => api.airFlights(FLIGHT_LOG_DAYS).then((f) => (flightList = f));
    load();
    const t = setInterval(load, FLIGHT_REFRESH_MS);
    return () => clearInterval(t);
  });
  const PANEL_TITLE: Record<Exclude<PanelId, 'board'>, string> = { numbers: 'Number stations', cw: 'CW', ft8: 'FT8', activity: 'Activity', sondes: 'Weather balloons', acars: 'Aircraft messages', aircraft: 'Aircraft', flights: 'Flights log', stations: 'Stations', hd: 'Traffic and weather', p25: 'EMS', dmr: 'DMR', iss: 'Space station', repeaters: 'Repeaters', channels: 'Channels' };
  const panelTitle = (id: PanelId) => (id === 'board' ? (board?.title ?? 'Channels') : PANEL_TITLE[id]);
  let issHue = $derived(hues[plan.bands.find((b) => b.id === 'iss')?.group ?? ''] ?? hue);
  const panelHue = (id: PanelId) => (id === 'iss' ? issHue : hue);
  let panelSummary = $derived(
    panel === 'numbers' ? numbersSummary(numRows, nowS, numLoaded) : panel === 'cw' ? (cw?.tone ? cwSummary(cw.wpm, cw.pitch_hz) : cwSummary(0, 0)) : panel === 'ft8' ? ft8Summary(status?.ft8?.slots ?? 0, ft8List.length) : panel === 'sondes' ? sondeLine : panel === 'acars' ? acarsSummary(status?.acars ?? null, acarsList.length) : panel === 'aircraft' ? adsbLine : panel === 'flights' ? `${flightList.length} flight${flightList.length === 1 ? '' : 's'} in the last ${FLIGHT_LOG_DAYS} days` : panel === 'stations' ? dialSummary : panel === 'hd' ? (hd?.name ?? '') : panel === 'p25' && p25 ? p25Summary(p25) : panel === 'dmr' && dmr ? dmrSummary(dmr) : panel === 'iss' ? issMapSummary : panel === 'repeaters' ? repSummary : panel === 'channels' || panel === 'board' ? chSummary : panel === 'activity' ? boardSummary : '',
  );

  let wfSummary = $derived(
    `${band?.name ?? 'Tuned'} · ${fmtMHz(vs)} – ${fmtMHz(ve)} MHz` +
      (decoding ? ` · decoding weather balloons on ${status?.decoding_hz.length ?? 0} signal${status?.decoding_hz.length === 1 ? '' : 's'}` : acarsOn ? ' · decoding ACARS' : ft8DialList.length ? ` · decoding ${[...new Set(ft8DialList.map((d) => d.mode.toUpperCase()))].join(' and ')}` : adsbOn ? ' · decoding aircraft across the capture' : band?.decoder ? ` · the ${band.decoder} decoder is not built yet; this is the raw signal` : ''),
  );

  // which pane has the screen; it lets go when the panel changes
  let maxed = $state<{ pane: 'wf' | 'panel'; panel: PanelId } | null>(null);
  let maxPane = $derived(maxed && maxed.panel === panel ? maxed.pane : null);
  function toggleMax(pane: 'wf' | 'panel') {
    if (!panel) return;
    maxed = maxPane === pane ? null : { pane, panel };
  }

  // the panel's share of the width (or height when stacked), dragged at the divider
  let panelShare = $state(store.getState('panel.size', 30));
  let stacked = $state(false);
  // the rows' share of a panel's map split (the Aircraft, Flights log and Space station panels), saved once the divider is let go
  let panelSplit = $state(store.getState('panel.split', 65));
  function setPanelSplit(v: number, save: boolean) {
    if (save) store.setState('panel.split', panelSplit);
    else panelSplit = v;
  }
  function setPanelShare(v: number, save: boolean) {
    if (save) store.setState('panel.size', panelShare);
    else panelShare = v;
  }
  let mainEl: HTMLElement;
  function startDivider(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    grip.setPointerCapture(e.pointerId);
    const r = mainEl.getBoundingClientRect();
    const move = (m: PointerEvent) => {
      const v = stacked ? ((r.bottom - m.clientY) / r.height) * 100 : ((r.right - m.clientX) / r.width) * 100;
      panelShare = Math.round(Math.min(75, Math.max(20, v)));
    };
    const stop = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', stop);
      store.setState('panel.size', panelShare);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', stop);
  }

  // drag, zoom and tune are shown once, until dismissed

  // ── squelch on the signal meter ─────────────────────
  // the mark is the squelch level, and far left turns it off

  function dragSquelch(e: PointerEvent) {
    if (e.button !== 0) return;
    const track = e.currentTarget as HTMLElement;
    track.setPointerCapture(e.pointerId);
    const r = track.getBoundingClientRect();
    const set = (m: PointerEvent) => {
      const db = Math.round(((m.clientX - r.left) / r.width) * METER_DB);
      squelch = db < 1 ? 0 : Math.min(METER_DB, db);
    };
    set(e);
    const stop = () => {
      track.removeEventListener('pointermove', set);
      track.removeEventListener('pointerup', stop);
    };
    track.addEventListener('pointermove', set);
    track.addEventListener('pointerup', stop);
  }
  function squelchKey(e: KeyboardEvent) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') squelch = Math.min(METER_DB, squelch + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') squelch = Math.max(0, squelch - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  $effect.pre(() => applyTheme(theme));
  // the window's own frame wears the chosen look too; with none chosen, or on Omarchy, it is the computer's
  $effect(() => {
    const frame = fromOmarchy(themeFile) || colours === 'auto' ? null : colours;
    if (inApp) getCurrentWindow().setTheme(frame).catch(() => {});
  });
  onMount(() => {
    const follow = () => (dark = systemDark.matches);
    systemDark.addEventListener('change', follow);
    return () => systemDark.removeEventListener('change', follow);
  });

  // ── window ──────────────────────────────────────────

  async function toggleFull() {
    full = !full;
    try {
      if (inApp) await getCurrentWindow().setFullscreen(full);
      else if (full) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // fullscreen is a nicety; the layout change alone still works
    }
  }

  function togglePlay() {
    // the look has the sound off: play means the listener wants it back
    if (looking) return stopLook();
    // while a recording plays, the play button is its
    if (recOwns && play) return void api.playPause(!play.paused);
    // pausing a tower is leaving it: the map and the messages come back
    if (airListen && playing) return stopListening();
    playing = !playing;
    api.setPlaying(playing);
  }

  /** Back to watching planes; the radio goes quiet, since there is nothing to hear while it takes turns. */
  function stopListening() {
    airListen = null;
    playing = false;
    api.setPlaying(false);
  }

  function toggleRecord() {
    setRecording(!rec?.recording);
  }
  async function setRecording(on: boolean) {
    await api.record(on);
    // the engine starts or ends the file on its next pass
    setTimeout(readRecording, 250);
  }
  const RECORDING_CHECK_MS = 2000;
  let recTimer = 0;
  async function readRecording() {
    const was = rec?.recording;
    rec = await api.recording();
    // a busy disk can fail or finish the file long after the click
    clearTimeout(recTimer);
    if (rec.recording) recTimer = window.setTimeout(readRecording, RECORDING_CHECK_MS);
    recAt = Date.now() / 1000 - rec.secs;
    if (was && !rec.recording && rec.file) {
      recEndS = Date.now() / 1000;
      recCopied = false;
      loadRecordings();
    }
  }
  async function loadRecordings() {
    recordingsList = await api.recordings();
  }
  function openRecordings(file: string | null = null) {
    recFocus = file;
    stopLook();
    homeOpen = false;
    bookmarksOpen = false;
    settingsOpen = false;
    guideOpen = false;
    recordingsOpen = true;
    loadRecordings();
  }
  /** Closes the screen; a recording playing pauses where it is, and the live sound comes back. */
  function leaveRecordings() {
    if (recordingsOpen && play && !play.paused) api.playPause(true);
    recordingsOpen = false;
  }
  async function removeRecording(file: string) {
    try {
      await api.deleteRecording(file);
    } catch (e) {
      console.error(e);
    }
    loadRecordings();
  }
  /** Stops the recording and tunes the radio where it was made. */
  function hearLive(hz: number, m: Mode) {
    api.playRecording(null);
    const b = bandAt(plan, hz);
    if (b && b.id !== bandId) pickBand(b);
    tuneSaved(hz, m);
    leaveRecordings();
  }
  const recordingName = (hz: number, m: Mode) => bookmarkNear(named, hz, 1_000)?.name ?? (m === 'wfm' ? stationName(hz) : undefined);
  // when one ends, the next older one plays; none left, the live sound comes back
  $effect(() => {
    if (!play?.done || playedOn === play.file) return;
    playedOn = play.file;
    const next = nextAfter(recordingsList, play.file);
    api.playRecording(next ? next.file : null);
  });
  async function copyRecording() {
    if (!rec?.file) return;
    await copyText(served ? await keepRecording(rec.file) : rec.file);
    recCopied = true;
  }

  function onKey(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    const keyed = railGroups(railPlan).flatMap((g) => g.bands).slice(0, 9);
    if (/^[1-9]$/.test(e.key) && keyed[+e.key - 1]) pickBand(keyed[+e.key - 1]);
    else if (repScreen && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) repStepHold(e.key === 'ArrowRight' ? 1 : -1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === '[') setView(vs - span / 4, ve - span / 4);
    else if (e.key === ']') setView(vs + span / 4, ve + span / 4);
    else if (e.key === '-') zoom(1.5);
    else if (e.key === '=' || e.key === '+') zoom(1 / 1.5);
    else if (e.key === 'f') toggleMax('panel');
    else if (e.key === 't') startTyping();
    else if (e.key === 'h') openYours('home');
    else if (e.key === 'b') openYours('bookmarks');
    else if (e.key === 'r') openYours('recordings');
    else if (e.key === '?') toggleGuide();
    else if (e.key === 'p' && hasPlan) togglePlan();
    else if (e.key === 'F11') toggleFull();
    else if (e.key === 'Escape' && guideOpen) guideOpen = false;
    else if (e.key === 'Escape' && homeOpen) closeYours();
    else if (e.key === 'Escape' && settingsOpen) settingsOpen = false;
    else if (e.key === 'Escape' && bookmarksOpen) bookmarksOpen = false;
    else if (e.key === 'Escape' && recordingsOpen) leaveRecordings();
    else if (e.key === 'Escape' && recOwns) api.playRecording(null);
    else if (e.key === 'Escape' && maxPane) maxed = null;
    // back one step more: from Radio to the band's own screen
    else if (e.key === 'Escape' && view === 'radio' && homeView !== 'radio') showView(homeView);
    else if (e.key === ' ') togglePlay();
    else if (e.key === 's') openYours('settings');
    else if (e.key === 'v') showView(bandViews[(bandViews.indexOf(view) + 1) % bandViews.length]);
    else return;
    e.preventDefault();
  }

  function zoom(k: number) {
    const c = (vs + ve) / 2;
    setView(c - (span * k) / 2, c + (span * k) / 2);
  }

  onMount(() => {
    const unsubs: Promise<() => void>[] = [];
    (async () => {
      setup = await api.setup();
      themeFile = await api.theme();
      const b = await api.bands();
      plan = b.plan;
      bandsPath = b.path;
      bandsError = b.error;
      loadRepeaters();
      await api.start(
        (row) => waterfall?.push(row),
        (s) => {
          if (s.rds && s.mode === 'wfm') {
            const ch = fmChannel(s.tuned_hz);
            const old = rdsHeard.get(ch);
            if (JSON.stringify(old) !== JSON.stringify(s.rds)) rdsHeard = new Map(rdsHeard).set(ch, s.rds);
          }
          // the simulator's stations are not on the air: keep them out of the shared state file
          if (band && (band.id === 'am' || band.id === 'sw') && !s.simulated) {
            const list = heard[band.id] ?? [];
            const grid = { lo: band.low_mhz * 1e6, hi: band.high_mhz * 1e6, ...(band.id === 'am' ? AM_GRID : SW_GRID) };
            const next = noteCarriers(list, s.signals, grid, Date.now());
            if (next !== list) {
              heard = { ...heard, [band.id]: next };
              store.setState('stations', heard);
            }
          }
          if (s.mode === 'wfm' && band?.id === 'fm') {
            const list = heard.fm ?? [];
            const next = noteHeard(list, s.signals, rdsHeard, Date.now());
            if (next !== list) {
              heard = { ...heard, fm: next };
              store.setState('stations', heard);
            }
          }
          persist.update(s.signals.map((d) => d.hz), Date.now());
          if (s.hd_images) hdImages = s.hd_images;
          if (!s.hd) hdImages = [];
          if (s.hd?.digital) hdAudioAt = Date.now();
          recordBoards(s.signals);
          const demo = !!s.place;
          if (demo && !status?.place) startDemo();
          // a dongle was plugged in: nothing made up may stay on the page
          else if (!demo && status?.place) window.location.reload();
          status = s;
          if (s.look?.line && s.look.line.seq !== emsLines[0]?.seq) {
            emsLines = addLine(emsLines, s.look.line);
            emsLineAt = Date.now() / 1000;
          }
        },
      );
      // a radio somebody already tuned stays where it is
      const first = plan.bands.find((x) => x.id === (demoPlace ? DEMO_BAND : 'fm')) ?? plan.bands[0];
      if (first && !joined) {
        pickBand(first);
        openedOnFm = first.id === 'fm';
      }
      joined = true;
      loadIss();
      unsubs.push(api.onIss(loadIss));
      unsubs.push(api.onTheme((t) => (themeFile = t)));
      unsubs.push(
        api.onBands(applyBands),
      );
      unsubs.push(
        api.onSettings(applySettings),
      );
      unsubs.push(
        api.onSchedule(applySchedule),
      );
      unsubs.push(
        api.onRepeaters(loadRepeaters),
      );
    })();
    // Drives the header clocks and keeps the pass list current.
    const tick = setInterval(() => {
      nowS = Date.now() / 1000;
      runPlans();
    }, 1000);
    const reload = setInterval(loadIss, 5 * 60_000);
    return () => {
      clearInterval(tick);
      clearInterval(reload);
      unsubs.forEach((u) => u.then((f) => f()));
    };
  });

  $effect(() => {
    api.setVolume(looking ? 0 : volume);
  });
  $effect(() => {
    api.setSquelch(squelch > 0 ? squelch : null);
    if (!api.following() && squelch !== (store.getSettings().squelch ?? DEFAULT_SQUELCH)) store.setSetting('squelch', squelch);
  });
  $effect(() => {
    api.setGain(gain === 'auto' ? null : +gain);
  });
  $effect(() => {
    api.setPpm(ppm);
    if (api.following()) return;
    if (ppmByHand) store.setSetting('crystal_ppm', ppm);
    else store.setState('ppm.measured', ppm);
  });
  $effect(() => {
    const m = status?.crystal ? Math.round(status.crystal.ppm) : null;
    if (!ppmByHand && m !== null && Math.abs(m) <= MAX_PPM && m !== ppm) ppm = m;
  });
  function setPpmByHand(v: string) {
    ppmByHand = v.trim() !== '' && Number.isFinite(+v);
    if (!ppmByHand) store.setSetting('crystal_ppm', null);
    if (ppmByHand) ppm = Math.max(-MAX_PPM, Math.min(MAX_PPM, Math.round(+v)));
  }
</script>

<svelte:window onkeydown={onKey} />

<!-- the tuned FM station's now-playing card, opened under its row in the Stations list -->
{#snippet nowCard()}
  <NowPlaying
    {hd}
    {rds}
    sidebands={!!status?.hd_sidebands}
    program={hdProgram}
    audio={hdAudio}
    picture={hdPicture}
    quality={hd?.synced && hd.mer_db !== null ? ((hd.mer_db - HD_MER_DB[0]) / (HD_MER_DB[1] - HD_MER_DB[0])) * 100 : 0}
    extras={[...(hdTraffic ? ['Traffic'] : []), ...(hdWeather ? ['Radar'] : [])]}
    onProgram={setHdProgram}
    onExtras={() => {
      if (stScreen) showView('radio');
      panelPick = 'hd';
    }}
  />
{/snippet}

<div class="app" class:lost={lost !== null} style:--accent={hue} style:--hue={hue} style:--ramp={ramp}>
  {#if !full}
    <BandRail plan={railPlan} current={railId(railPlan, bandId)} {yours} onYours={(y) => openYours(y)} onUnheard={() => openSettings('display')} recordingCount={recordingsList.length} bookmarkCount={saved.filter((m) => bookmarkPlan.bands.some((b) => b.id === m.band.id)).length} {outside} open={railOpen} onPick={pickBand} onToggle={toggleRail} {hues} marks={railMarks} problem={!!(status?.error || bandsError || fileError)} needs={(b) => antennaMissing(b, antenna)} {unheard} />
  {/if}

  <div class="right">
    <!-- One row, each part in a fixed place: the screen and its views, what is going on (the only part that stretches),
         then the frequency, play and record, the levels and the time, laid out from the right edge. -->
    <header>
      <div class="screen">
        {#if yours}
        <h1 class="sname" title={YOURS[yours][1]}>{YOURS[yours][0]}</h1>
        <button class="back" onclick={closeYours} title="Esc"><Icon name="arrowRight" size={14} />Back to {(looking ? lookFrom : railBand?.name) ?? 'the radio'}</button>
        {:else if railBand}
        <h1 class="sname" title={bandBlurb(railBand)}>{railBand.name}</h1>
        <div class="views" role="tablist" aria-label="Views of {railBand.name}">
          {#each bandViews as v (v)}
            {@const on = !guideOpen && view === v}
            <button role="tab" aria-selected={on} class:on onclick={() => showView(v)} title={(v === 'rep' || v === 'fm' || v === 'am' || v === 'ft8') && !iss?.site ? 'Needs where you are: opens Settings' : `${VIEW_TAB[v].tip} (v${v === homeView && view === 'radio' && homeView !== 'radio' && !guideOpen ? ', or Esc' : ''})`}>
              <Icon name={VIEW_TAB[v].icon} size={14} />{VIEW_TAB[v].name}
              {#if v === 'ft8' && ft8List.length}<span class="n fig">{ft8List.length}</span>{/if}
            </button>
          {/each}
          {#if guideDoc}
            <button role="tab" aria-selected={guideOpen} class:on={guideOpen} onclick={() => (guideOpen = true)} title="What this band is for, what you hear, the rules, what to try first (?)">
              <Icon name="book" size={14} />About
            </button>
          {/if}
        </div>
        {/if}
      </div>
      <div class="now" class:spare={nowSpare && !typing} title={p25?.scan ? 'The radio hops across the whole band; every carrier that stays on is tested for P25 frames. Click a frequency to stop and tune by hand.' : typing ? undefined : [now.title, now.sub].filter(Boolean).join(' · ')}>
        <span class="title copy">{typing ? 'Type a frequency' : now.title}</span>
        {#if typing}
          <span class="sub"><Icon name="arrowRight" size={13} />
            {#if typedRead.problem}<span class="no">{typedRead.problem}</span>
            {:else}<span>{typedRead.hz === undefined ? '' : `${typedBand ? `${typedBand.name}, ${MODE_NAMES[typedMode!]}` : 'Outside every band'} · `}Enter tunes · Esc keeps {sayMHz(shownHz)}</span>{/if}
          </span>
        {:else if now.sub}
          <span class="sub copy"><Icon name={nowGlyph} size={13} /><span>{now.sub}</span></span>
        {/if}
      </div>
      <div class="deck">
        <div class="freq">
          {#if typing}
            <input class="digits fig edit" type="text" inputmode="decimal" bind:value={typed} placeholder={sayMHz(shownHz)} style:width="{Math.min(10, Math.max(typed.length, sayMHz(shownHz).length) + 1)}ch" use:focusNow onkeydown={typedKey} onblur={() => (typing = false)} aria-label="Frequency in MHz" spellcheck="false" />
            <span class="unit fig">MHz</span>
          {:else}
            <button class="digits fig" onclick={startTyping} title={airWatching ? 'Where the radio is now; it takes turns between planes and messages. Click to type a frequency (t)' : 'Type a frequency (t); Enter alone shows this one on the waterfall'}>{sayMHz(shownHz)}</button>
            <span class="unit fig">MHz</span>
            <button class="keep" class:on={tunedMark} aria-pressed={!!tunedMark} disabled={!tunedMark && !bandAt(plan, tuned)} onclick={toggleBookmark} aria-label={tunedMark ? 'Remove this bookmark' : 'Bookmark this frequency'} title={tunedMark ? 'Remove this bookmark' : 'Bookmark this frequency (b lists them all)'}><Icon name="bookmark" size={14} filled={!!tunedMark} /></button>
            {#if outside}<span class="under warn">outside {band?.name}</span>
            {:else if antennaNeed}<button class="under warn" onclick={() => openSettings('radio')} title="Settings → Radio">needs {antennaNeed === 'hf' ? 'an HF antenna' : 'a VHF/UHF antenna'}</button>{/if}
          {/if}
        </div>
        <button class="play" class:on={barPlay ? !barPlay.paused : playing && !airWatching} disabled={airWatching && !barPlay} onclick={togglePlay} aria-label={barPlay ? (barPlay.paused ? 'Play' : 'Pause') : airListen && playing ? 'Stop listening' : playing ? 'Pause' : 'Play'} title={barPlay ? `${barPlay.paused ? 'Play' : 'Pause'} the recording (space)` : airWatching ? 'Pick a plane on the map and press Listen on its card' : airListen && playing ? 'Stop listening: the map comes back (space)' : `${playing ? 'Pause' : 'Play'} (space)`}>
          <Icon name={barPlay ? (barPlay.paused ? 'play' : 'pause') : airListen && playing ? 'stop' : playing && !airWatching ? 'pause' : 'play'} size={20} />
        </button>
        <div class="recs">
          <button class="rec fig" class:on={recLit} disabled={airWatching && !rec?.recording} onclick={toggleRecord} aria-label={rec?.recording ? 'Stop recording' : 'Record'} title={rec?.recording ? 'Stop recording' : airWatching ? 'Nothing to record: the radio is watching planes' : 'Record what you hear to a file'}>
            <Icon name="record" size={18} />{rec?.recording ? clockLength(Math.max(0, nowS - recAt)) : 'Rec'}
          </button>
          {#if !rec?.recording && !rec?.error && rec?.file && nowS - recEndS < SAVED_FOR_S}
            <span class="under">
              {#if !inApp}
                <a class="rec-file" href={recordingUrl(rec.file)} download aria-label="Download the recording" title="Download the recording"><Icon name="folder" size={13} /></a>
              {:else}
                <button class="rec-file" onclick={copyRecording} aria-label="Copy where the recording was saved" title={recCopied ? 'Copied the file\'s path' : served ? 'Keep a copy on this computer, and copy its path' : 'Copy the file\'s path'}>
                  <Icon name="folder" size={13} />
                </button>
              {/if}
              <button class="rec-note fig" onclick={() => openRecordings(rec!.file)} title="Open the recordings list on this one (R)">{recCopied ? 'Copied' : 'Saved'} {clockLength(rec.secs)}</button>
            </span>
          {/if}
        </div>
        <div class="levels">
          <label class="ctl" title="Volume">
            <Icon name="speaker" size={17} />
            <input type="range" min="0" max="1.5" step="0.05" bind:value={volume} aria-label="Volume" style:--at="{(volume / 1.5) * 100}%" />
          </label>
          <div class="ctl">
            <Icon name={squelch > 0 ? 'mute' : 'speaker'} size={17} />
            <div
              class="track"
              role="slider"
              tabindex="0"
              aria-label="Mute line (squelch)"
              aria-valuemin={0}
              aria-valuemax={METER_DB}
              aria-valuenow={squelch}
              aria-valuetext={squelch > 0 ? `${squelch} dB` : 'Off'}
              title="{squelch > 0 ? `Mute below the mark: ${squelch} dB.` : 'Never muted.'} The bar is the signal. Drag the mark: the sound stays off while the signal is left of it (radio calls this the squelch). Far left never mutes."
              onpointerdown={dragSquelch}
              onkeydown={squelchKey}
            >
              <div class="fillclip"><div class="fill" class:muted style:transform="translateX({meter - 100}%)"></div></div>
              <span class="sq-mark" class:off={squelch === 0} style:left="{(squelch / METER_DB) * 100}%"></span>
            </div>
          </div>
        </div>
        <div class="clocks fig" title="Local time and UTC: {localTime(nowS)} · {utcTime(nowS)} UTC">
          <span>{shortTime(nowS)}</span>
          <span>{utcTime(nowS).slice(0, 5)} <small>UTC</small></span>
        </div>
        <button class="iconbtn" onclick={toggleFull} title={full ? 'Exit full screen (F11)' : 'Full screen (F11)'} aria-label={full ? 'Exit full screen' : 'Full screen'}>
          <Icon name={full ? 'shrink' : 'expand'} size={18} />
        </button>
      </div>
    </header>

    <!-- notices: a thin row only while there is one -->
      <div class="chips">
        {#each due as r (r.key)}
          <span class="chip warn remind">
            <button onclick={() => followReminder(r)} title="Tune {fmtMHz(r.slot.mhz * 1e6)} MHz {MODE_NAMES[r.slot.mode]}"><Icon name="clock" size={13} />{r.slot.name || 'Time to tune in'} · {r.phase === 'now' ? 'starting now' : when(r.start, new Date(nowS * 1000))} · Tune</button>
            <button onclick={() => (dismissed = new Set(dismissed).add(r.key))} aria-label="Dismiss" title="Dismiss">×</button>
          </span>
        {/each}
        {#if shipNotice}
          {@const c = shipNotice}
          <span class="chip warn remind">
            <button onclick={seeShips} title={shipsLive ? 'Open Ships' : 'Worked out when Squelch last heard the ships. Tunes Marine and opens Ships'}><Icon name="ship" size={13} />{shipName({ ...c.ship, listed: noticeListed[c.ship.mmsi] })} · {noticeWord(c, shipsLive, nowS * 1000)}</button>
            <button onclick={() => (comingHidden = new Map(comingHidden).set(c.ship.mmsi, Date.now()))} aria-label="Dismiss" title="Dismiss">×</button>
          </span>
        {/if}
        {#if link?.needsClick && lost === null}<button class="chip warn" onclick={wakeSound}><Icon name="speaker" size={13} />Click for sound</button>{/if}
        {#if link?.notice}<button class="chip err" onclick={dismissNotice} title="Dismiss">{link.notice}</button>{/if}
        {#if link?.radio && lost === null}
          {@const say = link.weak ? `${link.radio.name} · weak link, ${link.behind.toFixed(1)} s behind` : (tunedSay ?? (link.older ? `${link.radio.name} · older Squelch` : `${link.radio.name} · ${link.radio.listeners.length} listening`))}
          {@const behind = link.weak ? ['The network is slow or drops out, so the sound is held back to keep it whole.'] : link.behind ? [`The sound is ${link.behind.toFixed(1)} s behind the radio.`] : []}
          {@const old = link.older ? [`${link.radio.name} runs an older Squelch, so some screens stay empty. Update it there.`] : []}
          {@const who = [...old, 'Everyone here hears the same thing; whoever tunes last wins.', ...behind, ...link.radio.listeners].join('\n')}
          {#if inApp}
            <button class="chip" class:warn={link.weak || link.older} onclick={showRadios} title={`${who}\n\nClick to use another radio.`}><Icon name="users" size={13} />{say}</button>
          {:else}
            <span class="chip" class:warn={link.weak} title={who}><Icon name="users" size={13} />{say}</span>
          {/if}
        {/if}
        {#if link?.radio && lost !== null}<span class="chip warn"><Icon name="search" size={13} />{link.radio.name} · looking for it</span>{/if}
        {#if status?.place}<span class="chip warn" title="No dongle: everything shown is made up.">Demo · {status.place.name}</span>
        {:else if status?.simulated}<span class="chip warn" title={status.device}>Simulated receiver</span>{/if}
        {#if (status?.error && !noDongle) || bandsError || fileError}<button class="chip err" onclick={() => openYours('settings', true)} title={status?.error ?? bandsError ?? fileError ?? ''}>Problem · details</button>{/if}
        {#if rec?.error}<span class="chip err copy" title={rec.error}>Not recording: {rec.error}</span>{/if}
      </div>

    {#if lost !== null}
      <div class="planbar lostbar" role="alert">
        <b>{link?.radio?.name ?? 'The radio'} stopped answering</b>
        <span class="dim">No sound since {localTime(lost / 1000)}. Looking for it.</span>
        {#if inApp}<button class="chip" onclick={showRadios}>Use another radio</button>{/if}
      </div>
    {/if}

    {#if planNow}
      <div class="planbar">
        <b>{planNow.name || fmtMHz(planNow.hz)}</b>
        <span class="fig">{fmtMHz(planNow.hz)} MHz</span>
        <span class="fig">{Math.floor(Math.max(0, planNow.endS - nowS) / 60)}:{String(Math.floor(Math.max(0, planNow.endS - nowS)) % 60).padStart(2, '0')} left</span>
        {#if planNow.recording}<span>recording</span>{/if}
        {#if planNow.back}<span class="dim">{planNow.back}</span>{/if}
        <span class="planacts">
          {#if planNow.back}<button onclick={stayAfterPlan}>Stay here after</button>{/if}
          <button onclick={() => (onPlan ? endPlan() : api.planEnd())}>End now</button>
        </span>
      </div>
    {/if}

    <!-- one waterfall: in the Spectrum pane, or in the Airplanes screen while it listens to a tower -->
    {#snippet wfView()}
      <Waterfall
        bind:this={waterfall}
        vs={airWatching ? airVs : wfMini ? miniMid - miniHalf : vs}
        ve={airWatching ? airVe : wfMini ? miniMid + miniHalf : ve}
        {rate}
        {stops}
        {tuned}
        bandwidth={BANDWIDTH[mode]}
        specH={maxPane === 'panel' || airWatching || wfMini ? STRIP_SPEC_H : fit.spec}
        colors={wfColors}
        onTune={(hz, pxHz) => tuneClick(snapTune(hz, status?.signals ?? [], named, pxHz, mode, band?.id))}
        onView={(a, b) => {
          if (airWatching || wfMini) return;
          cancelAnimationFrame(slideFrame);
          setView(a, b);
        }}
        bandId={band?.id}
        band={band ? { lo: band.low_mhz * 1e6, hi: band.high_mhz * 1e6, name: band.name } : undefined}
        axis={!wfMini}
        covered={bookmarksOpen || recordingsOpen || homeOpen || guideOpen || settingsOpen}
      />
    {/snippet}
    <main bind:this={mainEl} bind:clientWidth={null, (w) => (stacked = (w ?? 0) < 1000)} class:stacked class:has-panel={panel} class:max-wf={maxPane === 'wf'} class:max-panel={maxPane === 'panel'} style:--share="{panelShare}%">
      <Pane title="Spectrum" summary={wfSummary} maxed={maxPane === 'wf'} onMax={panel ? () => toggleMax('wf') : undefined}>
        {#snippet tools()}
          {#if steadyCount || showSteady}
            <button class:on={!showSteady} onclick={() => (showSteady = !showSteady)} title="Narrow carriers that never switch off are usually interference from nearby electronics">
              {showSteady ? 'Hide steady carriers' : `${steadyCount} steady hidden`}
            </button>
          {/if}
          <button onclick={() => zoom(1.5)} aria-label="Zoom out" title="Zoom out (-)">−</button>
          <button onclick={() => zoom(1 / 1.5)} aria-label="Zoom in" title="Zoom in (+)">+</button>
          <button onclick={() => setView((vs + ve) / 2 - maxSpan / 2, (vs + ve) / 2 + maxSpan / 2)} title="Show as much of the band as fits">Widest</button>
        {/snippet}
        <div class="box" class:panning class:strip={maxPane === 'panel'} bind:clientWidth={boxW} bind:clientHeight={boxH}>
          {#if hasStrip && band && maxPane !== 'panel'}
            <BandStrip
              lo={band.low_mhz * 1e6}
              hi={band.high_mhz * 1e6}
              {vs}
              {ve}
              {tuned}
              ticks={stripMarks}
              {hue}
              onTune={tuneCentered}
              onView={(a, b) => {
                cancelAnimationFrame(slideFrame);
                setView(a, b);
              }}
              onGlide={slideView}
            />
          {/if}
          {#if hasPlan && band && maxPane !== 'panel'}
            <BandPlanRuler bandId={band.id} {vs} {ve} open={planOpen} onToggle={togglePlan} onTune={tuneCentered} />
          {/if}
          {#if emsLook && maxPane !== 'panel'}
            <EmsStrip ranges={emsLook} lines={emsLines} looking={!!status?.look?.looking} agoS={emsLineAt === null ? null : Math.max(0, nowS - emsLineAt)} {vs} {ve} {tuned} scan={p25?.scan ?? null} tried={p25?.tried ?? []} palette={stripPalette} {hue} onTune={tuneCentered} />
          {/if}
          {#if maxPane !== 'panel'}
            <div class="lane l{fit.level}" style:height="{fit.lane}px">
              {#each dots as d}
                <button class="dot {d.cls}" style:left="{d.x}px" title={d.title} aria-label={d.title} onclick={() => tuneSnapped(d.hz)}></button>
              {/each}
              {#each fit.level < LANES.length - 1 ? cards : [] as c (c.at)}
                <span class="stem" class:sel={c.selected} style:left="{c.x}px"></span>
                <button class="card" class:sel={c.selected} class:hdon={c.selected && hdProgram !== null} class:quiet={c.item.quiet} class:typed={c.type} style:left="{cardLeft(c.x, c.w)}px" style:width="{c.w}px" title="{fmtMHz(c.at)} MHz · {c.item.title} · {c.item.sub}" onclick={() => tuneSnapped(c.item.hz)}>
                  <span class="line">
                    {#if c.mark}<span class="kept"><Icon name="bookmark" size={10} filled /></span>{/if}
                    <span class="ttl">{c.item.title}</span>
                    {#if c.selected && mode === 'wfm' && (hd || status?.hd_sidebands || hdProgram !== null)}
                        <span class="hdchip" class:on={hdProgram !== null} role="switch" aria-checked={hdProgram !== null} tabindex="0" title="This station also broadcasts digitally (HD Radio). Click to cycle through its programs and back to analog." onclick={toggleHd} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && toggleHd(e)}>{hdProgram === null ? 'HD' : hdLabel(hdProgram)}</span>
                      {/if}
                    {#if !c.item.quiet}<span class="bar"><Level pct={c.meter} width="14px" height="3px" /></span>{/if}
                  </span>
                  {#if c.type}<span class="kind">{c.type}</span>{/if}
                </button>
              {/each}
            </div>
          {/if}
          <div class="wf">
            {#if !planesScreen && !emsScreen && !wfMini}{@render wfView()}{/if}
          </div>
        </div>
      </Pane>

      {#if panel}
        <button class="divider" aria-label="Resize the panel" title="Drag to give the panel or the waterfall more room" onpointerdown={startDivider}></button>
        <Pane title={panelTitle(panel)} summary={panelSummary} accent={panelHue(panel)} maxed={maxPane === 'panel'} mini={maxPane === 'wf'} onMax={() => toggleMax(maxPane === 'wf' ? 'wf' : 'panel')}>
          {#snippet tabs()}
            {#each panels.filter((p) => p !== panel) as p (p)}
              <button class="ptab" style:--c={panelHue(p)} onclick={() => (panelPick = p)} title="Also relevant now: show {panelTitle(p)}">
                {panelTitle(p)}{#if p === 'iss' && issUp}<b> • now</b>{/if}
              </button>
            {/each}
            {#if panel === 'repeaters'}
              <button class="maploc" onclick={changeLocation} title="Change your location in Settings">
                <Icon name="pin" size={12} /><span>{exact ? (whereabouts?.from === 'ship' ? 'Your ship' : 'By the planes') : location || 'Set location'}</span>
              </button>
            {/if}
          {/snippet}
          {#if panel === 'sondes'}
            <div class="pbody wrap">
              {#each sondes as o (o.hz)}
                {@const drift = sondeDrift(o)}
                <button class="item balloon" class:sel={Math.abs(o.hz - tuned) < 10_000} onclick={() => tuneClick(o.hz)}>
                  <span class="name">{sondeName(o)}</span>
                  <span class="big">{sondeSummary(o)}</span>
                  {#if drift}<span class="dim">{drift}</span>{/if}
                  {#if o.lat !== null && o.lon !== null}<span class="fig dim">{o.lat.toFixed(4)}, {o.lon.toFixed(4)}</span>{/if}
                  <span class="fig dim">{fmtMHz(o.hz)} MHz{o.time ? ` · ${o.time} UTC` : ''} · {ago(o.age_s)}</span>
                </button>
              {:else}
                <p class="empty">None decoded yet. Each narrow signal in view gets about 20 seconds of listening.</p>
                <p class="empty">Weather services launch around {launchTimes} your time. A balloon flies for about two hours and can be heard a few hundred {unit.farName()} away; an antenna outdoors helps.</p>
              {/each}
            </div>
          {:else if panel === 'cw'}
            <div class="pbody"><CwPanel {cw} /></div>
          {:else if panel === 'ft8'}
            <div class="pbody ft8"><Ft8List list={ft8Shown} squares={ft8Squares} site={iss?.site ?? null} picked={ft8Filter && 'call' in ft8Filter ? ft8Filter.call : null} onCall={ft8Call} show={ft8Show} onShow={(v) => (ft8Show = v)} /></div>
          {:else if panel === 'acars'}
            <div class="pbody acars">
              {#if acarsList.length}<input class="in airfind" bind:value={acarsQuery} placeholder="Find a flight, aircraft or word" aria-label="Find a message" />{/if}
              {#each acarsShown as m (m.at_ms + ':' + m.id)}
                {@const at = acarsPosition(m)}
                <div class="item msg copy">
                  <span class="mhead">
                    <span class="name">{acarsWho(m)}</span>
                    {#if m.flight && m.registration}<span class="dim">{m.registration}</span>{/if}
                    <span class="dim" title="Message label {m.label}">{labelName(m.label) || m.label}</span>
                    <span class="fig dim when">{acarsDay(m.at_ms)}{acarsTime(m.at_ms)} · {fmtMHz(m.hz)} MHz</span>
                  </span>
                  {#if at}<span class="fig dim">{at.lat.toFixed(3)}, {at.lon.toFixed(3)}</span>{/if}
                  {#if m.text}<span class="mono mtext">{m.text}{m.more ? ' …' : ''}</span>{/if}
                </div>
              {:else}
                <p class="empty">{#if acarsList.length}Nothing matches.{:else}None decoded yet. Every US ACARS channel in the capture is decoded all the time; aircraft on the ground or climbing out nearby send the most.{/if}</p>
              {/each}
            </div>
          {:else if panel === 'aircraft'}
            <MapSplit share={panelSplit} onShare={setPanelSplit} inset={10}>
              {#snippet map()}{#if planeMap}
                <div class="mapbox">
                  <AircraftMap planes={planeMap.planes} centre={planeMap.centre} fit={planeMap.view} site={planeSite} ship={aboard} tracks={planeTracks} airports={panelPins} selected={planePick} onpick={pickPlane} />
                  <span class="maplabel">{planesFrom || aboard ? 'Arrows point along the track; faded: no position for 30 s' : 'Set your location to see distances'}</span>
                </div>
              {/if}{/snippet}
              {#snippet rows()}<div class="list" bind:this={planeList}>
                {#each pickedFirst(planeRows, planePick) as r (r.a.icao)}
                  <button class="reprow" class:sel={planePick === r.a.icao} class:alarm={isAlarm(r.a)} onclick={() => pickPlane(r.a.icao)}>
                    <span class="name">{r.name}</span>
                    <span class="dim town">{r.a.emergency ?? aircraftLine(r.a)}</span>
                    {#if r.km !== null}<span class="fig">{unit.far(r.km)}</span>{/if}
                    <span class="fig dim">{ago(r.a.age_s)}</span>
                  </button>
                  {#if planePick === r.a.icao}
                    <dl class="facts copy">
                      {#each aircraftFacts(r.a) as f (f.label)}
                        <dt>{f.label}</dt>
                        <dd class:fig={f.label === 'Address' || f.label === 'Squawk' || f.label === 'Position'}>{f.value}</dd>
                      {/each}
                    </dl>
                    {#each pickedMessages as m (m.at_ms + ':' + m.id)}
                      <div class="item msg copy">
                        <span class="mhead"><span class="dim">{labelName(m.label) || m.label}</span><span class="fig dim when">{acarsDay(m.at_ms)}{acarsTime(m.at_ms)}</span></span>
                        {#if m.text}<span class="mono mtext">{m.text}</span>{/if}
                      </div>
                    {/each}
                  {/if}
                {:else}
                  <p class="empty">None heard yet. Aircraft broadcast every second or so; a line of sight to the sky matters most, and an antenna outdoors reaches a few hundred {unit.farName()}.</p>
                  {#if !planesFrom && !aboard}<p class="empty">Set your location in Settings (S) to see how far each one is.</p>{/if}
                {/each}
              </div>{/snippet}
            </MapSplit>
          {:else if panel === 'flights'}
            <MapSplit share={panelSplit} onShare={setPanelSplit} inset={10}>
              {#snippet map()}{#if flightMap}
                <div class="mapbox">
                  <AircraftMap planes={[]} centre={flightMap.centre} fit={flightMap.view} site={iss?.site ?? null} tracks={flightPath} airports={panelPins} selected={flightPick?.icao ?? null} />
                  <span class="maplabel">{flightPick ? flightName(flightPick) : ''}: where it was heard</span>
                </div>
              {/if}{/snippet}
              {#snippet rows()}<div class="list">
                {#if flightList.length}<input class="in airfind" bind:value={flightQuery} placeholder="Find a flight, aircraft, type or country" aria-label="Find a flight" />{/if}
                {#each flightShown as d (d.day)}
                  <p class="airday">{d.day}</p>
                  {#each d.flights as f (f.icao + f.first_ms)}
                    <button class="reprow" class:sel={flightPick?.icao === f.icao && flightPick?.first_ms === f.first_ms} class:alarm={!!f.emergency} onclick={() => pickFlight(f)} title="Address {f.icao}{f.country ? ` · ${f.country}` : ''}{f.squawk ? ` · squawk ${f.squawk}` : ''}">
                      <span class="name">{flightName(f)}</span>
                      <span class="dim town">{flightLine(f)}</span>
                      <span class="fig dim">{acarsTime(f.first_ms).slice(0, 5)}–{acarsTime(f.last_ms).slice(0, 5)}</span>
                    </button>
                  {/each}
                {:else}
                  <p class="empty">{flightList.length ? 'Nothing matches.' : 'Nothing logged yet. Every aircraft heard stays here, with its track, across runs.'}</p>
                {/each}
              </div>{/snippet}
            </MapSplit>
          {:else if panel === 'stations'}
            <div class="stationsbody">
              <StationList rows={dial} {hue} {tuned} {vs} {ve} meterDb={METER_DB} onTune={tuneCentered} now={nowCard} />
              {#if !fmNearby.length}
                <button class="dialhint" onclick={changeLocation}>Set your location to list every station near you</button>
              {/if}
            </div>
          {:else if panel === 'hd'}
            <div class="pbody hdbody">
              {#if hdTraffic}
                <div class="col">
                  <h2>Traffic</h2>
                  <div class="hdgrid">
                    {#each hdTraffic as t}
                      {#if t}<img src={t} alt="" />{:else}<span></span>{/if}
                    {/each}
                  </div>
                </div>
              {/if}
              {#if hdWeather}
                <div class="col">
                  <h2>Weather radar</h2>
                  <img class="hdpic" src={hdWeather.data_url} alt="Weather radar" />
                </div>
              {/if}
            </div>
          {:else if panel === 'p25' && p25}
            <div class="pbody wrap">
              <div class="col">
                <div class="item">
                  <span class="name">{p25Site(p25) ?? (p25.state === 'searching' ? 'Looking for a control channel near this frequency…' : 'Reading the site…')}</span>
                  {#if p25.control_hz !== null}<span class="fig dim">control {fmtMHz(p25.control_hz)} MHz · {p25.messages_per_sec.toFixed(0)} messages/s{p25.ppm !== null ? ` · dongle ${p25.ppm.toFixed(0)} ppm` : ''}</span>{/if}
                  {#if p25.voice_error}<span class="dim">{p25.voice_error}</span>{/if}
                  <span class="dim">Plays unencrypted Phase 1 calls as the site assigns them, one at a time.</span>
                </div>
              </div>
              <div class="col">
                <Talkgroups {p25} {picks} rows={tgRows} {fold} onHold={holdGroup} onSkip={skipGroup} />
              </div>
            </div>
          {:else if panel === 'dmr' && dmr}
            <div class="pbody">
              <DmrPanel {dmr} onFm={() => tuneSaved(tuned, 'nfm')} />
            </div>
          {:else if panel === 'numbers'}
            <NumberStations events={numEvents} loaded={numLoaded} fetchedAt={numFetchedAt} now={nowS} site={iss?.site ?? null} {slots} recordingId={onPlan?.slot.id ?? null} tunedHz={tuned} share={panelSplit} onShare={setPanelSplit} onTune={tuneSaved} onSlots={setSlots} onStopRecording={endPlan} onLink={api.openLink} />
          {:else if panel === 'iss'}
            <MapSplit share={panelSplit} onShare={setPanelSplit} inset={10}>
              {#snippet map()}<div class="mapbox">
                <IssMap track={issTrack} now={nowS} site={skyAt ?? iss?.site ?? null} local={issLocal} pass={issHover} />
                {#if issHover}<span class="mapcap">{issHover === issUp ? 'Overhead now' : `${dayLabel(issHover.rise, nowS)} ${clock(issHover.rise)}`} · {Math.round(issHover.max_elevation)}° high</span>{/if}
                <span class="maplabel" class:warn={freshness(issAge) === 'aging'} class:err={freshness(issAge) === 'stale' || freshness(issAge) === 'none'}>{ageLabel(issAge)}</span>
              </div>
              {/snippet}{#snippet rows()}<div class="list passes">
                {#if !skyAt && home?.bad_location}<p class="empty err">Your location in Settings is not a US ZIP code, state or “lat, lon”.</p>{/if}
                {#if skyAt}<p class="empty">{whereabouts?.from === 'ship' ? 'Times for where your ship is.' : 'Times for where the planes you heard are.'}</p>{:else if iss?.approximate}<p class="empty">Times are for the middle of the state: within a minute nearby, a few minutes off in a far corner of a big state. A ZIP code is closer.</p>{/if}
                {#if issNote || freshness(issAge) !== 'fresh'}<p class="empty" class:warn={freshness(issAge) === 'aging'} class:err={freshness(issAge) === 'stale'}>{issNote || `${ageLabel(issAge)}.`}</p>{/if}
                {#if !location && !skyAt}
                  <p class="empty">Set your location in Settings (S) to see when the station passes over.</p>
                {:else}
                  {#each issNext as p (p.rise)}
                    {@const now = p === issUp}
                    {@const colour = passColour(p.max_elevation)}
                    {@const booked = bookingOf(slots, p)}
                    {@const recNow = !!booked && onPlan?.slot.id === booked.id}
                    {@const w = (booked && slotWindow(booked)) || passWindow(p, issAge)}
                    {@const a = (Math.PI * Math.min(90, p.max_elevation)) / 180}
                    <div class="item pass" class:sel={now} role="button" tabindex="0" title={`${passWhy(p.max_elevation)} ${Math.round((p.set - p.rise) / 60)} min above the horizon, rises ${compass(p.rise_az)}, sets ${compass(p.set_az)}.`} onmouseenter={() => (issHover = p)} onmouseleave={() => (issHover = null)} onfocus={() => (issHover = p)} onblur={() => (issHover = null)}>
                      <span class="name">{now ? 'Overhead now' : `${dayLabel(p.rise, nowS)} ${clock(p.rise)}`} <small>– {clock(p.set)}</small></span>
                      <span class="arcline">
                        <!-- how high it climbs, as the angle from where you stand: you on the ground at the left, a line to the station at its peak, the angle marked at your feet (issue #41; before 2026-11-06 an arc filled to the peak, which read as a progress ring) -->
                        <svg class="arc" viewBox="0 0 48 30" aria-hidden="true">
                          <path d="M2 27h44" stroke="var(--muted)" />
                          <path d="M16 27A9 9 0 0 0 {7 + 9 * Math.cos(a)} {27 - 9 * Math.sin(a)}" stroke="var(--fg-dim)" />
                          <path d="M7 27L{7 + 26 * Math.cos(a)} {27 - 26 * Math.sin(a)}" stroke={colour} stroke-width="1.5" />
                          <circle cx={7 + 26 * Math.cos(a)} cy={27 - 26 * Math.sin(a)} r="3" fill={colour} stroke="none" />
                          <circle cx="7" cy="27" r="2" fill="var(--fg-bright)" stroke="none" />
                        </svg>
                        <span class="big" style:color={colour}>{passWord(p.max_elevation)}</span>
                        <small class="fig">{Math.round(p.max_elevation)}°</small>
                      </span>
                      <!-- one click books a recording of the pass; the slot lives in schedule.toml like any other -->
                      <button class="pill" class:set={!!booked} class:now={recNow} title={booked ? (recNow ? `Recording ${VOICE_MHZ} MHz until ${clock(w.end)}. Click to stop and cancel.` : `Booked: records ${VOICE_MHZ} MHz, ${recordSpan(w)}. Also at the foot of Bookmarks (B). Click to cancel.`) : `Record this pass on ${VOICE_MHZ} MHz (voice and pictures), ${recordSpan(w)}: ${earlyMinutes(issAge)} min early and late for the orbit data's age. Moves if fresh orbit data moves the pass.`} onclick={(e) => { e.stopPropagation(); if (recNow) endPlan(); setSlots(toggleBooking(slots, p, issAge, newId())); }}>
                        <i></i>{recNow ? 'Recording' : booked ? 'Will record' : 'Record'} <span class="fig">{recordSpan(w)}</span>
                      </button>
                    </div>
                  {/each}
                  <p class="empty">Passes below about 10° are hard to hear. Voice and pictures are on 145.800 MHz, APRS on 145.825 MHz; the station transmits only some of the time. A booked recording starts {earlyMinutes(issAge)} min early and ends {earlyMinutes(issAge)} min late, and moves with fresh orbit data.{#if anyBooked && wakeError} The computer cannot wake for it yet: Bookmarks (B) has the one-time command.{/if}</p>
                {/if}
              </div>{/snippet}
            </MapSplit>
          {:else if panel === 'board' && board}
            <ChannelBoard {board} live={boardLive} {tuned} sides={boardSides} fullDb={METER_DB} onTune={tuneClick} />
          {:else if panel === 'activity' && board}
            <BoardActivity {board} act={boardAct} tunedKey={channelOn(board, tuned)?.key} now={nowS * 1000} onTune={tuneClick} />
          {:else if panel === 'channels'}
            <div class="list chlist">
              {#each chList as sec, i (i)}
                {#if sec.group}<h3 class="chgroup">{sec.group}</h3>{/if}
                {#each sec.channels as { channel: c, live, snr } (c.hz)}
                  <button class="reprow chrow" class:sel={c.hz === tunedChannel?.hz} class:live onclick={() => tuneClick(c.hz)} title={live ? `On air${snr !== null ? `, ${snr.toFixed(0)} dB above the noise` : ''}` : undefined}>
                    <span class="dot"></span>
                    {#if bookmarkNear(saved, c.hz, 1_000)}<span class="kept"><Icon name="bookmark" size={10} filled /></span>{/if}
                    <span class="name town">{bookmarkNear(named, c.hz, 1_000)?.name ?? c.name}</span>
                    {#if snr !== null}<Level pct={(snr / METER_DB) * 100} />{/if}
                    <span class="fig">{(c.hz / 1e6).toFixed(4)}</span>
                  </button>
                {/each}
              {/each}
            </div>
          {:else if panel === 'repeaters'}
            {#if iss?.site && !repInBand.length}
              <NoRepeaters none="No repeaters are listed near you on this band." pad />
            {:else if iss?.site}

              <div class="mapbox only">
                  <RepeaterMap points={repPoints} reachKm={repReachKm ?? 0} tunedId={repTuned?.id ?? null} talking={repTunedTalking} live={repLive} onTune={(hz) => tuneSaved(hz, modeAt(plan, named, hz, 'nfm'))} view={repView} onView={setRepView} site={iss.site} palette={mapPalette} hoverId={repHover} onHover={(id) => (repHover = id)} />
                  {#if repTuned}
                    <span class="maplabel">{repTuned.call} · {channelAt(band?.id, repTuned.hz)?.group ?? repTuned.city} · {unit.far(repTuned.km)}{repTuned.digital ? ` · may be ${repTuned.digital} only` : ''}</span>
                  {/if}
                </div>

            {:else}
              <p class="empty pbody">Set your location in Settings (S) to see which repeaters are near you.</p>
            {/if}
          {/if}
        </Pane>
      {/if}
      {#if planesScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <AirplanesScreen waterfall={wfView} live={adsb?.aircraft ?? []} messages={joinBlocks(acarsList)} {trails} site={planesFrom} ship={aboard} start={planesStart} radioOn={!noDongle && !!status && !status.error} listening={airListen} hearing={airHearing} signals={status?.signals ?? []} capture={{ center, half: rate * 0.45 }} onListenAirport={listenAirport} {playing} recording={!!rec?.recording} recLit={recLit} onRecord={toggleRecord} palette={mapPalette} onListen={listenTo} onStopListening={stopListening} onSettings={() => (settingsOpen = true)} share={panelShare} onShare={setPanelShare} />
      {/if}
      {#if repScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <RepeatersScreen rows={repRowList} band={{ lo: (band?.low_mhz ?? 0) * 1e6, hi: (band?.high_mhz ?? 1) * 1e6 }} capture={{ centre: center, half: rate * 0.45 }} {squelch} meterDb={METER_DB} onSquelch={(db) => (squelch = db)} onRow={repRowClick} share={panelShare} onShare={setPanelShare} waterfall={wfView} onSeeRadio={() => showView('radio')} tunedId={repTuned?.id ?? null} hoverId={repHover} onHover={(id) => (repHover = id)}>
          {#snippet map()}
            {#if iss?.site}
              <RepeaterMap points={repPoints} reachKm={repReachKm ?? 0} tunedId={repTuned?.id ?? null} talking={repTunedTalking} live={repLive} onTune={repRowClick} view={repView} onView={setRepView} site={iss.site} palette={mapPalette} hoverId={repHover} onHover={(id) => (repHover = id)} />
            {/if}
          {/snippet}
        </RepeatersScreen>
      {/if}
      {#if stScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <StationsScreen share={panelShare} onShare={setPanelShare} waterfall={wfView} onSeeRadio={() => showView('radio')}>
          {#snippet map()}
            {#if iss?.site}
              <RepeaterMap points={stPoints} reachKm={0} reachOf={(p) => stReach.get(p.id) ?? 0} tunedId={stTuned} live={NO_LIVE} onTune={tuneCentered} view={stView} onView={(v) => (stView = v)} site={iss.site} palette={mapPalette} limits={STATION_LIMITS} noun="stations" digits={1} />
            {/if}
          {/snippet}
          {#snippet list()}
            <StationList rows={dial} {hue} {tuned} {vs} {ve} meterDb={METER_DB} onTune={tuneCentered} now={nowCard} />
          {/snippet}
        </StationsScreen>
      {/if}
      {#if amScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <StationsScreen share={panelShare} onShare={setPanelShare} waterfall={wfView} onSeeRadio={() => showView('radio')}>
          {#snippet map()}
            {#if iss?.site}
              <RepeaterMap points={amPts} reachKm={0} reachOf={(p) => amReach.get(p.id) ?? 0} tunedId={amTuned} live={NO_LIVE} onTune={tuneCentered} view={amView} onView={(v) => (amView = v)} site={iss.site} palette={mapPalette} limits={AM_LIMITS} noun="stations" modeWord="AM" rim={amFarPts} rimLit={amDark} hoverId={amHover} onHover={(id) => (amHover = id)} />
            {/if}
          {/snippet}
          {#snippet list()}
            <AmStationList list={amNearby} tunedId={amTuned} dark={amDark} hoverId={amHover} onHover={(id) => (amHover = id)} onTune={tuneCentered} />
          {/snippet}
        </StationsScreen>
      {/if}
      {#if metersScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <MetersScreen {hue} {meters} named={metersNamed} hidden={metersHidden} now={nowS} onName={nameMeter} onHide={(n) => hideMeter(n, true)} onShow={(n) => hideMeter(n, false)} waterfall={wfView} onSeeRadio={() => showView('radio')} />
      {/if}
      {#if aprsScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <AprsScreen stations={aprsList} site={home?.site ?? null} palette={mapPalette} now={nowS} share={panelShare} onShare={setPanelShare} waterfall={wfView} onSeeRadio={() => showView('radio')} />
      {/if}
      {#if shipsSeen}
        <ShipsScreen {hue} receiving={!!status?.ships?.channels.length} ships={shipList} {wakes} notMine={shipsNotMine} onNotMine={setNotMine} mine={shipsMine} onMine={setMine} {onLand} onOnLand={setOnLand} site={home?.site ?? null} palette={mapPalette} now={nowS} share={panelShare} onShare={setPanelShare} waterfall={wfView} onSeeRadio={() => showView('radio')} tape={shipsTape} lastTape={shipsLastTape} onTape={(on) => api.setShipsTape(on)} />
      {/if}
      {#if ft8Screen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <Ft8Screen list={ft8Shown} all={ft8List} stations={ft8Map} squares={ft8Squares} site={iss!.site!} newest={ft8Newest} filter={ft8Filter} onFilter={(f) => (ft8Filter = f)} show={ft8Show} onShow={(v) => (ft8Show = v)} {hue} share={ft8Share} onShare={setFt8Share} waterfall={wfView} marks={miniMarks} onSeeRadio={() => showView('radio')} />
      {/if}
      {#if emsScreen && !bookmarksOpen && !recordingsOpen && !homeOpen && !guideOpen}
        <EmsScreen {p25} {picks} {lockSecs} rows={tgRows} {fold} otherBand={otherEmsBand?.name ?? null} onHold={holdGroup} onSkip={skipGroup} onOtherBand={goOtherEmsBand} onSeeRadio={() => showView('radio')} waterfall={wfView} lines={emsLines} {named} analog={emsAnalog} onListen={listenPlain} onTowers={backToTowers} />
      {/if}
      {#if homeOpen}
        <HomeScreen now={homeNow} next={homeNext} heard={homeHeard} needsPlace={!iss?.site && home !== null} onPlace={setLocation} look={looking ? { at: looking.at + 1, of: looking.stops.length } : null} cant={cantLook} lookMin={Math.max(1, Math.round(lookSecs / 60))} onLook={() => (looking ? stopLook() : startLook())} />
      {/if}
      {#if recordingsOpen}
        <RecordingsScreen recordings={recordingsList} playing={play} now={nowS} focus={recFocus} {hues} nameOf={recordingName} bandOf={(hz) => bandAt(plan, hz)} onPlay={(f) => api.playRecording(f)} onPause={(p) => api.playPause(p)} onSeek={(s) => api.playSeek(s)} onDelete={removeRecording} onLive={hearLive} />
      {/if}
      {#if guideOpen && guideDoc}
        <GuideScreen guide={guideDoc} {hue} onTune={(hz, m) => { tuneSaved(hz, m); guideOpen = false; }} onBand={(id) => { const b = plan.bands.find((x) => x.id === id); if (b) pickBand(b); }} onOpen={(u) => api.openLink(u)} onClose={() => (guideOpen = false)} />
      {/if}
      {#if bookmarksOpen}
        <BookmarksScreen plan={bookmarkPlan} {saved} {hues} {tuned} {slots} now={nowS} {wakeError} onTune={tuneBookmark} onTuneAt={(t) => tuneSaved(Math.round(t.mhz * 1e6), t.mode)} onBand={pickBand} onSave={saveBookmark} onDelete={deleteBookmark} onSlots={setSlots} />
      {/if}
      {#if noDongle && !yours && !guideOpen}
        <div class="setscreen"><RadioScreen device={status?.device} /></div>
      {/if}
      {#if settingsOpen}
        <section class="setscreen" aria-label="Settings">
          {#if status?.error || bandsError || fileError}
            <div class="setcard problems">
              <h2 class="sect"><Icon name="zap" size={14} />Something needs a look</h2>
              {#if status?.error}<p class="err copy">{status.error}</p>{/if}
              {#if bandsError}<p class="err copy">Bands file: {bandsError}</p>{/if}
              {#if settingsError}<p class="err copy">{settingsError}</p>{/if}
              {#if scheduleError}<p class="err copy">{scheduleError}</p>{/if}
            </div>
          {/if}
          <div class="setcard sections">
            <nav class="setnav" aria-label="Settings sections">
              {#each SETTINGS_SECTIONS as [id, name, icon] (id)}
                <button class:on={section === id} aria-current={section === id ? 'page' : undefined} onclick={() => pickSection(id)}><Icon name={icon} size={16} />{name}</button>
              {/each}
            </nav>
            <div class="setpane">
              <h2>{SETTINGS_SECTIONS.find(([id]) => id === section)?.[1]}</h2>
              {#if section === 'radio'}
                {#if inApp}
                  <div class="setlist" bind:this={radiosEl}><RadioList device={served ? null : (status?.device ?? 'Starting…')} /></div>
                {:else}
                  <p class="device" class:warn={status?.simulated}>{status?.device ?? 'Starting…'}</p>
                {/if}
                <label class="setrow" title="A whip is the stick that came with the dongle. It hears 24 MHz and up; a long wire hears below that.">
                  <span class="what">Antenna<small>What is plugged in</small></span>
                  <select value={savedAntenna} onchange={(e) => setAntenna(e.currentTarget.value as api.Antenna)}>
                    <option value="both">Both, or not sure</option>
                    <option value="vhf">Whip (24 MHz and up)</option>
                    <option value="hf">Long wire (below 24 MHz)</option>
                  </select>
                </label>
                {#if status?.direct}
                  <div class="setrow" title="The dongle samples the antenna straight below 24 MHz, so the antenna sets the level. A long wire hears far more than a whip.">
                    <span class="what">Signal boost<small>None below 24 MHz: the antenna sets the level</small></span>
                  </div>
                {:else}
                  <label class="setrow" title="Auto suits most antennas. More helps a weak signal; less helps when strong stations bleed across the band.">
                    <span class="what">Signal boost<small>Less if strong stations bleed over</small></span>
                    <select bind:value={gain}>
                      <option value="auto">Auto</option>
                      {#each status?.gains ?? [] as g}
                        <option value={String(g)}>{(g / 10).toFixed(1)} dB</option>
                      {/each}
                    </select>
                  </label>
                {/if}
                <label class="setrow" title="Every dongle's clock runs a little off; this is the correction. Leave it empty unless you know better.">
                  <span class="what">Tuning accuracy<small>{ppmByHand
                    ? 'Set by hand. Clear it to measure again.'
                    : status?.crystal
                      ? `Measured on ${fmtMHz(status.crystal.hz)} MHz: ${Math.abs(status.crystal.ppm).toFixed(0)} ppm ${status.crystal.ppm > 0 ? 'fast' : 'slow'}`
                      : ppm
                        ? 'Measured earlier; a strong FM station measures it again'
                        : 'A few seconds on a strong FM station measures it'}</small></span>
                  <span class="unit"><input type="number" value={ppmByHand ? ppm : ''} placeholder={`${ppm} (measured)`} onchange={(e) => setPpmByHand(e.currentTarget.value)} aria-label="Tuning accuracy, ppm" />ppm</span>
                </label>
              {:else if section === 'location'}
                <label class="setrow">
                  <span class="what">Where you are
                    {#if skyAt}<small>{exact ? 'Using' : 'Space station times use'} {whereabouts?.from === 'ship' ? 'your ship' : 'the planes heard'} now: {skyKey}</small>
                    {:else if home?.bad_location}<small class="err">Not a US ZIP code, state or “lat, lon”.</small>
                    {:else if !home?.site}<small class="unlock">Needed for Repeaters, the FT8 map, space station times and distances to planes.</small>
                    {:else}<small>ZIP code, state, lat, lon, or right-click a map</small>{/if}
                  </span>
                  <input bind:this={locationInput} value={savedLocation} placeholder="80302 or Colorado" title="A ZIP code, a state, or lat, lon such as 39.74, -104.99. Or right-click a map and press I'm here. It draws the maps, finds repeaters and stations near you, and times the space station." class:bad={home?.bad_location} onchange={(e) => setLocation(e.currentTarget.value)} aria-label="Where you are" />
                </label>
                <OwnRepeaters />
                <OfflineReady place={location} site={home?.site ?? null} />
              {:else if section === 'display'}
                {#if fromOmarchy(themeFile)}
                  <div class="setrow">
                    <span class="what">Colours<small>Following Omarchy{theme.name ? `: ${theme.name}` : ''}</small></span>
                    <span class="swatches" aria-hidden="true">{#each [theme.blue, theme.red, theme.green, theme.orange, theme.magenta, theme.yellow] as c}<i style:background={c}></i>{/each}</span>
                  </div>
                {:else}
                  <div class="setrow">
                    <span class="what" id="colours-name">Colours</span>
                    <div class="looks" role="radiogroup" aria-labelledby="colours-name">
                      {#each COLOURS as [value, name, say] (value)}
                        <label class:on={colours === value} title={say}><input type="radio" name="colours" {value} checked={colours === value} onchange={() => setColours(value)} />{name}</label>
                      {/each}
                    </div>
                  </div>
                {/if}
                <div class="setrow">
                  <span class="what" id="units-name">Units</span>
                  <div class="looks" role="radiogroup" aria-labelledby="units-name">
                    {#each unit.UNITS as [value, name, say] (value)}
                      <label class:on={unit.units.now === value} title={say}><input type="radio" name="units" {value} checked={unit.units.now === value} onchange={() => setUnits(value)} />{name}</label>
                    {/each}
                  </div>
                </div>
                <label class="setrow" title="Data and tracking, MURS, railroad, military aircraft and ham bands other than 2 m and 70 cm: bands that rarely carry anything a newcomer can hear.">
                  <span class="what">Show quiet bands<small>Railroad, MURS, military aircraft and others that rarely speak</small></span>
                  <input class="switch" type="checkbox" role="switch" checked={showDeadAir} onchange={toggleDeadAir} />
                </label>
                {#if savedAntenna !== 'both'}
                  <label class="setrow" title={UNHEARD.find(([v]) => v === unheard)?.[2]}>
                    <span class="what">Bands this antenna can't hear</span>
                    <select value={unheard} onchange={(e) => setUnheard(e.currentTarget.value as api.Unheard)}>
                      {#each UNHEARD as [value, name] (value)}<option {value}>{name}</option>{/each}
                    </select>
                  </label>
                {/if}
              {:else if section === 'keys'}
                <dl class="keys">
                  <div><dt><kbd>1</kbd>–<kbd>9</kbd></dt><dd>the first nine bands</dd></div>
                  <div><dt><kbd>←</kbd><kbd>→</kbd></dt><dd>next signal</dd></div>
                  <div><dt><kbd>[</kbd><kbd>]</kbd></dt><dd>move the view</dd></div>
                  <div><dt><kbd>-</kbd><kbd>+</kbd></dt><dd>zoom</dd></div>
                  <div><dt><kbd>space</kbd></dt><dd>listen or pause</dd></div>
                  <div><dt><kbd>t</kbd></dt><dd>type a frequency</dd></div>
                  <div><dt><kbd>v</kbd></dt><dd>the band's next view</dd></div>
                  <div><dt><kbd>f</kbd></dt><dd>panel takes the screen</dd></div>
                  <div><dt><kbd>h</kbd></dt><dd>near you</dd></div>
                  <div><dt><kbd>b</kbd></dt><dd>bookmarks</dd></div>
                  <div><dt><kbd>r</kbd></dt><dd>recordings</dd></div>
                  <div><dt><kbd>?</kbd></dt><dd>about this band</dd></div>
                  <div><dt><kbd>p</kbd></dt><dd>show or hide the band plan</dd></div>
                  <div><dt><kbd>s</kbd></dt><dd>settings</dd></div>
                  <div><dt><kbd>F11</kbd></dt><dd>full screen</dd></div>
                  <div><dt><kbd>Esc</kbd></dt><dd>back one step</dd></div>
                </dl>
              {:else if section === 'files'}
                <dl class="files">
                  {#if settingsPath}<dt>Settings</dt><dd class="copy" title={settingsPath}>{homePath(settingsPath)}</dd>{/if}
                  <dt>Bands</dt><dd class="copy" title={bandsPath ?? ''}>{bandsPath ? homePath(bandsPath) : 'built-in list'}</dd>
                  {#if schedulePath}<dt>Times to tune in</dt><dd class="copy" title={schedulePath}>{homePath(schedulePath)}</dd>{/if}
                </dl>
              {/if}
            </div>
          </div>
        </section>
      {/if}
    </main>
  </div>
</div>


<style>
  .app {
    height: 100%;
    display: flex;
    min-height: 0;
  }
  /* nothing on the page is live while the radio does not answer */
  .lost :global(canvas) {
    filter: grayscale(1);
    opacity: 0.5;
  }
  .lostbar b {
    color: var(--red);
  }
  .right {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px 12px 4px;
  }
  /* full screen: no band list beside it */
  .right:first-child {
    padding-left: 12px;
  }
  /* The height never follows the text: two lines of headline and two of sub-line fit. The deck drops under the rest in a
     narrow window. */
  header {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 16px;
    min-height: 78px;
    padding: 5px 16px;
    border-radius: var(--r-lg);
    background: var(--panel);
    box-shadow: var(--shade);
  }
  .screen {
    flex: none;
    display: grid;
    justify-items: start;
    gap: 5px;
    min-width: 250px;
  }
  .sname {
    margin: 0;
    padding-left: 4px;
    font-size: 20px;
    font-weight: 800;
    line-height: 1.1;
    color: var(--fg-bright);
    white-space: nowrap;
  }
  .deck {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px 14px;
    max-width: 100%;
    margin-left: auto;
  }
  .freq {
    position: relative;
    display: flex;
    align-items: baseline;
    gap: 6px;
    width: 204px;
  }
  /* a word about the thing above it, out of the flow so nothing moves when it comes */
  .under {
    position: absolute;
    top: 100%;
    left: 0;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--fg-dim);
    font-size: 11px;
    line-height: 14px;
    white-space: nowrap;
  }
  .freq .under {
    top: calc(100% - 4px);
  }
  .under.warn {
    color: var(--yellow);
  }
  .no {
    color: var(--red);
  }
  .recs {
    position: relative;
    flex: none;
    width: 92px;
  }
  .digits {
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    font-size: 26px;
    font-weight: 800;
    line-height: 1.3;
    color: var(--fg-bright);
  }
  .digits.edit {
    border-bottom: 2px solid var(--hue);
    border-radius: 0;
    outline: none;
    caret-color: var(--hue);
    line-height: 1;
  }
  .digits.edit::placeholder {
    color: var(--muted);
  }
  .unit {
    color: var(--fg-dim);
    font-size: 12px;
  }
  .now {
    display: flex;
    flex-direction: column;
    gap: 1px;
    flex: 1 1 100px;
    min-width: 0;
  }
  /* Words that are no loss: they take the room left over, no gap of their own, and under 120px they are not shown. */
  .now.spare {
    flex-basis: 0;
    margin-left: -16px;
    container: spare / inline-size;
  }
  header .now.spare > * {
    margin-left: 16px;
  }
  @container spare (max-width: 136px) {
    header .now.spare > * {
      display: none;
    }
  }
  .keep {
    flex: none;
    display: grid;
    place-items: center;
    align-self: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--fg-dim);
    cursor: pointer;
  }
  .keep:hover {
    color: var(--fg-bright);
    background: var(--muted);
  }
  .keep.on {
    color: var(--orange);
  }
  .keep:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .now .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-weight: 800;
    font-size: 16px;
    line-height: 1.15;
    color: var(--fg-bright);
  }
  /* a glyph, then at most two lines: never an ellipsis on the one line that says what is going on */
  .now .sub {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    color: var(--fg-dim);
    font-size: 12.5px;
    line-height: 1.25;
  }
  .now .sub > :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .now .sub > span {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .play {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 0;
    background: color-mix(in srgb, var(--hue) 20%, var(--panel));
    color: var(--hue);
  }
  .play:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .play :global(svg) {
    fill: currentColor;
  }
  .play.on {
    background: var(--hue);
    color: var(--on);
  }
  .rec {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    width: 100%;
    height: 38px;
    border: 0;
    border-radius: 19px;
    background: var(--raise);
    color: var(--red);
    font-weight: 700;
  }
  .rec :global(svg) {
    fill: currentColor;
  }
  .rec:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .rec.on {
    border-color: var(--red);
    background: var(--red);
    color: var(--on);
  }
  .rec-note {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    text-decoration: underline dotted;
    cursor: pointer;
  }
  .rec-file {
    display: grid;
    place-items: center;
    width: 16px;
    height: 14px;
    padding: 0;
    border: none;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--fg-dim);
    cursor: pointer;
  }
  .rec-file:hover {
    color: var(--fg);
    background: var(--well);
  }
  .ctl {
    display: grid;
    grid-template-columns: 17px minmax(0, 1fr);
    align-items: center;
    gap: 9px;
    width: 130px;
    color: var(--fg-dim);
  }
  .ctl input {
    appearance: none;
    width: 100%;
    height: 8px;
    margin: 0;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--hue) var(--at), var(--sel) var(--at));
    cursor: ew-resize;
  }
  .ctl input::-webkit-slider-thumb {
    appearance: none;
    width: 18px;
    height: 18px;
    border: 4px solid var(--hue);
    border-radius: 50%;
    background: var(--panel);
  }
  .ctl input::-moz-range-thumb {
    box-sizing: border-box;
    width: 18px;
    height: 18px;
    border: 4px solid var(--hue);
    border-radius: 50%;
    background: var(--panel);
  }
  .ctl input:focus-visible,
  .track:focus-visible {
    outline: 2px solid var(--fg-bright);
    outline-offset: 5px;
  }
  .levels {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  /* a smaller window: tighter, so three tabs still make one row; room at the foot for the word under Rec once it does wrap */
  @media (max-width: 1380px) {
    header {
      padding-bottom: 14px;
    }
    .screen {
      min-width: 0;
    }
    .deck {
      column-gap: 10px;
    }
    .freq {
      width: 192px;
    }
    .ctl {
      width: 96px;
    }
  }
  /* ── the screen's views, and notices ── */
  .chips {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
  }
  .chips:not(:has(*)) {
    display: none;
  }
  .back {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    padding: 0 14px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: transparent;
    color: var(--fg-dim);
    font-size: 13px;
    white-space: nowrap;
  }
  .back:hover {
    color: var(--fg);
    background: var(--raise);
  }
  .back :global(svg) {
    transform: scaleX(-1);
  }
  /* ── settings page ── */
  .setscreen {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 4px 4px 12px;
    background: var(--ground);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .looks {
    display: flex;
    padding: 3px;
    border-radius: var(--r);
    background: var(--raise);
  }
  .looks label {
    position: relative;
    padding: 4px 12px;
    border-radius: var(--r-sm);
    cursor: pointer;
  }
  .looks label.on {
    background: var(--accent);
    color: var(--on);
  }
  .looks input {
    position: absolute;
    opacity: 0;
  }
  .looks label:has(:focus-visible) {
    outline: 2px solid var(--fg-bright);
    outline-offset: 2px;
  }
  .swatches {
    display: flex;
    gap: 6px;
  }
  .swatches i {
    width: 24px;
    height: 24px;
    border-radius: 50%;
  }
  /* a list of sections, and the one chosen in a single column; under 640 px the list is a row above it */
  .setscreen {
    container-type: inline-size;
  }
  .setcard.sections {
    flex: 1 0 auto;
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    padding: 0;
    overflow: hidden;
  }
  .setnav {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px 10px;
    background: color-mix(in srgb, var(--raise) 55%, var(--panel));
  }
  .setnav button {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 38px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--r);
    background: transparent;
    color: var(--fg-dim);
    font-weight: 600;
    white-space: nowrap;
  }
  .setnav button:hover {
    background: var(--raise);
    color: var(--fg);
  }
  .setnav button.on {
    background: var(--sel);
    color: var(--fg-bright);
  }
  /* what you look up, apart from what you set */
  .setnav button:nth-child(4) {
    position: relative;
    margin-top: 17px;
  }
  .setnav button:nth-child(4)::before {
    content: '';
    position: absolute;
    inset: -9px 12px auto;
    border-top: 1px solid var(--muted);
  }
  /* `SavedList` draws its own row */
  .setpane :global(.setrow + .row) {
    border-top: 1px solid var(--raise);
  }
  .setpane {
    min-width: 0;
    width: 100%;
    max-width: 716px;
    padding: 18px 28px;
  }
  @container (max-width: 640px) {
    .setcard.sections {
      grid-template: auto 1fr / minmax(0, 1fr);
    }
    .setnav {
      flex-flow: row wrap;
      padding: 8px;
    }
    .setnav button {
      gap: 6px;
      padding: 0 8px;
      font-size: 13px;
    }
    .setnav button:nth-child(4) {
      margin-top: 0;
    }
    .setnav button:nth-child(4)::before {
      display: none;
    }
    .setpane {
      padding: 14px 16px;
    }
  }
  .setcard {
    padding: 12px 16px;
    border-radius: var(--r-lg);
    background: var(--panel);
    box-shadow: var(--shade);
    font-size: 13.5px;
  }
  .setcard h2 {
    font-size: 15px;
    font-weight: 800;
    color: var(--fg-bright);
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0 0 4px;
  }
  .setcard p {
    margin: 0;
    color: var(--fg-dim);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .setcard .device {
    padding: 6px 0;
    color: var(--fg);
  }
  .setcard .device.warn {
    color: var(--yellow);
  }
  .setrow .unlock {
    color: var(--yellow);
  }
  .setcard.problems {
    max-width: 1600px;
    box-shadow: 0 0 0 2px var(--red);
  }
  .setcard .err {
    color: var(--red);
  }
  .clocks {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    min-width: 68px;
    white-space: nowrap;
    font-size: 13px;
  }
  .clocks span + span {
    color: var(--fg-dim);
  }
  .clocks small {
    font-size: 10px;
  }
  .track {
    position: relative;
    height: 8px;
    border-radius: 4px;
    background: var(--sel);
    cursor: ew-resize;
    touch-action: none;
  }
  .fillclip {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 4px;
  }
  /* slid, not resized, and not eased: a transition would keep the compositor running between the five updates a second */
  .fill {
    width: 100%;
    height: 8px;
    border-radius: 4px;
    background: var(--ramp, linear-gradient(90deg, var(--green), var(--yellow)));
  }
  .fill.muted {
    background: var(--fg-dim);
  }
  /* the squelch level; the handle you drag */
  .sq-mark {
    position: absolute;
    top: -4px;
    width: 4px;
    height: 16px;
    margin-left: -2px;
    border-radius: 2px;
    background: var(--fg-bright);
    box-shadow: 0 0 0 2px var(--panel);
  }
  .sq-mark.off {
    opacity: 0.45;
  }
  .chip {
    display: inline-flex;
    white-space: nowrap;
    align-items: center;
    gap: 5px;
    min-height: 24px;
    padding: 2px 9px;
    border-radius: var(--r);
    border: 0;
    color: var(--fg-dim);
    background: var(--raise);
    font-size: 12px;
    font-weight: 600;
  }
  /* the one way between a screen and the radio: always in the corner, always in the band's colour */
  .chip.view {
    min-height: 30px;
    padding: 2px 12px 2px 9px;
    color: var(--hue);
    border: 1px solid color-mix(in srgb, var(--hue) 45%, transparent);
    background: color-mix(in srgb, var(--hue) 14%, transparent);
    cursor: pointer;
  }
  .chip.view:hover {
    background: color-mix(in srgb, var(--hue) 24%, transparent);
  }
  .chip.warn {
    color: var(--yellow);
    background: color-mix(in srgb, var(--yellow) 16%, transparent);
  }
  .chip.err {
    color: var(--red);
    background: color-mix(in srgb, var(--red) 16%, transparent);
  }
  .chip.remind {
    display: flex;
    gap: 2px;
    padding: 0;
  }
  .chip.remind button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .iconbtn {
    display: grid;
    place-items: center;
    min-width: 36px;
    min-height: 36px;
    border-radius: var(--r);
    border: 0;
    background: transparent;
    color: var(--fg-dim);
  }
  .iconbtn:hover {
    background: var(--raise);
    color: var(--fg-bright);
  }
  /* waterfall and panel side by side; stacked in a narrow window; either can take the screen */
  .planbar {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    border-radius: var(--r);
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, var(--raise));
    font-size: 13px;
  }
  .planbar b {
    color: var(--fg-bright);
  }
  .planbar .dim {
    color: var(--fg-dim);
  }
  .planacts {
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
  .planacts button {
    min-height: 24px;
    padding: 1px 10px;
    border-radius: var(--r-sm);
    border: 1px solid var(--muted);
    background: transparent;
    color: var(--fg);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  main {
    position: relative;
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  main.has-panel {
    grid-template-columns: minmax(0, 1fr) 10px minmax(280px, var(--share));
  }
  main.has-panel.stacked {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) 10px minmax(120px, var(--share));
  }
  main.has-panel.max-panel {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 96px 10px minmax(0, 1fr);
  }
  main.has-panel.max-wf {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) 10px auto;
  }
  .divider {
    position: relative;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: col-resize;
    touch-action: none;
  }
  .stacked .divider,
  .max-panel .divider,
  .max-wf .divider {
    cursor: row-resize;
  }
  .max-panel .divider,
  .max-wf .divider {
    pointer-events: none;
  }
  .divider::after {
    content: '';
    position: absolute;
    inset: 0;
    margin: auto;
    width: 4px;
    height: 48px;
    border-radius: 2px;
    background: var(--muted);
    opacity: 0;
    transition: opacity 0.15s;
  }
  .stacked .divider::after {
    width: 48px;
    height: 4px;
  }
  main:hover .divider::after {
    opacity: 1;
  }
  .divider:hover::after,
  .divider:focus-visible::after {
    background: var(--hue);
  }
  .max-panel .divider::after,
  .max-wf .divider::after {
    display: none;
  }
  .box {
    min-width: 0;
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--well);
  }
  .ptab {
    padding: 2px 8px;
    border-radius: var(--r-sm);
    border: 1px solid var(--muted);
    background: var(--raise);
    color: var(--fg-dim);
    font-size: 12px;
    white-space: nowrap;
  }
  .ptab:hover {
    color: var(--fg-bright);
    border-color: var(--c);
  }
  .ptab b {
    color: var(--c);
  }
  .maploc {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    max-width: 130px;
    padding: 1px 4px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--fg-dim);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .maploc span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .maploc:hover,
  .maploc:focus-visible {
    color: var(--fg-bright);
    background: var(--raise);
  }
  /* panel bodies: one card style for balloons, HD, calls and passes */
  .pbody {
    flex: 1;
    min-height: 0;
    padding: 12px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .pbody.wrap {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 12px;
  }
  .col {
    flex: 1 1 220px;
    max-width: 320px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .col h2 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-dim);
  }
  .item {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 10px 12px;
    border-radius: var(--r);
    border: 1px solid var(--muted);
    background: var(--raise);
    text-align: left;
  }
  .item.balloon {
    flex: 0 1 260px;
    min-width: 200px;
  }
  .pbody.ft8 {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .pbody.acars {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .item.msg {
    flex: none;
  }
  .mhead {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
  }
  .mhead .when {
    margin-left: auto;
  }
  .mtext {
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .item.sel {
    border-color: var(--pane, var(--hue));
    background: color-mix(in srgb, var(--pane, var(--hue)) 10%, var(--raise));
  }
  .item .name {
    font-weight: 600;
    color: var(--fg-bright);
  }
  .item .big {
    font-size: 16px;
    font-weight: 600;
    color: var(--pane, var(--hue));
  }
  .item .dim,
  .empty {
    font-size: 12px;
    color: var(--fg-dim);
  }
  .item.quiet {
    opacity: 0.55;
    padding: 6px 12px;
  }
  .item .gl {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .item .alarm {
    color: var(--red);
  }
  .empty {
    margin: 0;
    line-height: 1.45;
  }
  /* a map beside rows is MapSplit; the map box fills its cell, the rows list scrolls */
  .mapbox {
    position: relative;
    overflow: hidden;
    min-height: 0;
  }
  .mapbox.only {
    flex: 1;
    margin: 10px;
    border-radius: var(--r);
    background: var(--well);
  }
  .list {
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .list.passes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    align-content: start;
  }
  .list.passes .empty {
    grid-column: 1 / -1;
  }
  /* Pass cards: short, so every pass in the next two days fits without scrolling. The colour says how well it will be heard. */
  .item.pass {
    cursor: default;
    outline: none;
    padding: 7px 10px;
    gap: 1px;
  }
  .item.pass:hover,
  .item.pass:focus-visible {
    border-color: var(--fg-dim);
  }
  .item.pass .pill {
    justify-self: start;
    margin-top: 3px;
    font: inherit;
    font-size: 12px;
    line-height: 18px;
    border: 1px solid var(--muted);
    border-radius: 999px;
    padding: 0 9px 0 6px;
    background: transparent;
    color: var(--fg);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .item.pass .pill i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--fg-dim);
  }
  .item.pass .pill .fig {
    color: var(--fg-dim);
    font-size: 11px;
  }
  .item.pass .pill:hover,
  .item.pass .pill:focus-visible {
    border-color: var(--fg);
    outline: none;
  }
  .item.pass .pill.set {
    border-color: var(--red);
  }
  .item.pass .pill.set i {
    background: var(--red);
  }
  .item.pass .pill.set .fig {
    color: var(--fg);
  }
  .item.pass .pill.now {
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--red) 30%, transparent);
  }
  .item.pass .name small {
    font-size: 12px;
    font-weight: 400;
    color: var(--fg-dim);
  }
  .arcline {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .arcline small {
    color: var(--fg-dim);
    font-size: 11px;
  }
  .arc {
    width: 48px;
    height: 30px;
    fill: none;
    stroke-linecap: round;
  }
  .mapcap {
    position: absolute;
    right: 8px;
    top: 6px;
    font-size: 11px;
    color: var(--fg-bright);
    background: color-mix(in srgb, var(--well) 80%, transparent);
    padding: 2px 6px;
    border-radius: 3px;
    pointer-events: none;
  }
  .maplabel {
    position: absolute;
    left: 8px;
    bottom: 6px;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    font-size: 12px;
    color: var(--fg-dim);
    background: color-mix(in srgb, var(--well) 80%, transparent);
  }
  /* Settings: one row per setting, its name on the left and its control on the right; `SavedList` draws the same row */
  .setrow {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 48px;
    padding: 6px 0;
  }
  .setrow + .setrow {
    border-top: 1px solid var(--raise);
  }
  .setlist {
    padding: 4px 0 8px;
  }
  .setrow .what {
    flex: 1;
    min-width: 0;
    font-weight: 600;
  }
  .setrow small {
    display: block;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--fg-dim);
  }
  .setrow select,
  .setrow input:not([type='checkbox'], [type='radio']) {
    flex: none;
    width: 200px;
    max-width: 55%;
    min-height: 34px;
    padding: 0 10px;
    border-radius: var(--r);
    border: 1px solid var(--muted);
    background: var(--raise);
  }
  /* WebKit draws its own shorter, squarer menu unless told not to; the arrow is two triangles */
  .setrow select {
    appearance: none;
    -webkit-appearance: none;
    padding-right: 28px;
    background-image: linear-gradient(45deg, transparent 50%, var(--fg-dim) 50%), linear-gradient(-45deg, transparent 50%, var(--fg-dim) 50%);
    background-position: right 15px center, right 10px center;
    background-size: 5px 5px;
    background-repeat: no-repeat;
    text-overflow: ellipsis;
  }
  .setrow input.bad {
    border-color: var(--red);
  }
  .setrow .unit {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--fg-dim);
  }
  .setrow .unit input[type='number'] {
    width: 130px;
    max-width: none;
    color: var(--fg);
  }
  .setrow .switch {
    appearance: none;
    -webkit-appearance: none;
    position: relative;
    flex: none;
    width: 40px;
    height: 24px;
    margin: 0;
    border-radius: var(--r);
    background: var(--muted);
    cursor: pointer;
  }
  .setrow .switch::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--panel);
  }
  .setrow .switch:checked {
    background: var(--accent);
  }
  .setrow .switch:checked::after {
    left: 19px;
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: 5px 16px;
    margin: 6px 0 2px;
    font-size: 12.5px;
    color: var(--fg-dim);
  }
  .keys div {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .keys dt {
    display: flex;
    gap: 2px;
    align-items: center;
    justify-content: flex-end;
    width: 64px;
    white-space: nowrap;
  }
  .keys dd,
  .files dd {
    margin: 0;
  }
  .files {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px 16px;
    margin: 4px 0 2px;
  }
  .files dd {
    color: var(--fg-dim);
    overflow-wrap: anywhere;
  }
  .wf {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  /* the waterfall fills its box; left to size itself, the canvas would set its own height */
  .wf > :global(*) {
    position: absolute;
    inset: 0;
  }
  .lane {
    position: relative;
    flex: 0 0 auto;
  }
  .dot {
    position: absolute;
    bottom: 2px;
    width: 6px;
    height: 6px;
    margin-left: -3px;
    padding: 0;
    border: 0;
    border-radius: 3px;
  }
  /* a 6 px dot is too small to hit */
  .dot::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
  .dot:hover {
    outline: 1px solid var(--fg-bright);
    outline-offset: 2px;
  }
  .dot.hidden {
    background: var(--yellow);
  }
  .dot.quiet {
    background: var(--muted);
  }
  .dot.steady {
    width: 4px;
    height: 4px;
    margin-left: -2px;
    background: var(--fg-dim);
    opacity: 0.5;
  }
  .stem {
    position: absolute;
    top: 25px;
    bottom: 0;
    width: 1px;
    background: var(--muted);
  }
  .stem.sel {
    background: var(--accent);
    box-shadow: 0 0 6px var(--accent);
  }
  .card {
    position: absolute;
    top: 2px;
    height: 23px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 6px;
    border-radius: var(--r-sm);
    border: 1px solid var(--muted);
    background: var(--raise);
    text-align: left;
    overflow: hidden;
    transition: left 150ms;
  }
  .line {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .card.typed {
    height: 37px;
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    padding-bottom: 3px;
  }
  .kind {
    font-size: 11px;
    color: var(--fg-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kept {
    flex: none;
    display: grid;
    place-items: center;
    color: var(--orange);
  }
  .box.panning .card {
    transition: none;
  }
  .card.quiet:not(.sel) {
    opacity: 0.6;
    border-style: dashed;
  }
  .card.sel {
    z-index: 2;
    overflow: visible;
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, var(--raise));
    box-shadow:
      0 0 0 1px var(--accent),
      0 0 16px 3px color-mix(in srgb, var(--accent) 50%, transparent);
  }
  .ttl {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-bright);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* HD Radio has its own colour, orange, so a digital station is easy to spot */
  .hdchip {
    flex: none;
    padding: 0 6px;
    font-family: var(--sans);
    font-size: 10px;
    border-radius: 4px;
    border: 1px solid var(--orange);
    color: var(--orange);
    font-weight: 700;
    cursor: pointer;
    /* a steady glow: any running animation, even on the compositor, redraws the whole window 60 times a second here */
    box-shadow: 0 0 6px var(--orange);
  }
  .hdchip.on {
    background: var(--orange);
    color: var(--on);
    box-shadow: 0 0 8px var(--orange);
  }
  .card.sel.hdon {
    border-color: var(--orange);
    background: color-mix(in srgb, var(--orange) 14%, var(--raise));
    box-shadow:
      0 0 0 1px var(--orange),
      0 0 16px 3px color-mix(in srgb, var(--orange) 50%, transparent);
  }
  /* one column: the station card, then traffic, then weather */
  .stationsbody {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .dialhint {
    flex: none;
    padding: 8px 12px;
    border: 0;
    border-top: 1px solid var(--muted);
    border-radius: 0;
    background: none;
    color: var(--fg-dim);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }
  .hdbody {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .hdbody .col {
    flex: none;
    max-width: 420px;
  }
  .hdpic {
    width: 100%;
    border-radius: var(--r-sm);
    margin-bottom: 4px;
  }
  .hdgrid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border-radius: var(--r-sm);
    overflow: hidden;
  }
  .hdgrid img,
  .hdgrid span {
    width: 100%;
    aspect-ratio: 1;
    display: block;
    background: var(--raise);
  }
  .bar {
    flex: none;
  }
  .err {
    color: var(--red);
  }
  .warn {
    color: var(--yellow);
  }
  .reprow {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 30px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    text-align: left;
  }
  .reprow:hover {
    background: var(--raise);
  }
  .reprow.alarm .name {
    color: var(--red);
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 12px;
    margin: 2px 8px 8px;
    font-size: 12px;
  }
  .facts dt {
    color: var(--fg-dim);
  }
  .facts dd {
    margin: 0;
  }
  .airfind {
    flex: none;
    box-sizing: border-box;
    width: calc(100% - 16px);
    min-height: 28px;
    margin: 4px 8px;
    padding: 0 8px;
    border: 1px solid var(--muted);
    border-radius: var(--r-sm);
    background: var(--raise);
    color: var(--fg);
    font: inherit;
  }
  .airday {
    margin: 8px 8px 2px;
    font-size: 11px;
    color: var(--fg-dim);
  }
  .reprow.sel {
    background: color-mix(in srgb, var(--pane, var(--hue)) 14%, var(--raise));
  }
  .chlist {
    gap: 2px;
    border-top: 0;
  }
  .chgroup {
    margin: 10px 8px 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-dim);
  }
  .chgroup:first-child {
    margin-top: 2px;
  }
  .chrow {
    align-items: center;
    transition: background 0.3s;
  }
  .chrow .dot {
    position: relative;
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1px solid var(--muted);
  }
  .chrow.live {
    background: color-mix(in srgb, var(--green) 12%, transparent);
  }
  .chrow.live.sel {
    background: color-mix(in srgb, var(--green) 14%, color-mix(in srgb, var(--pane, var(--hue)) 14%, var(--raise)));
  }
  .chrow.live .name {
    color: var(--fg-bright);
    font-weight: 500;
  }
  .chrow.live .dot {
    border-color: var(--green);
    background: var(--green);
    /* a steady halo, not a pulse: a running animation redraws the whole window 60 times a second here */
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--green) 35%, transparent);
  }

  .reprow .town {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
