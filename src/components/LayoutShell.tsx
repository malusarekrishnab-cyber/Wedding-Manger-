import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  FileUp,
  Image as ImageIcon,
  Radio,
  Send,
  AlertOctagon,
  FileSpreadsheet,
  MoreVertical,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  LogOut,
  Settings,
  Shield,
  Database,
  History,
  Download,
} from 'lucide-react';
import { useWedding, type ActiveTab } from '../context/WeddingContext';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'import', label: 'Import Contacts', icon: FileUp },
  { id: 'studio', label: 'Invitation Studio', icon: ImageIcon },
  { id: 'senders', label: 'Sender Manager', icon: Radio },
  { id: 'campaigns', label: 'Campaigns', icon: Send },
  { id: 'failed', label: 'Failed Numbers', icon: AlertOctagon },
  { id: 'reports', label: 'Reports', icon: FileSpreadsheet },
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const { activeTab, setActiveTab, user, logoutAdmin, senders, adminSettings } = useWedding();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const activeNav = NAV_ITEMS.find((i) => i.id === activeTab);
  const connectedSender = senders.find((s) => s.connectionStatus === 'connected');

  const handleNavClick = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#050814] text-slate-100 flex flex-col lg:flex-row">
      {/* Subtle Ambient Radial Mesh */}
      <div
        className="pointer-events-none fixed inset-0 z-0 opacity-35"
        style={{
          background:
            'radial-gradient(circle at 12% 10%, rgba(0, 255, 255, 0.08), transparent 40%), radial-gradient(circle at 88% 85%, rgba(176, 38, 255, 0.1), transparent 45%)',
        }}
      />

      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 z-20 border-r border-slate-800/70 bg-[#060a19]/90 backdrop-blur-xl transition-all duration-200 ${
          sidebarCollapsed ? 'w-[76px]' : 'w-[252px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800/70">
          {!sidebarCollapsed && (
            <span className="font-display text-2xl font-bold tracking-tight text-white whitespace-nowrap shrink-0">
              Wedding Manager
            </span>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'cyan-purple-gradient text-white border border-[#00FFFF]/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#00FFFF]' : ''}`} />
                {!sidebarCollapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/70">
          <button
            type="button"
            onClick={() => handleNavClick('settings')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'settings'
                ? 'cyan-purple-gradient text-white border border-[#00FFFF]/30'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
            }`}
          >
            <Settings className={`w-4 h-4 shrink-0 ${activeTab === 'settings' ? 'text-[#00FFFF]' : ''}`} />
            {!sidebarCollapsed && <span>Admin Settings</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-[#070c1e] border-r border-slate-800 flex flex-col h-full">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800">
              <span className="font-display text-2xl font-bold text-white">Wedding Manager</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
                className="p-2 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium cursor-pointer ${
                      active
                        ? 'cyan-purple-gradient text-white border border-[#00FFFF]/30'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#00FFFF]' : ''}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => handleNavClick('settings')}
                className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium cursor-pointer ${
                  activeTab === 'settings'
                    ? 'cyan-purple-gradient text-white border border-[#00FFFF]/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span>Admin Settings</span>
              </button>
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 px-4 lg:px-8 border-b border-slate-800/70 bg-[#050814]/85 backdrop-blur-md sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/60 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-400 truncate">
                <span className="truncate">{adminSettings?.weddingTitle || 'Wedding Manager'}</span>
                <span aria-hidden="true">/</span>
                <span className="text-slate-200 font-medium truncate">
                  {activeTab === 'settings' ? 'Admin Settings' : activeNav?.label || 'Dashboard'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 hidden sm:flex items-center gap-2 truncate">
                <span>
                  {connectedSender
                    ? `Sender: ${connectedSender.displayName} (${connectedSender.phoneNumber || connectedSender.phoneNumberId})`
                    : 'WhatsApp Sender: Not connected'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{user?.email}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleNavClick('campaigns')}
              className="px-4 py-2 rounded-lg btn-primary-accent text-xs whitespace-nowrap shrink-0 cursor-pointer"
            >
              Campaign Controller
            </button>

            {/* Three-dot Admin Settings Menu */}
            <div className="relative">
              <button
                type="button"
                aria-label="Administrator settings menu"
                onClick={() => setMenuOpen((o) => !o)}
                className="p-2 rounded-lg border border-slate-700/80 bg-slate-900/70 hover:border-[#00FFFF]/40 text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-60 rounded-xl glass-panel shadow-2xl z-50 py-1.5 border border-slate-700/70">
                    <div className="px-3.5 py-2 border-b border-slate-800/80">
                      <p className="text-xs font-medium text-white truncate">Administrator</p>
                      <p className="text-[11px] text-slate-400 truncate font-mono-tabular">{user?.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleNavClick('settings');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5 text-[#00FFFF]" />
                      Admin Profile & Security
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleNavClick('senders');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Radio className="w-3.5 h-3.5 text-[#B026FF]" />
                      Sender Settings
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleNavClick('studio');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-[#00FFFF]" />
                      Template & Storage Settings
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleNavClick('reports');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-300" />
                      Data Export & Reports
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleNavClick('settings');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-slate-300" />
                      Audit Logs & Recovery
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        handleNavClick('settings');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5 text-slate-300" />
                      Campaign Rate Settings
                    </button>
                    <div className="border-t border-slate-800/80 mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          void logoutAdmin();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-rose-300 hover:bg-rose-500/10 flex items-center gap-2.5 cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Logout
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Viewport Container */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
