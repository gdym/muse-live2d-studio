import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import PetApp from './PetApp';
import { I18nProvider } from './i18n/translations';

const isPetMode =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('mode') === 'pet';

if (isPetMode && typeof document !== 'undefined') {
  document.documentElement.classList.add('pet-transparent-mode');
  document.body.classList.add('pet-transparent-mode');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>{isPetMode ? <PetApp /> : <App />}</I18nProvider>
  </StrictMode>
);
