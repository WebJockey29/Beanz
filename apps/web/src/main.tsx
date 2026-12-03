import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '@fontsource-variable/archivo/wdth.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import { App } from './App';
import { UpdatePrompt } from './UpdatePrompt';
import { captureTokenFromHash } from './lib/access';
import { initInstallCapture } from './lib/install';

// One-time setup link (`/#token=…`): save the access code, then strip it from the address bar.
captureTokenFromHash();
// Keep Chromium's install prompt for the "Install app" hint on Brew (it fires early, before React).
initInstallCapture();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
      <UpdatePrompt />
    </BrowserRouter>
  </StrictMode>,
);
