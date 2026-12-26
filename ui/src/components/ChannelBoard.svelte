<script lang="ts">
  // A band's channels as tiles in strips by what they are for, a word on those with a special use and a bar on each while
  // it is on air. A channel with a twin frequency is two halves (ship, shore), or a link in the detail line (repeater input).
  // The board fills the panel: `boardFit` picks the largest type at which every tile and word fits, and what to drop when none does.
  import { boardFit, channelByKey, channelOn, sideOf, type Board, type BoardChannel, type Measure } from '../lib/board';
  import { fmtMHz } from '../lib/radio';

  interface Props {
    board: Board;
    /** Strongest signal per channel key, dB above the floor. */
    live: Map<string, number>;
    tuned: number;
    /** Sides in the capture now; channels on another side are not heard. */
    sides: number[];
    /** dB that fills a bar. */
    fullDb: number;
    onTune: (hz: number) => void;
  }
  let { board, live, tuned, sides, fullDb, onTune }: Props = $props();

  let here = $derived(channelOn(board, tuned));
  let twin = $derived(here?.twin ? channelByKey(board, here.twin) : undefined);
  let hasDot = $derived(board.channels.some((c) => c.dot));

  const heard = (hz: number) => sides.includes(sideOf(board, hz));
  const on = (c: BoardChannel) => live.has(c.key) && heard(c.hz);
  const pct = (c: BoardChannel) => Math.max(8, Math.min(100, ((live.get(c.key) ?? 0) / fullDb) * 100));
  const title = (c: BoardChannel) => `${fmtMHz(c.hz, 4)} MHz${on(c) ? ' · on air' : heard(c.hz) ? '' : ' · other side, not heard'}. ${c.use}`;
  let anyAway = $derived(board.sides.some((_, i) => !sides.includes(i)));

  const REPEATER = 'repeater channel';
  const FADED = 'faded: other side, not heard';
  // room is kept for the faded note on any board with two sides, so the type does not change with the side heard
  let legendText = $derived(['on air', ...(hasDot ? [REPEATER] : []), ...(board.sides.length > 1 ? [FADED] : [])]);

  let width = $state(0);
  let height = $state(0);
  let root = $state<HTMLElement>();
  // measured again once the typeface is in
  let typeface = $state(0);
  $effect(() => {
    let gone = false;
    void document.fonts.ready.then(() => {
      if (!gone) typeface = 1;
    });
    return () => {
      gone = true;
    };
  });
  let measure = $derived.by<Measure>(() => {
    void typeface;
    const pen = document.createElement('canvas').getContext('2d')!;
    const family = root ? getComputedStyle(root).fontFamily : 'sans-serif';
    return (text, px, weight) => {
      pen.font = `${weight} ${px}px ${family}`;
      return pen.measureText(text).width;
    };
  });
  let fit = $derived(boardFit(board, width, height, measure, legendText));
</script>

