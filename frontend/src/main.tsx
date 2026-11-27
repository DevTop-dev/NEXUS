import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { NexusProvider } from './context.tsx';

createRoot(document.getElementById('root')!).render(
  <NexusProvider>
    <App />
  </NexusProvider>,
);
