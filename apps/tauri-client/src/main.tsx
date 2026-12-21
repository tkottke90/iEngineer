import '@tkottke90/theme-hexagon-tactical';
import '@tkottke90/theme-hexagon-tactical/tokens.css';
import './index.css';
import { render } from 'preact';
import { App } from './App.js';

render(<App />, document.getElementById('app')!);
