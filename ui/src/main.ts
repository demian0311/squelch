import './app.css';
import { findAway } from './lib/away';

// which radio comes first: the rest of the page reads it as it loads
findAway().then(() => import('./boot'));
