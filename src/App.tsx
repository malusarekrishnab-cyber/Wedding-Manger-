import { ErrorBoundary } from './components/ErrorBoundary';
import { WeddingProvider, useWedding } from './context/WeddingContext';
import { AdminAuthGate } from './components/AdminAuthGate';
import { LayoutShell } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { ContactsView } from './components/ContactsView';
import { ImportView } from './components/ImportView';
import { StudioView } from './components/StudioView';
import { SenderManagerView } from './components/SenderManagerView';
import { CampaignsView } from './components/CampaignsView';
import { FailedNumbersView } from './components/FailedNumbersView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';

function ActiveModuleRouter() {
  const { activeTab } = useWedding();

  switch (activeTab) {
    case 'dashboard':
      return <DashboardView />;
    case 'contacts':
      return <ContactsView />;
    case 'import':
      return <ImportView />;
    case 'studio':
      return <StudioView />;
    case 'senders':
      return <SenderManagerView />;
    case 'campaigns':
      return <CampaignsView />;
    case 'failed':
      return <FailedNumbersView />;
    case 'reports':
      return <ReportsView />;
    case 'settings':
      return <SettingsView />;
    default:
      return <DashboardView />;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <WeddingProvider>
        <AdminAuthGate>
          <LayoutShell>
            <ActiveModuleRouter />
          </LayoutShell>
        </AdminAuthGate>
      </WeddingProvider>
    </ErrorBoundary>
  );
}
