<script lang="ts">
  // The band list: what each band is for in plain words, your own things and the narrow toggle under it, and the bands the antenna can't hear set apart.
  import type { Band, BandPlan, Unheard } from '../lib/api';
  import { bandShort } from '../lib/radio';
  import { bandBlurb, bandRange, railGroups, splitUnheard } from '../lib/nav';
  import Icon from './Icon.svelte';

  type Yours = 'home' | 'recordings' | 'bookmarks' | 'settings';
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
    /** Opens Settings where those bands are folded, shown or hidden. */
    onUnheard: () => void;
    bookmarkCount: number;
    recordingCount: number;
    /** Something needs a look in Settings. */
    problem?: boolean;
    /** Per band: the antenna it needs that isn't connected. */
    needs?: (b: Band) => 'hf' | 'vhf' | null;
    /** What to do with those bands (Settings → Display). */
    unheard?: Unheard;
  }
  let { plan, current, outside = false, open, onPick, onToggle, hues, marks = {}, yours, onYours, onUnheard, bookmarkCount, recordingCount, problem = false, needs = () => null, unheard = 'fold' }: Props = $props();
  const NEEDS = { hf: 'Needs a long wire antenna (HF)', vhf: 'Needs a whip antenna (VHF/UHF)' };
  const AWAY = { hf: 'Needs a long wire', vhf: 'Needs a whip' };

  /** The folded group of bands the antenna can't hear starts closed. */
  let awayOpen = $state(false);

  let folded = $state<Record<string, boolean>>({});

  let split = $derived.by(() => {
    let key = 0;
    const all = railGroups(plan).map((g) => ({ ...g, bands: g.bands.map((b) => ({ band: b, key: ++key })) }));
    return splitUnheard(all, (b) => !!needs(b), unheard, current);
  });
  let groups = $derived(split.groups);
  /** Their own group at the end when folded; nowhere when hidden. */
  let away = $derived(unheard === 'fold' ? split.away : []);
  let hidden = $derived(unheard === 'hide' ? split.away.length : 0);
  let awayNeed = $derived(split.away.length ? needs(split.away[0].band) : null);

</script>

