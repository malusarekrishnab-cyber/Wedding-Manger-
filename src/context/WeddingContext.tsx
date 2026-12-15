import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  classifyFirebaseAuthError,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  ensureAdminProfile,
  saveAdminSettingsDoc,
  saveTemplateDoc,
  syncQueueJobToFirestore,
  writeAuditLog,
} from '../lib/firestoreService';
import type {
  AdminSettingsRecord,
  AuditLogRecord,
  CampaignRecipientRecord,
  CampaignRecord,
  ContactRecord,
  DashboardMetricFilter,
  ImportJobRecord,
  ImportRowRecord,
  MediaAssetRecord,
  MessageAttemptRecord,
  SenderRecord,
  TemplateRecord,
  WebhookEventRecord,
} from '../types/wedding';
import type { PersistedCampaignJob } from '../../server/campaignQueue';

export type ActiveTab =
  | 'dashboard'
  | 'contacts'
  | 'import'
  | 'studio'
  | 'senders'
  | 'campaigns'
  | 'failed'
  | 'reports'
  | 'settings';

interface WeddingContextValue {
  user: User | null;
  authReady: boolean;
  isAuthorizedAdmin: boolean;
  authError: string | null;
  popupBlocked: boolean;
  unauthorizedDomainError: boolean;
  firestoreOnline: boolean;
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  dashboardFilter: DashboardMetricFilter | null;
  openFilteredView: (filter: DashboardMetricFilter) => void;
  clearDashboardFilter: () => void;
  signInAdmin: () => Promise<void>;
  signInAdminRedirect: () => Promise<void>;
  logoutAdmin: () => Promise<void>;
  getIdToken: () => Promise<string>;
  // Real-time Firestore collections
  contacts: ContactRecord[];
  importJobs: ImportJobRecord[];
  importRows: ImportRowRecord[];
  campaigns: CampaignRecord[];
  campaignRecipients: CampaignRecipientRecord[];
  messageAttempts: MessageAttemptRecord[];
  senders: SenderRecord[];
  templates: TemplateRecord[];
  mediaAssets: MediaAssetRecord[];
  webhookEvents: WebhookEventRecord[];
  adminSettings: AdminSettingsRecord | null;
  auditLogs: AuditLogRecord[];
  dataLoading: boolean;
  refreshBackendQueue: () => Promise<void>;
}

const WeddingContext = createContext<WeddingContextValue | null>(null);

