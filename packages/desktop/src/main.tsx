import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyResolvedTheme } from './theme-dom';
import './index.css';

applyResolvedTheme('system');

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element is missing.');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