<nav aria-label="Bands" class:closed={!open}>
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
        title={`${marks[band.id]?.title ?? band.name}${open ? '' : ` · ${bandBlurb(band)}`} · ${bandRange(band)}${need ? ` · ${NEEDS[need]}` : ''}${key <= 9 ? ` · key ${key}` : ''}`}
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
    <!-- narrow, a line stands where the words were, at the same height; thicker while the group is folded -->
    {#snippet heading(name: string, count: number, shut: boolean)}
      {#if open}
        {name}<span class="count">{count}</span><span class="chev"><Icon name={shut ? 'chevronRight' : 'chevronDown'} size={14} /></span>
      {:else}
        <span class="line" class:shut></span>
      {/if}
    {/snippet}
    {#each groups as g (g.id)}
      {@const shut = folded[g.id]}
      <div class="group" style:--c={hues[g.id]}>
        <button class="head" onclick={() => (folded[g.id] = !folded[g.id])} aria-expanded={!shut} aria-label={g.name} title={shut ? `Show ${g.name}` : `Fold ${g.name}`}>
          {@render heading(g.name, g.bands.length, shut)}
        </button>
        {#each g.bands as { band, key } (band.id)}
          {#if !shut || band.id === current}{@render row(band, key)}{/if}
        {/each}
      </div>
    {/each}
    {#if away.length}
      {@const shut = !awayOpen}
      <div class="group away">
        <button class="head" onclick={() => (awayOpen = !awayOpen)} aria-expanded={!shut} aria-label={awayNeed ? AWAY[awayNeed] : 'Needs another antenna'} title={awayNeed ? `${NEEDS[awayNeed]}. Settings → Display says what to do with these.` : ''}>
          {@render heading(awayNeed ? AWAY[awayNeed] : 'Needs another antenna', away.length, shut)}
        </button>
        {#if !shut}
          {#each away as { band, key } (band.id)}
            <div class="faint" style:--c={hues[band.group]}>{@render row(band, key)}</div>
          {/each}
        {/if}
      </div>
    {/if}
    {#if hidden}
      <button class="hidden" onclick={onUnheard} title={`${open ? '' : `${hidden} hidden for this antenna · `}Settings → Display`} aria-label="{hidden} hidden for this antenna">{open ? `${hidden} hidden for this antenna` : `+${hidden}`}</button>
    {/if}
  </div>
  <div class="foot">
    {#snippet mine(id: Yours, name: string, icon: string, title: string)}
      <button class="row" class:sel={yours === id} onclick={() => onYours(id)} {title} aria-label={name} aria-current={yours === id ? 'page' : undefined}>
        <span class="glyph"><Icon name={icon} size={17} filled={id === 'bookmarks' && yours === id} />{#if id === 'settings' && problem}<span class="dot"></span>{/if}</span>
        {#if open}{name}{/if}
      </button>
    {/snippet}
    {@render mine('home', 'Near you', 'home', 'Near you: what is on the air here, one click each (h)')}
    {@render mine('bookmarks', 'Bookmarks', 'bookmark', `Bookmarks${bookmarkCount ? ` · ${bookmarkCount}` : ''}: every saved frequency, and times to tune in (b)`)}
    {@render mine('recordings', 'Recordings', 'tape', `Recordings${recordingCount ? ` · ${recordingCount}` : ''}: everything saved with the record button (r)`)}
    {@render mine('settings', 'Settings', 'gear', problem ? 'Settings: something needs a look (s)' : 'Settings: where you are, antenna, receiver (s)')}
    <button class="row" onclick={onToggle} aria-label={open ? 'Narrow the band list' : 'Widen the band list'} title={open ? 'Narrow the band list' : 'Widen the band list'}>
      <span class="glyph"><Icon name={open ? 'sidebarClose' : 'sidebarOpen'} size={17} /></span>
      {#if open}Narrow{/if}
    </button>
  </div>
</nav>

<style>
  nav {
    width: 240px;
    flex: 0 0 240px;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  nav.closed {
    width: 64px;
    flex-basis: 64px;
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
    margin-bottom: 2px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    height: 26px;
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
  .count {
    font-weight: 400;
    opacity: 0.7;
  }
  .chev {
    display: flex;
    margin-left: auto;
  }
  .line {
    width: 20px;
    height: 2px;
    margin-left: 6px;
    border-radius: 1px;
    background: color-mix(in srgb, var(--c) 55%, transparent);
  }
  .line.shut {
    height: 6px;
    border-radius: 3px;
    background: var(--c);
  }
  .band {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: none;
    height: 42px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--r);
    background: transparent;
    color: var(--fg);
    text-align: left;
  }
  .band:hover {
    background: var(--raise);
  }
  .band.sel {
    background: var(--panel);
    box-shadow: var(--shade);
  }
  .band.sel.outside {
    background: transparent;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 60%, transparent);
  }
  /* flex, not grid: in macOS WebKit a grid's centred icon jumps left when a dot placed over it comes or goes */
  .icon {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 32px;
    height: 32px;
    border-radius: var(--r);
    color: var(--on);
    background: var(--c);
  }
  .icon.txt {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: -0.3px;
  }
  .live {
    position: absolute;
    top: -3px;
    right: -3px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--yellow);
    box-shadow: 0 0 0 2px var(--ground);
  }
  .text {
    display: flex;
    flex-direction: column;
    flex-grow: 1;
    min-width: 0;
  }
  .name {
    font-weight: 700;
    font-size: 14px;
  }
  .blurb {
    font-size: 12px;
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
  .hidden {
    margin: 8px 8px 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--fg-dim);
    font-size: 11.5px;
    text-align: left;
    white-space: nowrap;
  }
  .hidden:hover {
    color: var(--fg);
  }
  /* the same rows wide and narrow, only the words go, so no shape moves */
  .foot {
    flex: none;
    margin: 0 8px;
    padding: 4px 0 6px;
    border-top: 1px solid var(--muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 26px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--r);
    background: transparent;
    color: var(--fg-dim);
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }
  .row:hover {
    background: var(--raise);
    color: var(--fg);
  }
  .row.sel {
    background: var(--sel);
    color: var(--fg-bright);
  }
  .glyph {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 32px;
    height: 26px;
  }
  .dot {
    position: absolute;
    top: 2px;
    right: 5px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--red);
  }
</style>
