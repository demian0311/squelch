<script lang="ts">
  // The band list: what each band is for in plain words, a filter with your own things beside it, and the bands the antenna can't hear set apart.
  import type { Band, BandPlan, Unheard } from '../lib/api';
  import { bandShort } from '../lib/radio';
  import { bandBlurb, bandRange, railGroups, splitUnheard } from '../lib/nav';
  import Icon from './Icon.svelte';

  type Yours = 'recordings' | 'bookmarks' | 'settings';
  interface Props {
    plan: BandPlan;
    current: string | null;
    /** Tuned outside the current band: its entry is shown hollow. */
    outside?: boolean;
    open: boolean;
    onPick: (b: Band) => void;
    onToggle: () => void;
    /** Colour per group id. */
    hues: Record<string, string>;
    /** Per band id: `live` puts a dot on the icon; `title` replaces the tooltip; `line` replaces the second line. */
    marks?: Record<string, { live: boolean; title: string; line?: string }>;
    /** Which of your own screens is open, if any. */
    yours: Yours | null;
    onYours: (y: Yours) => void;
    bookmarkCount: number;
    recordingCount: number;
    /** Something needs a look in Settings. */
    problem?: boolean;
    /** Per band: the antenna it needs that isn't connected. */
    needs?: (b: Band) => 'hf' | 'vhf' | null;
    /** What to do with those bands (Settings → Antenna). */
    unheard?: Unheard;
  }
  let { plan, current, outside = false, open, onPick, onToggle, hues, marks = {}, yours, onYours, bookmarkCount, recordingCount, problem = false, needs = () => null, unheard = 'fold' }: Props = $props();
  const NEEDS = { hf: 'Needs a long wire antenna (HF)', vhf: 'Needs a whip antenna (VHF/UHF)' };
  const AWAY = { hf: 'Needs a long wire', vhf: 'Needs a whip' };

  /** The folded group of bands the antenna can't hear starts closed. */
  let awayOpen = $state(false);

  let folded = $state<Record<string, boolean>>({});
  let find = $state('');

  /** A band matches a word in its name or purpose, or a frequency inside it (MHz, or kHz when too big for MHz). */
  function matches(b: Band, q: string): boolean {
    const n = Number(q.replace(',', '.'));
    if (q && Number.isFinite(n) && n > 0) {
      const mhz = n > 2000 ? n / 1000 : n;
      return mhz >= b.low_mhz && mhz <= b.high_mhz;
    }
    const text = `${b.name} ${bandBlurb(b)} ${b.sub ?? ''}`.toLowerCase();
    return q.toLowerCase().split(/\s+/).every((w) => text.includes(w));
  }

  let split = $derived.by(() => {
    const q = find.trim();
    let key = 0;
    const all = railGroups(plan)
      .map((g) => ({ ...g, bands: g.bands.map((b) => ({ band: b, key: ++key })).filter(({ band }) => !q || matches(band, q)) }))
      .filter((g) => g.bands.length);
    return splitUnheard(all, (b) => !!needs(b), unheard, current);
  });
  let groups = $derived(split.groups);
  /** Shown as their own group when folded, and while Find is in use even when hidden. */
  let away = $derived(unheard === 'fold' || find.trim() ? split.away : []);
  let hidden = $derived(unheard === 'hide' && !find.trim() ? split.away.length : 0);
  let awayNeed = $derived(split.away.length ? needs(split.away[0].band) : null);

  function findKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      find = '';
      (e.currentTarget as HTMLInputElement).blur();
      e.stopPropagation();
    } else if (e.key === 'Enter') {
      const first = groups[0]?.bands[0]?.band ?? away[0]?.band;
      if (first) {
        onPick(first);
        find = '';
        (e.currentTarget as HTMLInputElement).blur();
      }
    }
  }
</script>

