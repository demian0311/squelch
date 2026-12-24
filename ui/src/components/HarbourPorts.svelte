<script lang="ts">
  // Settings: download the harbour maps for the Ships screen before a trip. Owner, 2026-12-22: not in the app itself,
  // because most users do not need them (issue "Ships in port are drawn on land and in one pile" (#98)).
  import { ports } from '../lib/ports.svelte';
  import SavedList from './SavedList.svelte';

  /** what the download weighs, compressed; `data/harbours.json` */
  const SIZE = '0.6 MB';
  ports.load();
</script>

<SavedList
  title={ports.list.length ? `${ports.list.length} ports saved` : 'Cruise ports for offline use'}
  say={ports.list.length
    ? 'The Ships map draws these harbours with no network.'
    : 'For a trip with no network: harbours in the Caribbean, the Bahamas, Bermuda and the US. Online, the Ships map gets any harbour by itself.'}
  tip={ports.list.map((p) => p.name).join(', ')}
  saved={!!ports.list.length}
  size={SIZE}
  onGet={() => ports.get()}
  onRemove={() => ports.remove()}
/>
