<script lang="ts">
  // Settings: download the type of every aircraft, so the Airplanes screen draws each plane as its kind.
  import { planeKinds } from '../lib/planetypes.svelte';
  import SavedList from './SavedList.svelte';

  /** what the download weighs, compressed (2026-12-24) */
  const SIZE = '9 MB';
  planeKinds.load();
</script>

<SavedList
  title={planeKinds.saved ? `${planeKinds.saved.toLocaleString('en-US')} aircraft saved` : 'The type of each aircraft'}
  say={planeKinds.saved
    ? 'The Airplanes screen draws each plane as its kind.'
    : 'Planes do not send their type. With this list the Airplanes screen draws each one as its kind, from a Cessna to a 777. Without it, by size.'}
  tip="From tar1090-db, github.com/wiedehopf/tar1090-db"
  saved={!!planeKinds.saved}
  size={SIZE}
  onGet={() => planeKinds.get()}
  onRemove={() => planeKinds.remove()}
/>
