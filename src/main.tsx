import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerTransactionTrustAgent } from './runtime/index.ts';

// Register standalone browser runtime hooks on window.__transactionTrustAgent
// (and any host registerActions adapter if present) before mounting React.
registerTransactionTrustAgent();

createRoot(document.getElementById('root')!).render(<App />);
