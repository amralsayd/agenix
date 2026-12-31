import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-500.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import '@xyflow/react/style.css';
import './theme.css';
import { createRoot } from 'react-dom/client';
import { startLanguage } from './lib/i18n.js';

await startLanguage();
const { App } = await import('./App.jsx');
createRoot(document.getElementById('root')).render(<App />);
