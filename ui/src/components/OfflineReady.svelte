<script lang="ts">
  // Settings: one download with all that a trip without internet needs (issue "Graceful degradation" (#145), option 2,
  // owner, 2026-12-28). It goes on in the engine when Settings closes.
  import * as api from '../lib/api';
  import { doingWords, hillTiles, savedWords, sizeWords } from '../lib/offline';
  import { planeKinds } from '../lib/planetypes.svelte';
  import { ports } from '../lib/ports.svelte';
  import type { Site } from '../lib/terrain';
  import SavedList from './SavedList.svelte';

  /** `place`: the location as the user wrote it. */
  let { place, site }: { place: string; site: Site | null } = $props();

  const LOOK_MS = 1_000;
  let now = $state.raw<api.OfflineState | null>(null);
  let running = $derived(!!now?.getting.length);
  let tiles = $derived(site ? hillTiles(site) : []);
  ports.load();
  planeKinds.load();

  async function look() {
    const was = running;
    now = await api.offlineState();
    if (was && !running) await Promise.all([ports.reload(), planeKinds.reload()]);
  }
  look().catch(() => {});
  $effect(() => {
    if (!running) return;
    const t = setInterval(() => look().catch(() => {}), LOOK_MS);
    return () => clearInterval(t);
  });

  async function get() {
    await api.getOffline(site ? place : '', tiles);
    await look();
  }
  async function remove() {
    await api.removeOffline();
    await Promise.all([look(), ports.reload(), planeKinds.reload()]);
  }
</script>

<SavedList
  title="Ready for offline"
  say={savedWords(now, site ? place : '')}
  tip="Hills on the maps, repeaters, harbours in the Caribbean, the Bahamas, Bermuda and the US, the kind, name and owner of every aircraft, US ship names, and the next space station passes and number stations."
  saved={!!now?.saved || !!ports.list.length || !!planeKinds.saved}
  size={sizeWords(tiles.length)}
  doing={now ? doingWords(now) : ''}
  onGet={get}
  onRemove={remove}
/>
