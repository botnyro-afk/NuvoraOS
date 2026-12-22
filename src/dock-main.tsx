import React from 'react'
import ReactDOM from 'react-dom/client'
import Dock from './Dock'
import './Dock.css'
import { SessionGate } from './components/SessionGate'
import { initPerfMode } from './perfMode'
import { initUiFont } from './uiFont'

initUiFont();
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Marks the dock document so CSS can compensate for what this window cannot do:
// it is a transparent layered window, so `backdrop-filter` cannot blur the
// desktop behind it and every translucent panel would show the wallpaper.
document.documentElement.classList.add('dock-window');

initPerfMode();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <SessionGate>
      <Dock />
    </SessionGate>
  </React.StrictMode>,
)