<nav aria-label="Bands" class:closed={!open}>
  <div class="top">
    {#if open}
      <label class="find">
        <Icon name="search" size={14} />
        <input type="search" bind:value={find} placeholder="Find a band" onkeydown={findKey} aria-label="Find a band" title="A name, what you want to hear (planes, police, weather) or a frequency" spellcheck="false" />
      </label>
    {/if}
    <div class="mine">
      <button class:sel={yours === 'bookmarks'} onclick={() => onYours('bookmarks')} title={`Bookmarks${bookmarkCount ? ` · ${bookmarkCount}` : ''}: every saved frequency, and times to tune in (b)`} aria-label="Bookmarks" aria-current={yours === 'bookmarks' ? 'page' : undefined}>
        <Icon name="bookmark" size={16} filled={yours === 'bookmarks'} />
      </button>
      <button class:sel={yours === 'recordings'} onclick={() => onYours('recordings')} title={`Recordings${recordingCount ? ` · ${recordingCount}` : ''}: everything saved with the record button (r)`} aria-label="Recordings" aria-current={yours === 'recordings' ? 'page' : undefined}>
        <Icon name="tape" size={16} />
      </button>
      <button class:sel={yours === 'settings'} onclick={() => onYours('settings')} title={problem ? 'Settings: something needs a look (s)' : 'Settings: where you are, antenna, receiver (s)'} aria-label="Settings" aria-current={yours === 'settings' ? 'page' : undefined}>
        <Icon name="gear" size={16} />
        {#if problem}<span class="dot"></span>{/if}
      </button>
    </div>
  </div>
  <div class="list">
    {#snippet row(band: Band, key: number)}
      {@const sel = band.id === current && !yours}
      {@const need = needs(band)}
      <button
        class="band"
        class:sel
        class:outside={sel && outside}
        class:faint={!!need && unheard === 'show'}
        onclick={() => onPick(band)}
        title={`${marks[band.id]?.title ?? band.name} · ${bandRange(band)}${need ? ` · ${NEEDS[need]}` : ''}${key <= 9 ? ` · key ${key}` : ''}`}
        aria-label={marks[band.id]?.live ? `${band.name}, overhead now` : band.name}
        aria-current={sel ? 'page' : undefined}
      >
        <span class="icon" class:txt={bandShort(band)}>
          {#if bandShort(band)}{bandShort(band)}{:else}<Icon name={band.icon} size={17} />{/if}
          {#if marks[band.id]?.live}<span class="live"></span>{/if}
        </span>
        {#if open}
          <span class="text">
            <span class="name">{band.name}</span>
            <span class="blurb">{marks[band.id]?.line ?? bandBlurb(band)}</span>
          </span>
        {/if}
      </button>
    {/snippet}
    {#each groups as g (g.id)}
      {@const shut = folded[g.id] && !find.trim()}
      <div class="group" style:--c={hues[g.id]}>
        {#if open}
          <button class="head" onclick={() => (folded[g.id] = !folded[g.id])} aria-expanded={!shut} title={shut ? `Show ${g.name}` : `Fold ${g.name}`}>
            <span class="swatch"></span>{g.name}<span class="count">{g.bands.length}</span><span class="chev"><Icon name={shut ? 'chevronRight' : 'chevronDown'} size={14} /></span>
          </button>
        {:else}
          <div class="divider"></div>
        {/if}
        {#each g.bands as { band, key } (band.id)}
          {#if !open || !shut || band.id === current}{@render row(band, key)}{/if}
        {/each}
      </div>
    {/each}
    {#if away.length}
      {@const shut = !awayOpen && !find.trim()}
      <div class="group away">
        {#if open}
          <button class="head" onclick={() => (awayOpen = !awayOpen)} aria-expanded={!shut} title={awayNeed ? `${NEEDS[awayNeed]}. Settings → Antenna says what to do with these.` : ''}>
            <span class="swatch"></span>{awayNeed ? AWAY[awayNeed] : 'Needs another antenna'}<span class="count">{away.length}</span><span class="chev"><Icon name={shut ? 'chevronRight' : 'chevronDown'} size={14} /></span>
          </button>
        {:else}
          <button class="divider more" onclick={() => (awayOpen = !awayOpen)} aria-expanded={!shut} aria-label={awayNeed ? AWAY[awayNeed] : 'Needs another antenna'} title={awayNeed ? AWAY[awayNeed] : ''}></button>
        {/if}
        {#if !shut}
          {#each away as { band, key } (band.id)}
            <div class="faint" style:--c={hues[band.group]}>{@render row(band, key)}</div>
          {/each}
        {/if}
      </div>
    {/if}
    {#if !groups.length && !away.length}
      <p class="none">No band matches “{find}”.</p>
    {/if}
    {#if hidden && open}
      <button class="hidden" onclick={() => onYours('settings')} title="Settings → Antenna">{hidden} hidden for this antenna</button>
    {/if}
  </div>
  <div class="foot">
    <button class="toggle" onclick={onToggle} aria-label={open ? 'Narrow the band list' : 'Widen the band list'} title={open ? 'Narrow the band list' : 'Widen the band list'}>
      <Icon name={open ? 'sidebarClose' : 'sidebarOpen'} size={17} />
    </button>
  </div>
</nav>

<style>
  nav {
    width: 240px;
    flex: 0 0 240px;
    display: flex;
    flex-direction: column;
    background: var(--bg-dark);
    border-right: 1px solid var(--muted);
    min-height: 0;
  }
  nav.closed {
    width: 60px;
    flex-basis: 60px;
  }
  .find {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 10px 2px;
    padding: 0 10px;
    min-height: 32px;
    border-radius: var(--r);
    background: var(--bg-light);
    color: var(--fg-dim);
  }
  .find:focus-within {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .find input {
    flex: 1;
    min-width: 0;
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--fg);
    font-size: 13px;
    outline: none;
  }
  .find input::-webkit-search-cancel-button {
    display: none;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 8px 8px;
    display: flex;
    flex-direction: column;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin-bottom: 4px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--fg-dim);
    font-size: 12px;
    font-weight: 600;
    text-align: left;
  }
  .head:hover {
    color: var(--fg);
  }
  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--c);
  }
  .count {
    font-weight: 400;
    opacity: 0.7;
  }
  .chev {
    display: flex;
    margin-left: auto;
  }
  .divider {
    height: 2px;
    margin: 8px 12px;
    border-radius: 1px;
    background: color-mix(in srgb, var(--c) 45%, transparent);
  }
  .band {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    padding: 3px 8px;
    border: 0;
    border-radius: var(--r);
    background: transparent;
    color: var(--fg);
    text-align: left;
  }
  nav.closed .band {
    justify-content: center;
    padding: 3px 0;
  }
  .band:hover {
    background: var(--bg-light);
  }
  .band.sel {
    background: color-mix(in srgb, var(--c) 18%, var(--bg-dark));
    box-shadow: inset 3px 0 0 var(--c);
  }
  .band.sel.outside {
    background: transparent;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 60%, transparent);
  }
  .icon {
    position: relative;
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: 30px;
    height: 30px;
    border-radius: var(--r);
    color: var(--c);
    background: color-mix(in srgb, var(--c) 14%, transparent);
  }
  .icon.txt {
    font-family: var(--mono);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: -0.3px;
  }
  .sel .icon {
    background: var(--c);
    color: var(--bg-darker);
  }
  .live {
    position: absolute;
    top: -3px;
    right: -3px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--yellow);
    box-shadow: 0 0 0 2px var(--bg-dark);
  }
  .text {
    display: flex;
    flex-direction: column;
    flex-grow: 1;
    min-width: 0;
  }
  .name {
    font-weight: 500;
    font-size: 13.5px;
  }
  .blurb {
    font-size: 11.5px;
    color: var(--fg-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .band.faint,
  .faint .band {
    opacity: 0.45;
  }
  .band.faint:hover,
  .faint .band:hover,
  .band.faint.sel,
  .faint .band.sel {
    opacity: 1;
  }
  .away {
    --c: var(--fg-dim);
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--muted);
  }
  .away .more {
    height: 14px;
    border: 0;
    padding: 0;
    background: linear-gradient(var(--muted), var(--muted)) center / 100% 2px no-repeat;
    cursor: pointer;
  }
  .none {
    margin: 12px 8px;
    font-size: 12px;
    color: var(--fg-dim);
  }
  .hidden {
    margin: 8px 8px 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--fg-dim);
    font-size: 11.5px;
    text-align: left;
  }
  .hidden:hover {
    color: var(--fg);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 10px 8px 2px 10px;
  }
  nav.closed .top {
    flex-direction: column;
    margin: 10px 0 4px;
  }
  .top .find {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
  }
  .mine {
    flex: none;
    display: flex;
    gap: 1px;
  }
  nav.closed .mine {
    flex-direction: column;
  }
  .mine button,
  .toggle {
    position: relative;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: var(--r);
    background: transparent;
    color: var(--fg-dim);
  }
  .mine button:hover,
  .toggle:hover {
    background: var(--bg-light);
    color: var(--fg);
  }
  .mine button.sel {
    background: var(--sel);
    color: var(--fg-bright);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    padding: 4px 8px 8px;
  }
  nav.closed .foot {
    justify-content: center;
  }
  .dot {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--red);
  }
</style>
