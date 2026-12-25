// Вход страницы руководителя (/rahbar). Собирается отдельно (vite.rahbar.config.ts), чтобы не утяжелять портал.
import { mount } from 'svelte';
import './app.css';
import './tokens.css';
import './ariza/ariza.css';
import { app } from './lib/state.svelte';
import Rahbar from './ariza/Rahbar.svelte';

// язык ещё не выбирали — узбекский, как было в дашборде
try { if (!localStorage.getItem('lang')) app.lang = 'uz'; } catch { /* приватный режим */ }
mount(Rahbar, { target: document.getElementById('app')! });
