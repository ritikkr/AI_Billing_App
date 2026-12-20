import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App.tsx';
import { AuthProvider } from './context/AuthContext';
import { CompanyProvider } from './context/CompanyContext';
import { ToastProvider } from './context/ToastContext';
import { setActiveCompanyId } from './api/client';

const mcpParams = new URLSearchParams(window.location.search);
const mcpToken = mcpParams.get('mcp_token');
const mcpCompany = mcpParams.get('mcp_company');
if (mcpToken) localStorage.setItem('token', mcpToken);
if (mcpCompany) setActiveCompanyId(mcpCompany);
if (mcpToken || mcpCompany) {
  mcpParams.delete('mcp_token');
  mcpParams.delete('mcp_company');
  const nextQuery = mcpParams.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <CompanyProvider>
              <App />
            </CompanyProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
