import { createRoot } from 'react-dom/client';

import { App } from './App';
import { LabelView } from './LabelView';

// Opened at /#label: club labelling for training, apart from the hub's screens.
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    window.location.hash === '#label' ? <LabelView /> : <App />,
  );
