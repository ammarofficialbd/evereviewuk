'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Send,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { SiteHeader } from './SiteHeader';
import { SiteFooter } from './SiteFooter';
import {
  backendApi,
  clearStoredTokens,
  getStoredTokens,
  type BackendUser,
  type BusinessSubmissionRecord,
} from '@/lib/backend-api';
import { BUSINESS_CATEGORIES } from '@/lib/types';

export function BusinessSubmissionPortal() {
  const [user, setUser] = useState<BackendUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [businessName, setBusinessName] = useState('');
  const [googleMapsUrl, setGoogleMapsUrl] = useState('');
  const [officialWebsite, setOfficialWebsite] = useState('');
  const [category, setCategory] = useState<string>(BUSINESS_CATEGORIES[0]);
  const [country, setCountry] = useState('Bangladesh');
  const [city, setCity] = useState('');
  const [description, setDescription] = useState('');
  const [submitterName, setSubmitterName] = useState('');
  const [submitterEmail, setSubmitterEmail] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<{
    submission: BusinessSubmissionRecord;
    possibleDuplicate: { id: string; name: string; status: string } | null;
  } | null>(null);

  const [mySubmissions, setMySubmissions] = useState<BusinessSubmissionRecord[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);

  useEffect(() => {
  const loadSessionAndSubmissions = async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setAuthLoading(false);
      return;
    }
    try {
      const me = await backendApi.me();
      setUser(me);
      setSubmitterName((prev) => prev || me.name);
      setSubmitterEmail((prev) => prev || me.email);
      setLoadingSubs(true);
      const list = await backendApi.getMySubmissions();
      setMySubmissions(list);
    } catch {
      clearStoredTokens();
      setUser(null);
    } finally {
      setAuthLoading(false);
      setLoadingSubs(false);
    }
  };

    void loadSessionAndSubmissions();
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res =
        authMode === 'login'
          ? await backendApi.login({ email: authEmail, password: authPassword })
          : await backendApi.register({
              name: authName,
              email: authEmail,
              password: authPassword,
            });
      setUser(res.user);
      setSubmitterName(res.user.name);
      setSubmitterEmail(res.user.email);
      const list = await backendApi.getMySubmissions();
      setMySubmissions(list);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await backendApi.logout();
    setUser(null);
    setMySubmissions([]);
  };

  const handleSubmitBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const res = await backendApi.createSubmission({
        businessName,
        googleMapsUrl: googleMapsUrl.trim() || undefined,
        officialWebsite: officialWebsite.trim() || undefined,
        category,
        country,
        city,
        description: description.trim() || undefined,
        submitterName,
        submitterEmail,
      });
      setSubmitSuccess(res);
      setBusinessName('');
      setGoogleMapsUrl('');
      setOfficialWebsite('');
      setCity('');
      setDescription('');
      const list = await backendApi.getMySubmissions();
      setMySubmissions(list);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not submit business.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F5] text-[#08141E]">
      <SiteHeader />

      <main className="flex-1 max-w-[1140px] w-full mx-auto px-4 sm:px-6 py-10">
        <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#DFDDD0] pb-6">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#08141E] text-[#EDE722] text-[11px] font-bold uppercase tracking-wider mb-3">
              <Building2 className="w-3.5 h-3.5" />
              Community Business Submission
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight">
              Submit a Business to EveryView
            </h1>
            <p className="text-sm text-[#5A606B] mt-1.5 max-w-2xl">
              Suggest a business with its Google Maps link or official website. Submissions enter
              the Admin verification queue—only authorized administrators can trigger background
              data verification and scraping.
            </p>
          </div>
          {user && (
            <div className="flex items-center gap-3 bg-white border border-[#DFDDD0] rounded-xl px-4 py-2.5">
              <div className="text-right">
                <div className="text-xs font-bold">{user.name}</div>
                <div className="text-[11px] text-[#5A606B]">{user.role}</div>
              </div>
              {(user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') && (
                <Link
                  href="/admin/intelligence"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#16B59C] text-[#08141E] text-xs font-bold hover:bg-[#1EC7AC]"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin Engine
                </Link>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFDDD0] text-xs font-semibold hover:bg-[#FAF9F5]"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          )}
        </div>

        {authLoading ? (
          <div className="flex items-center justify-center py-16 text-sm text-[#5A606B]">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Checking NestJS API session...
          </div>
        ) : !user ? (
          <div className="max-w-md mx-auto bg-white border border-[#DFDDD0] rounded-2xl p-6 shadow-sm">
            <div className="flex gap-2 mb-5 p-1 bg-[#FAF9F5] rounded-xl border border-[#DFDDD0]">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError(null);
                }}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-colors ${
                  authMode === 'login'
                    ? 'bg-[#08141E] text-[#EDE722]'
                    : 'text-[#5A606B] hover:text-[#08141E]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError(null);
                }}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-colors ${
                  authMode === 'register'
                    ? 'bg-[#08141E] text-[#EDE722]'
                    : 'text-[#5A606B] hover:text-[#08141E]'
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {authMode === 'register' && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Rafiq Hasan"
                    className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="you@example.com"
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
                  minLength={8}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                />
              </div>

              {authError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-xl bg-[#08141E] text-[#EDE722] text-sm font-bold hover:bg-[#102233] flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : authMode === 'login' ? (
                  <LogIn className="w-4 h-4" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                {authMode === 'login' ? 'Sign In to Submit' : 'Register & Continue'}
              </button>
            </form>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Submission Form */}
            <div className="lg:col-span-7 bg-white border border-[#DFDDD0] rounded-2xl p-6 shadow-sm">
              <h2 className="text-lg font-extrabold mb-4">Business Details</h2>
              <form onSubmit={handleSubmitBusiness} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Business Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="e.g. Star Kabab & Restaurant"
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Category *
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    >
                      {BUSINESS_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      City *
                    </label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="e.g. Dhaka"
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Country *
                    </label>
                    <input
                      type="text"
                      required
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="Bangladesh"
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Official Website
                    </label>
                    <div className="relative">
                      <Globe className="w-4 h-4 text-[#5A606B] absolute left-3 top-2.5" />
                      <input
                        type="url"
                        value={officialWebsite}
                        onChange={(e) => setOfficialWebsite(e.target.value)}
                        placeholder="https://business.com"
                        className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                      />
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Google Maps Share Link
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-[#5A606B] absolute left-3 top-2.5" />
                      <input
                        type="url"
                        value={googleMapsUrl}
                        onChange={(e) => setGoogleMapsUrl(e.target.value)}
                        placeholder="https://maps.app.goo.gl/..."
                        className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                      />
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Description
                    </label>
                    <textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Brief overview of products, services, or branch details..."
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Your Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={submitterName}
                      onChange={(e) => setSubmitterName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider mb-1">
                      Your Email *
                    </label>
                    <input
                      type="email"
                      required
                      value={submitterEmail}
                      onChange={(e) => setSubmitterEmail(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
                    />
                  </div>
                </div>

                {submitError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                    {submitError}
                  </div>
                )}

                {submitSuccess && (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Submission queued as PENDING ({submitSuccess.submission.id})
                    </div>
                    {submitSuccess.possibleDuplicate && (
                      <div className="flex items-center gap-1.5 text-amber-800 pt-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        Possible existing match detected: {submitSuccess.possibleDuplicate.name}. Admin will verify before publishing.
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 rounded-xl bg-[#08141E] text-[#EDE722] text-sm font-bold hover:bg-[#102233] flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  Submit for Admin Review
                </button>
              </form>
            </div>

            {/* My Submissions */}
            <div className="lg:col-span-5 bg-white border border-[#DFDDD0] rounded-2xl p-6 shadow-sm h-fit">
              <h2 className="text-lg font-extrabold mb-4 flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#16B59C]" />
                My Submissions ({mySubmissions.length})
              </h2>
              {loadingSubs ? (
                <div className="py-8 text-center text-xs text-[#5A606B]">
                  Loading submissions...
                </div>
              ) : mySubmissions.length === 0 ? (
                <p className="text-xs text-[#5A606B] py-6">
                  You have not submitted any businesses yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {mySubmissions.map((sub) => (
                    <div
                      key={sub.id}
                      className="p-3.5 rounded-xl border border-[#DFDDD0] bg-[#FAF9F5]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm">{sub.businessName}</div>
                          <div className="text-[11px] text-[#5A606B]">
                            {sub.category} · {sub.city}, {sub.country}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                            sub.status === 'APPROVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : sub.status === 'REJECTED'
                                ? 'bg-red-100 text-red-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {sub.status}
                        </span>
                      </div>
                      {sub.reviewNotes && (
                        <p className="text-[11px] text-[#5A606B] mt-2 border-t border-[#DFDDD0] pt-1.5">
                          Note: {sub.reviewNotes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}
