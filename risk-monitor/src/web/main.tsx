import { createRoot } from 'react-dom/client';
import './fonts.css';
import './styles.ts';
import { App } from './shell/app.tsx';

createRoot(document.getElementById('root')!).render(<App />);
