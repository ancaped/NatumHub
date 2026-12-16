import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initLogInterceptor } from './modules/geral/lib/logInterceptor';

async function start() {
  // Import dinâmico: a build da fábrica (sem a variável) nem gera este pedaço.
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const { bootDemo } = await import('./modules/geral/lib/demo/boot');
    bootDemo();
  }
  initLogInterceptor();
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
