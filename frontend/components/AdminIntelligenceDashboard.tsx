'use client';
import { CollectionPanel } from './CollectionPanel';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ClipboardList,
  Database,
  Globe,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { SiteHeader } from './SiteHeader';
import { SiteFooter } from './SiteFooter';
import {
  backendApi,
  clearStoredTokens,
  getStoredTokens,
  type AdminOverviewResponse,
  type BackendUser,
  type BusinessSubmissionRecord,
  type ExtractedFieldRecord,
  type ScrapeJobRecord,
} from '@/lib/backend-api';

type AdminTab = 'overview' | 'submissions' | 'scanner' | 'approvals' | 'staging' | 'verification' | 'audit';

export function AdminIntelligenceDashboard() {
  const [user, setUser] = useState<BackendUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('scanner');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [submissions, setSubmissions] = useState<BusinessSubmissionRecord[]>([]);
  const [businesses, setBusinesses] = useState<
    Array<{
      id: string;
      name: string;
      category: string;
      city?: string | null;
      website?: string | null;
      status: string;
      verificationStatus: string;
      confidenceScore: number;
    }>
  >([]);

  const [scanWebsiteUrl, setScanWebsiteUrl] = useState('');
  // Verification center state
  const [selectedBusinessId, setSelectedBusinessId] = useState<string>('');
  const [verificationData, setVerificationData] = useState<{
    businessId: string;
    businessName: string;
    verificationStatus: string;
    confidenceScore: number;
    conflicts: Array<{ conflictGroupKey: string; distinctValuesCount: number }>;
    extractedFields: ExtractedFieldRecord[];
  } | null>(null);

  const isAdmin = Boolean(
    user && (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN'),
  );

  const loadAllAdminData = useCallback(async () => {
    try {
      const [ov, subs, bizList] = await Promise.all([
        backendApi.getAdminOverview(),
        backendApi.listAdminSubmissions(),
        backendApi.listAdminBusinesses(),
      ]);
      setOverview(ov);
      setSubmissions(subs.items);
      setBusinesses(bizList.items);
    } catch {
      // Ignore individual refresh errors
    }
  }, []);

  useEffect(() => {
    const checkAuth = async () => {
      const { accessToken } = getStoredTokens();
      if (!accessToken) {
        setAuthLoading(false);
        return;
      }
      try {
        const me = await backendApi.me();
        setUser(me);
        if (me.role === 'ADMIN' || me.role === 'SUPER_ADMIN') {
          await loadAllAdminData();
        }
      } catch {
        clearStoredTokens();
        setUser(null);
      } finally {
        setAuthLoading(false);
      }
    };
    void checkAuth();
  }, [loadAllAdminData]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await backendApi.login({
        email: loginEmail,
        password: loginPassword,
      });
      setLoginPassword('');
      setUser(res.user);
      if (res.user.role === 'ADMIN' || res.user.role === 'SUPER_ADMIN') {
        await loadAllAdminData();
      } else {
        setLoginError('Signed in, but this account does not have ADMIN privileges.');
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleApproveSubmission = async (sub: BusinessSubmissionRecord) => {
    await backendApi.approveSubmission(sub.id);
    await loadAllAdminData();
  };

  const handleRejectSubmission = async (sub: BusinessSubmissionRecord) => {
    await backendApi.rejectSubmission(sub.id, 'Rejected by admin during review.');
    await loadAllAdminData();
  };

  const handleLaunchScanFromSubmission = (sub: BusinessSubmissionRecord) => {
    setScanWebsiteUrl(sub.officialWebsite ? sub.officialWebsite : '');
    setActiveTab('scanner');
  };

  const handleLoadVerification = async (businessId: string) => {
    setSelectedBusinessId(businessId);
    const data = await backendApi.getBusinessVerification(businessId);
    setVerificationData(data);
    setActiveTab('verification');
  };

  const handleFieldAction = async (
    fieldId: string,
    action: 'verify' | 'reject',
  ) => {
    if (action === 'verify') {
      await backendApi.verifyField(fieldId);
    } else {
      await backendApi.rejectField(fieldId);
    }
    if (selectedBusinessId) {
      const data = await backendApi.getBusinessVerification(selectedBusinessId);
      setVerificationData(data);
    }
    await loadAllAdminData();
  };

  const handlePublishBusiness = async (businessId: string) => {
    await backendApi.publishBusiness(businessId);
    await loadAllAdminData();
    if (selectedBusinessId === businessId) {
      const data = await backendApi.getBusinessVerification(businessId);
      setVerificationData(data);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F5] text-[#08141E]">
      <SiteHeader />

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#DFDDD0] pb-5 mb-6">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#08141E] text-[#EDE722] text-[11px] font-bold uppercase tracking-wider mb-2">
              <ShieldCheck className="w-3.5 h-3.5" />
              Admin-Only Intelligence Engine (NestJS)
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              EveryView Business Intelligence & Verification
            </h1>
          </div>
          {isAdmin && <button className="text-sm font-semibold" onClick={async()=>{try{await backendApi.logout()}finally{clearStoredTokens();setUser(null);setLoginPassword('')}}}>Sign out</button>}
          {isAdmin && (
            <button
              type="button"
              onClick={() => void loadAllAdminData()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DFDDD0] bg-white text-xs font-bold hover:bg-[#FAF9F5]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Data
            </button>
          )}
        </div>

        {authLoading ? (
          <div className="py-16 text-center text-sm text-[#5A606B]">
            <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
            Connecting to NestJS backend...
          </div>
        ) : !isAdmin ? (
          <div className="max-w-md mx-auto bg-white border border-[#DFDDD0] rounded-2xl p-6 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-extrabold mb-2">
              <Lock className="w-4 h-4 text-[#16B59C]" />
              Administrator Authentication Required
            </div>
            <p className="text-xs text-[#5A606B] mb-4">
              Business collection, submission approval, and verification are enforced on the NestJS
              backend via JWT + ADMIN role guards.
            </p>
            <form onSubmit={handleAdminLogin} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                  Admin Email
                </label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter admin password"
                  className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                />
              </div>
              {loginError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {loginError}
                </div>
              )}
              <button
                type="submit"
                disabled={loginBusy}
                className="w-full py-2.5 rounded-xl bg-[#08141E] text-[#EDE722] text-sm font-bold hover:bg-[#102233] flex items-center justify-center gap-2"
              >
                {loginBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                Sign In as Admin
              </button>
            </form>
          </div>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="flex flex-wrap gap-2 mb-6">
              {(
                [
                  ['overview', 'Overview'],
                  ['submissions', `Submissions (${submissions.filter((s) => s.status === 'PENDING').length})`],
                  ['scanner', 'Collection'],
                  ['approvals','Approval List'],
                  ['staging', `Staging Queue (${businesses.filter((b) => b.status === 'DRAFT').length})`],
                  ['verification', 'Verification Center'],
                  ['audit', 'Audit Logs'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                    activeTab === key
                      ? 'bg-[#08141E] text-[#EDE722]'
                      : 'bg-white border border-[#DFDDD0] text-[#5A606B] hover:text-[#08141E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* TAB: OVERVIEW */}
            {activeTab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      label: 'Total Businesses',
                      value: overview?.metrics.totalBusinesses ?? businesses.length,
                      icon: Building2,
                    },
                    {
                      label: 'Pending Submissions',
                      value: overview?.metrics.pendingSubmissions ?? 0,
                      icon: ClipboardList,
                    },
                    {
                      label: 'Active Scans',
                      value: overview?.metrics.activeScans ?? 0,
                      icon: Activity,
                    },
                    {
                      label: 'Verified Businesses',
                      value: overview?.metrics.verifiedBusinesses ?? 0,
                      icon: ShieldCheck,
                    },
                  ].map((card) => (
                    <div
                      key={card.label}
                      className="bg-white border border-[#DFDDD0] rounded-2xl p-5"
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-[#5A606B] uppercase">
                        <span>{card.label}</span>
                        <card.icon className="w-4 h-4 text-[#16B59C]" />
                      </div>
                      <div className="text-3xl font-extrabold mt-2">{card.value}</div>
                    </div>
                  ))}
                </div>

                <div className="bg-white border border-[#DFDDD0] rounded-2xl p-5">
                  <h2 className="text-base font-extrabold mb-3">Businesses in Pipeline</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#DFDDD0] text-[#5A606B] uppercase">
                        <tr>
                          <th className="py-2 pr-4">Name</th>
                          <th className="py-2 pr-4">Category</th>
                          <th className="py-2 pr-4">Verification</th>
                          <th className="py-2 pr-4">Confidence</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DFDDD0]/60">
                        {businesses.map((b) => (
                          <tr key={b.id}>
                            <td className="py-2.5 pr-4 font-bold">{b.name}</td>
                            <td className="py-2.5 pr-4 text-[#5A606B]">{b.category}</td>
                            <td className="py-2.5 pr-4">{b.verificationStatus}</td>
                            <td className="py-2.5 pr-4">{b.confidenceScore}%</td>
                            <td className="py-2.5 pr-4">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  b.status === 'PUBLISHED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-slate-100 text-slate-800'
                                }`}
                              >
                                {b.status}
                              </span>
                            </td>
                            <td className="py-2.5 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => void handleLoadVerification(b.id)}
                                className="px-2.5 py-1 rounded-lg border border-[#DFDDD0] font-bold hover:bg-[#FAF9F5]"
                              >
                                Verify Fields
                              </button>
                              {b.status !== 'PUBLISHED' && (
                                <button
                                  type="button"
                                  onClick={() => void handlePublishBusiness(b.id)}
                                  className="px-2.5 py-1 rounded-lg bg-[#16B59C] text-[#08141E] font-bold hover:bg-[#1EC7AC]"
                                >
                                  Publish
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {businesses.length === 0 && (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-[#5A606B]">
                              No businesses yet. Approve a submission or run a business scan.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: SUBMISSIONS */}
            {activeTab === 'submissions' && (
              <div className="bg-white border border-[#DFDDD0] rounded-2xl p-6 space-y-4">
                <h2 className="text-lg font-extrabold">User Business Submissions</h2>
                <div className="space-y-3">
                  {submissions.map((sub) => (
                    <div
                      key={sub.id}
                      className="p-4 rounded-xl border border-[#DFDDD0] bg-[#FAF9F5] flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-sm">{sub.businessName}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#08141E] text-[#EDE722]">
                            {sub.status}
                          </span>
                        </div>
                        <div className="text-xs text-[#5A606B]">
                          {sub.category} · {sub.city}, {sub.country} · Submitted by {sub.submitterName} ({sub.submitterEmail})
                        </div>
                        <div className="flex flex-wrap gap-3 text-[11px] text-[#08141E]">
                          {sub.officialWebsite && (
                            <span className="inline-flex items-center gap-1">
                              <Globe className="w-3 h-3 text-[#16B59C]" />
                              {sub.officialWebsite}
                            </span>
                          )}
                          {sub.googleMapsUrl && (
                            <span className="inline-flex items-center gap-1">
                              <Search className="w-3 h-3 text-[#16B59C]" />
                              {sub.googleMapsUrl}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {sub.status === 'PENDING' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleApproveSubmission(sub)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRejectSubmission(sub)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700"
                            >
                              <X className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                        {sub.status === 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => handleLaunchScanFromSubmission(sub)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#08141E] text-[#EDE722] text-xs font-bold hover:bg-[#102233]"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Collect business
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {submissions.length === 0 && (
                    <p className="text-xs text-[#5A606B]">No submissions received yet.</p>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'scanner' && <CollectionPanel key="jobs" initial={scanWebsiteUrl} />}
            {activeTab === 'approvals' && <CollectionPanel key="approvals" initial="" approvals />}
            {activeTab === 'staging' && (
              <div className="bg-white border border-[#DFDDD0] rounded-2xl p-6 space-y-4">
                <div>
                  <h2 className="text-lg font-extrabold">
                    Staging Queue (Pending Admin Review)
                  </h2>
                  <p className="text-xs text-[#5A606B]">
                    This queue contains existing drafts. Review
                    each business, verify fields, and publish the ones you want.
                  </p>
                </div>
                <div className="space-y-3">
                  {businesses
                    .filter((b) => b.status === 'DRAFT')
                    .map((b) => (
                      <div
                        key={b.id}
                        className="p-4 rounded-xl border border-[#DFDDD0] bg-[#FAF9F5] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-extrabold text-sm">{b.name}</div>
                          <div className="text-xs text-[#5A606B]">
                            {b.category} {b.city ? `· ${b.city}` : ''}{' '}
                            {b.website ? `· ${b.website}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleLoadVerification(b.id)}
                            className="px-3 py-1.5 rounded-lg border border-[#DFDDD0] bg-white text-xs font-bold hover:bg-[#FAF9F5]"
                          >
                            Review Fields
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePublishBusiness(b.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#16B59C] text-[#08141E] text-xs font-extrabold hover:bg-[#1EC7AC]"
                          >
                            Approve & Publish
                          </button>
                        </div>
                      </div>
                    ))}
                  {businesses.filter((b) => b.status === 'DRAFT').length === 0 && (
                    <p className="text-xs text-[#5A606B] py-6 text-center">
                      No businesses in the staging queue yet.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* TAB: VERIFICATION CENTER */}
            {activeTab === 'verification' && (
              <div className="bg-white border border-[#DFDDD0] rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold">Verification Center</h2>
                    <p className="text-xs text-[#5A606B]">
                      Review source-attributed extracted fields, resolve conflicts, and publish
                      verified businesses.
                    </p>
                  </div>
                  <select
                    value={selectedBusinessId}
                    onChange={(e) => {
                      if (e.target.value) void handleLoadVerification(e.target.value);
                    }}
                    className="px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-xs font-bold"
                  >
                    <option value="">Select a business...</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.verificationStatus})
                      </option>
                    ))}
                  </select>
                </div>

                {verificationData ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#FAF9F5] border border-[#DFDDD0]">
                      <div>
                        <div className="font-extrabold text-base">
                          {verificationData.businessName}
                        </div>
                        <div className="text-xs text-[#5A606B]">
                          Status: {verificationData.verificationStatus} · Confidence Score:{' '}
                          {verificationData.confidenceScore}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handlePublishBusiness(verificationData.businessId)}
                        className="px-4 py-2 rounded-xl bg-[#16B59C] text-[#08141E] text-xs font-extrabold hover:bg-[#1EC7AC]"
                      >
                        Publish Business
                      </button>
                    </div>

                    {verificationData.conflicts.length > 0 && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        Conflicting values detected in groups:{' '}
                        {verificationData.conflicts.map((c) => c.conflictGroupKey).join(', ')}
                      </div>
                    )}

                    <div className="space-y-2">
                      {verificationData.extractedFields.map((field) => (
                        <div
                          key={field.id}
                          className="p-3.5 rounded-xl border border-[#DFDDD0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="font-bold">
                              [{field.category}] {field.fieldKey}: {field.fieldValue}
                            </div>
                            <div className="text-[11px] text-[#5A606B]">
                              Status: {field.verificationStatus} · Confidence:{' '}
                              {field.confidenceScore}% · Source: {field.source?.sourceUrl || 'Unknown'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleFieldAction(field.id, 'verify')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleFieldAction(field.id, 'reject')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold hover:bg-red-700"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#5A606B] py-8 text-center">
                    Choose a business from the dropdown above to inspect its extracted fields.
                  </p>
                )}
              </div>
            )}

            {/* TAB: AUDIT LOGS */}
            {activeTab === 'audit' && (
              <div className="bg-white border border-[#DFDDD0] rounded-2xl p-6">
                <h2 className="text-lg font-extrabold mb-4 flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#16B59C]" />
                  Recent Audit Logs
                </h2>
                <div className="space-y-2">
                  {(overview?.recentAuditLogs || []).map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl border border-[#DFDDD0] bg-[#FAF9F5] flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-extrabold">{log.action}</span> ·{' '}
                        <span className="text-[#5A606B]">
                          {log.entityType} ({log.entityId || '-'})
                        </span>
                      </div>
                      <div className="text-[11px] text-[#5A606B]">
                        {log.actorEmail || 'system'} ·{' '}
                        {new Date(log.createdAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}