export function WeddingProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [unauthorizedDomainError, setUnauthorizedDomainError] = useState(false);
  const [firestoreOnline, setFirestoreOnline] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [dashboardFilter, setDashboardFilter] = useState<DashboardMetricFilter | null>(null);

  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [importJobs, setImportJobs] = useState<ImportJobRecord[]>([]);
  const [importRows, setImportRows] = useState<ImportRowRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [campaignRecipients, setCampaignRecipients] = useState<CampaignRecipientRecord[]>([]);
  const [messageAttempts, setMessageAttempts] = useState<MessageAttemptRecord[]>([]);
  const [senders, setSenders] = useState<SenderRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRecord[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventRecord[]>([]);
  const [adminSettings, setAdminSettings] = useState<AdminSettingsRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  const isAuthorizedAdmin = Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );

  // Startup Firestore connection check
  useEffect(() => {
    void testFirestoreConnection().then((res) => {
      setFirestoreOnline(res.online);
    });
  }, []);

  // Complete any pending redirect sign-in and listen for auth state changes
  useEffect(() => {
    let active = true;

    void getRedirectResult(auth)
      .then(async (cred) => {
        if (!active || !cred?.user) return;
        if (
          !cred.user.emailVerified ||
          cred.user.email?.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
        ) {
          await signOut(auth);
          if (active) {
            setAuthError(
              `Unauthorized account (${cred.user.email || 'Unknown'}). Only the designated administrator (${BOOTSTRAPPED_ADMIN_EMAIL}) can access Wedding Manager.`
            );
          }
          return;
        }
        setPopupBlocked(false);
        setUnauthorizedDomainError(false);
        setAuthError(null);
        await writeAuditLog(
          cred.user.uid,
          cred.user.email!,
          'ADMIN_LOGIN',
          'admin',
          cred.user.uid,
          'Administrator signed in via Google redirect authentication'
        );
      })
      .catch((err) => {
        if (!active) return;
        const classified = classifyFirebaseAuthError(err);
        setPopupBlocked(classified.isPopupBlocked);
        setUnauthorizedDomainError(classified.isUnauthorizedDomain);
        setAuthError(classified.userMessage);
      });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setPopupBlocked(false);
        setUnauthorizedDomainError(false);
        if (
          !nextUser.emailVerified ||
          nextUser.email?.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
        ) {
          setAuthError(
            `Access restricted: "${nextUser.email || 'Unknown'}" is not an authorized Wedding Manager administrator.`
          );
        } else {
          setAuthError(null);
          try {
            await ensureAdminProfile(
              nextUser.uid,
              nextUser.email!,
              nextUser.displayName || undefined
            );
          } catch (err) {
            console.error('Admin profile bootstrap error:', err);
          }
        }
      } else {
        setDataLoading(false);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Subscribe to Firestore collections only when authenticated admin
  useEffect(() => {
    if (!authReady || !user || !isAuthorizedAdmin) {
      setContacts([]);
      setImportJobs([]);
      setImportRows([]);
      setCampaigns([]);
      setCampaignRecipients([]);
      setMessageAttempts([]);
      setSenders([]);
      setTemplates([]);
      setMediaAssets([]);
      setWebhookEvents([]);
      setAdminSettings(null);
      setAuditLogs([]);
      return;
    }

    const uid = user.uid;
    setDataLoading(true);
    const unsubs: Array<() => void> = [];

    const subscribe = <T,>(
      colName: string,
      maxDocs: number,
      setter: (items: T[]) => void,
      onFirstLoad?: (items: T[]) => void
    ) => {
      let initialized = false;
      const q = query(collection(db, colName), where('ownerUid', '==', uid), limit(maxDocs));
      const unsub = onSnapshot(
        q,
        (snap) => {
          const items = snap.docs.map((d) => d.data() as T);
          setter(items);
          if (!initialized) {
            initialized = true;
            onFirstLoad?.(items);
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, colName);
        }
      );
      unsubs.push(unsub);
    };

    subscribe<ContactRecord>('contacts', 2500, setContacts, () => setDataLoading(false));
    subscribe<ImportJobRecord>('importJobs', 200, setImportJobs);
    subscribe<ImportRowRecord>('importRows', 2500, setImportRows);
    subscribe<CampaignRecord>('campaigns', 100, setCampaigns);
    subscribe<CampaignRecipientRecord>('campaignRecipients', 2500, setCampaignRecipients);
    subscribe<MessageAttemptRecord>('messageAttempts', 2500, setMessageAttempts);
    subscribe<SenderRecord>('senders', 50, setSenders);
    subscribe<TemplateRecord>('templates', 100, setTemplates, (loaded) => {
      if (loaded.length === 0) {
        // Seed compliant starter template definitions (clearly marked LOCAL_DRAFT until Meta approves)
        void saveTemplateDoc(uid, {
          id: 'tpl_wedding_card_image',
          name: 'wedding_invitation_card',
          language: 'en',
          category: 'MARKETING',
          status: 'LOCAL_DRAFT',
          headerType: 'IMAGE',
          bodyText:
            'Namaste {{1}}, we warmly invite you and your family to celebrate our wedding! Please find our invitation card attached above.',
          footerText: 'With love and gratitude',
          maxMediaCount: 1,
          compatibilityNote:
            'Official WhatsApp Image Header template: supports 1 primary Invitation Card image. Additional photos require a Carousel template or follow-up template.',
        });
        void saveTemplateDoc(uid, {
          id: 'tpl_wedding_carousel_3',
          name: 'wedding_invitation_carousel',
          language: 'en',
          category: 'MARKETING',
          status: 'LOCAL_DRAFT',
          headerType: 'CAROUSEL',
          bodyText:
            'Namaste {{1}}, you are cordially invited to our wedding celebrations! Swipe through our invitation card and moments below.',
          footerText: 'Save the date',
          maxMediaCount: 3,
          compatibilityNote:
            'Official WhatsApp Media Card Carousel template: supports up to 3 image cards (1 Invitation Card + 2 Photos) when approved in Meta Business Manager.',
        });
      }
    });
    subscribe<MediaAssetRecord>('mediaAssets', 20, setMediaAssets);
    subscribe<WebhookEventRecord>('webhookEvents', 500, setWebhookEvents);
    subscribe<AdminSettingsRecord>('adminSettings', 10, (items) => {
      const def = items.find((i) => i.id === 'default') || items[0] || null;
      setAdminSettings(def);
    }, (items) => {
      if (items.length === 0) {
        void saveAdminSettingsDoc(uid, {
          id: 'default',
          weddingTitle: 'Wedding Invitation Manager',
          coupleNames: '',
          eventDate: '',
          venue: '',
          defaultCountryCode: '+91',
          safeSendDelayMs: 3000,
          maxPerMinute: 20,
          autoPauseOnAccountError: true,
        });
      }
    });
    subscribe<AuditLogRecord>('auditLogs', 250, setAuditLogs);

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, isAuthorizedAdmin]);

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Administrator is not signed in.');
    }
    return auth.currentUser.getIdToken();
  }, []);

  const refreshBackendQueue = useCallback(async () => {
    if (!auth.currentUser || !isAuthorizedAdmin) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/campaigns/queue', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { campaigns?: PersistedCampaignJob[] };
      if (Array.isArray(data.campaigns)) {
        for (const job of data.campaigns) {
          await syncQueueJobToFirestore(auth.currentUser.uid, job);
        }
      }
    } catch (err) {
      console.error('Backend queue refresh error:', err);
    }
  }, [isAuthorizedAdmin]);

  // Listen to backend SSE stream for live queue updates while running
  useEffect(() => {
    if (!authReady || !user || !isAuthorizedAdmin) return;
    let es: EventSource | null = null;
    let cancelled = false;

    void (async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        await refreshBackendQueue();
        if (cancelled) return;
        es = new EventSource(`/api/campaigns/stream?token=${encodeURIComponent(token)}`);
        es.onmessage = (ev) => {
          try {
            const payload = JSON.parse(ev.data) as { job?: PersistedCampaignJob };
            if (payload.job && auth.currentUser) {
              void syncQueueJobToFirestore(auth.currentUser.uid, payload.job);
            }
          } catch {
            // ignore ping or malformed event
          }
        };
      } catch {
        // ignore stream setup error
      }
    })();

    return () => {
      cancelled = true;
      if (es) es.close();
    };
  }, [authReady, user, isAuthorizedAdmin, refreshBackendQueue]);

  const signInAdmin = useCallback(async () => {
    setAuthError(null);
    setPopupBlocked(false);
    setUnauthorizedDomainError(false);
    try {
      // Invoke signInWithPopup synchronously with the click event to avoid browser popup blockers
      const cred = await signInWithPopup(auth, googleProvider);
      if (
        !cred.user.emailVerified ||
        cred.user.email?.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
      ) {
        await signOut(auth);
        throw new Error(
          `Unauthorized account (${cred.user.email}). Only the designated administrator (${BOOTSTRAPPED_ADMIN_EMAIL}) can access Wedding Manager.`
        );
      }
      await writeAuditLog(
        cred.user.uid,
        cred.user.email!,
        'ADMIN_LOGIN',
        'admin',
        cred.user.uid,
        'Administrator signed in via verified Google authentication'
      );
    } catch (err) {
      const classified = classifyFirebaseAuthError(err);
      setPopupBlocked(classified.isPopupBlocked);
      setUnauthorizedDomainError(classified.isUnauthorizedDomain);
      setAuthError(classified.userMessage);
      throw new Error(classified.userMessage);
    }
  }, []);

  const signInAdminRedirect = useCallback(async () => {
    setAuthError(null);
    setPopupBlocked(false);
    setUnauthorizedDomainError(false);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      const classified = classifyFirebaseAuthError(err);
      setPopupBlocked(classified.isPopupBlocked);
      setUnauthorizedDomainError(classified.isUnauthorizedDomain);
      setAuthError(classified.userMessage);
      throw new Error(classified.userMessage);
    }
  }, []);

  const logoutAdmin = useCallback(async () => {
    if (auth.currentUser?.email && isAuthorizedAdmin) {
      try {
        await writeAuditLog(
          auth.currentUser.uid,
          auth.currentUser.email,
          'ADMIN_LOGOUT',
          'admin',
          auth.currentUser.uid,
          'Administrator signed out'
        );
      } catch {
        // proceed with signout
      }
    }
    setPopupBlocked(false);
    setUnauthorizedDomainError(false);
    setAuthError(null);
    await signOut(auth);
  }, [isAuthorizedAdmin]);

  const openFilteredView = useCallback((filter: DashboardMetricFilter) => {
    setDashboardFilter(filter);
    if (
      filter === 'failed' ||
      filter === 'unknown_status' ||
      filter === 'manual_review'
    ) {
      setActiveTab('failed');
    } else if (
      filter === 'sent_accepted' ||
      filter === 'delivered' ||
      filter === 'read' ||
      filter === 'pending'
    ) {
      setActiveTab('campaigns');
    } else {
      setActiveTab('contacts');
    }
  }, []);

  const clearDashboardFilter = useCallback(() => {
    setDashboardFilter(null);
  }, []);

  return (
    <WeddingContext.Provider
      value={{
        user,
        authReady,
        isAuthorizedAdmin,
        authError,
        popupBlocked,
        unauthorizedDomainError,
        firestoreOnline,
        activeTab,
        setActiveTab,
        dashboardFilter,
        openFilteredView,
        clearDashboardFilter,
        signInAdmin,
        signInAdminRedirect,
        logoutAdmin,
        getIdToken,
        contacts,
        importJobs,
        importRows,
        campaigns,
        campaignRecipients,
        messageAttempts,
        senders,
        templates,
        mediaAssets,
        webhookEvents,
        adminSettings,
        auditLogs,
        dataLoading,
        refreshBackendQueue,
      }}
    >
      {children}
    </WeddingContext.Provider>
  );
}

export function useWedding() {
  const ctx = useContext(WeddingContext);
  if (!ctx) throw new Error('useWedding must be used inside WeddingProvider');
  return ctx;
}
