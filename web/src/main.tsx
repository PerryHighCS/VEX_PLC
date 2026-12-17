import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import EditorApp from './editor/EditorApp';

createRoot(document.getElementById('root')!).render(<StrictMode><EditorApp /></StrictMode>);