{#snippet bar(c: BoardChannel)}
  <span class="bar"><i style:transform="scaleX({on(c) ? pct(c) / 100 : 0})"></i></span>
{/snippet}

<div class="board" bind:this={root} bind:clientWidth={width} bind:clientHeight={height}>
  <div class="inner" class:tight={fit.tight} style:--row="{fit.rowPx}px" style:--num="{fit.numPx}px" style:--word="{fit.wordPx}px" style:--head="{fit.headPx}px" style:--detail="{fit.detailPx}px" style:gap="{fit.gapPx}px">
    {#each board.strips as s (s.name)}
      <div class="strip">
        {#if fit.headings}<div class="lbl"><span><b>{s.name}</b></span>{#if s.note}<span>{s.note}</span>{/if}</div>{/if}
        <div class="tiles" style:grid-template-columns="repeat({fit.columns}, minmax(0, 1fr))">
          {#each s.keys as key (key)}
            {@const c = channelByKey(board, key)!}
            {@const other = c.twin ? channelByKey(board, c.twin) : undefined}
            {#if other && board.halves}
              <div class="pair" style:grid-column="span {fit.spans.get(key) ?? 1}">
                <span class="num">{key}</span>
                <button class="half" class:sel={here?.key === c.key} class:away={!heard(c.hz)} onclick={() => onTune(c.hz)} title={title(c)}>{board.halves[0]}{@render bar(c)}</button>
                <button class="half" class:sel={here?.key === other.key} class:away={!heard(other.hz)} onclick={() => onTune(other.hz)} title={title(other)}>{board.halves[1]}{@render bar(other)}</button>
              </div>
            {:else}
              <button class="tile" style:grid-column="span {fit.spans.get(key) ?? 1}" class:rpt={c.dot} class:sel={here?.key === c.key} class:away={!heard(c.hz)} onclick={() => onTune(c.hz)} title={title(c)}>
                {key}{#if c.word}<small>{c.word}</small>{/if}
                {@render bar(c)}
              </button>
            {/if}
          {/each}
        </div>
      </div>
    {/each}
    {#if fit.legend}<div class="legend">
      <span><i class="busy"></i>on air</span>
      {#if hasDot}<span><i class="dotkey"></i>{REPEATER}</span>{/if}
      {#if anyAway}<span class="faded">{FADED}</span>{/if}
    </div>{/if}
    {#if fit.detail}<p class="detail">
      {#if here}
        <b>{here.name ?? here.key} · {fmtMHz(here.hz, 4)}</b>
        {here.use}
        {#if twin && board.twinLinks}
          <button class="link" onclick={() => onTune(twin.hz)}>{here.second ? board.twinLinks[1] : `${board.twinLinks[0]} ${fmtMHz(twin.hz, 4)}`}</button>
        {/if}
      {:else}
        {board.hint}
      {/if}
    </p>{/if}
  </div>
</div>

<style>
  .board {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
  }
  .inner {
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .strip {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .lbl {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--head);
    line-height: 1.4;
    white-space: nowrap;
    color: var(--fg-dim);
  }
  .lbl b {
    color: var(--fg);
    font-weight: 600;
  }
  .tiles {
    display: grid;
    grid-auto-rows: var(--row);
    gap: 4px;
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: 0 0 3px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--raise);
    color: var(--fg);
    font: 600 var(--num) / 1.15 var(--sans);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .tile:hover,
  .half:hover {
    border-color: var(--fg-dim);
  }
  .tile small {
    display: block;
    max-width: 100%;
    padding: 0 2px;
    font: 500 var(--word) / 1.15 var(--sans);
    color: var(--fg-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px;
    min-height: 0;
    padding: 2px;
    border: 1px solid var(--muted);
    border-radius: var(--r);
    background: var(--raise);
  }
  .num {
    grid-column: 1 / 3;
    text-align: center;
    font: 600 var(--num) / 1.15 var(--sans);
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }
  .half {
    position: relative;
    padding: 0 0 5px;
    border: 1px solid transparent;
    border-radius: var(--r-sm);
    background: none;
    color: var(--fg-dim);
    font: 500 var(--word) / 1.15 var(--sans);
    cursor: pointer;
  }
  .half.sel {
    border-color: var(--pane, var(--hue));
    background: color-mix(in srgb, var(--pane, var(--hue)) 18%, var(--raise));
    color: var(--fg-bright);
  }
  .half.away {
    opacity: 0.5;
  }
  .half .bar {
    left: 3px;
    right: 3px;
    bottom: 2px;
    height: 2px;
  }
  .tile.sel {
    border-color: var(--pane, var(--hue));
    background: color-mix(in srgb, var(--pane, var(--hue)) 18%, var(--raise));
    color: var(--fg-bright);
  }
  .tile.away {
    opacity: 0.5;
  }
  .tile.rpt::after {
    content: '';
    position: absolute;
    top: 4px;
    right: 4px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--orange);
  }
  .bar {
    position: absolute;
    left: 5px;
    right: 5px;
    bottom: 4px;
    height: 3px;
    border-radius: var(--r-sm);
    background: var(--muted);
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--green);
    transform-origin: left;
    transition: transform 0.3s;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    font-size: var(--head);
    line-height: 1.4;
    color: var(--fg-dim);
  }
  .legend i {
    display: inline-block;
    vertical-align: middle;
    margin-right: 5px;
  }
  .busy {
    width: 12px;
    height: 3px;
    border-radius: var(--r-sm);
    background: var(--green);
  }
  .dotkey {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--orange);
  }
  .faded {
    opacity: 0.7;
  }
  .detail {
    margin: 0;
    padding-top: 10px;
    border-top: 1px solid var(--muted);
    font-size: var(--detail);
    line-height: 1.5;
    color: var(--fg-dim);
  }
  .detail b {
    color: var(--fg);
    font-family: var(--sans);
    font-weight: 600;
    margin-right: 4px;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--pane, var(--hue));
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  /* Short tiles: the word goes beside the number, a pair's number beside its halves. */
  .tight .tile {
    flex-direction: row;
    gap: 5px;
  }
  .tight .tile small {
    padding: 0;
  }
  .tight .pair {
    grid-template-columns: auto repeat(2, minmax(0, 1fr));
    align-items: stretch;
  }
  .tight .num {
    grid-column: auto;
    align-self: center;
    padding: 0 3px;
  }
  .tight .half {
    padding: 0 0 3px;
  }
  .detail {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
  }
</style>
