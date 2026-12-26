'use client';

export type BackendUserRole = 'USER' | 'ADMIN' | 'SUPER_ADMIN';

export interface BackendUser {
  id: string;
  email: string;
  name: string;
  role: BackendUserRole;
  emailVerified: boolean;
}

export interface AuthResponse {
  user: BackendUser;
  accessToken: string;
  refreshToken: string;
}

export interface BusinessSubmissionRecord {
  id: string;
  businessId?: string | null;
  businessName: string;
  googleMapsUrl?: string | null;
  officialWebsite?: string | null;
  canonicalDomain?: string | null;
  category: string;
  country: string;
  city: string;
  description?: string | null;
  submitterName: string;
  submitterEmail: string;
  status: 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string | null;
  duplicateMatchId?: string | null;
  createdAt: string;
  submittedBy?: { id: string; name: string; email: string };
  business?: { id: string; name: string; status: string } | null;
}

export interface ScrapeTaskRecord {
  id: string;
  taskType: string;
  status: string;
  message?: string | null;
  errorMessage?: string | null;
}

export interface ScrapeJobRecord {
  id: string;
  businessId?: string | null;
  submissionId?: string | null;
  targetUrl: string;
  resolvedUrl?: string | null;
  websiteUrl?: string | null;
  placeId?: string | null;
  status:
    | 'QUEUED'
    | 'RUNNING'
    | 'COMPLETED'
    | 'PARTIALLY_COMPLETED'
    | 'FAILED'
    | 'CANCELLED'
    | 'RETRYING';
  progressPercent: number;
  currentStage?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  completedAt?: string | null;
  summaryJson?: Record<string, unknown> | null;
  tasks?: ScrapeTaskRecord[];
  business?: { id: string; name: string; status: string } | null;
}

export interface ExtractedFieldRecord {
  id: string;
  businessId?: string | null;
  category: string;
  fieldKey: string;
  fieldValue: string;
  confidenceScore: number;
  verificationStatus:
    | 'UNVERIFIED'
    | 'SOURCE_FOUND'
    | 'VERIFIED'
    | 'CONFLICTED'
    | 'REJECTED';
  conflictGroupKey?: string | null;
  source?: {
    id: string;
    sourceType: string;
    sourceUrl: string;
    sourceTitle?: string | null;
  } | null;
}

export interface AdminOverviewResponse {
  metrics: {
    totalBusinesses: number;
    publishedBusinesses: number;
    verifiedBusinesses: number;
    pendingSubmissions: number;
    activeScans: number;
    totalScans: number;
  };
  recentAuditLogs: Array<{
    id: string;
    actorEmail?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    createdAt: string;
  }>;
}

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, '') || '/api/v1';

const ACCESS_TOKEN_KEY = 'evereview_nest_access_token';
const REFRESH_TOKEN_KEY = 'evereview_nest_refresh_token';

export function getStoredTokens(): {
  accessToken: string | null;
  refreshToken: string | null;
} {
  if (typeof window === 'undefined') {
    return { accessToken: null, refreshToken: null };
  }
  return {
    accessToken: localStorage.getItem(ACCESS_TOKEN_KEY),
    refreshToken: localStorage.getItem(REFRESH_TOKEN_KEY),
  };
}

export function setStoredTokens(accessToken: string, refreshToken: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

export function clearStoredTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOnAuth = true,
): Promise<T> {
  const { accessToken, refreshToken } = getStoredTokens();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && retryOnAuth && refreshToken) {
    const refreshed = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (refreshed.ok) {
      const refJson = (await refreshed.json()) as { data?: AuthResponse };
      if (refJson?.data?.accessToken && refJson?.data?.refreshToken) {
        setStoredTokens(refJson.data.accessToken, refJson.data.refreshToken);
        return apiRequest<T>(path, options, false);
      }
    }
    clearStoredTokens();
  }

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    data?: T;
    message?: string | string[];
    error?: string;
  };

  if (!res.ok || json.ok === false) {
    const msg = Array.isArray(json.message)
      ? json.message.join(', ')
      : json.message || json.error || `Request failed (HTTP ${res.status})`;
    throw new Error(msg);
  }

  return (json.data !== undefined ? json.data : (json as unknown as T));
}

export const backendApi = {
  // Auth
  async register(payload: { name: string; email: string; password: string }) {
    const data = await apiRequest<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setStoredTokens(data.accessToken, data.refreshToken);
    return data;
  },

  async login(payload: { email: string; password: string }) {
    const data = await apiRequest<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setStoredTokens(data.accessToken, data.refreshToken);
    return data;
  },

  async logout() {
    const { refreshToken } = getStoredTokens();
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } finally {
      clearStoredTokens();
    }
  },

  me() {
    return apiRequest<BackendUser>('/auth/me');
  },

  // Submissions (User)
  createSubmission(payload: {
    businessName: string;
    googleMapsUrl?: string;
    officialWebsite?: string;
    category: string;
    country: string;
    city: string;
    description?: string;
    submitterName: string;
    submitterEmail: string;
  }) {
    return apiRequest<{
      submission: BusinessSubmissionRecord;
      possibleDuplicate: { id: string; name: string; status: string } | null;
    }>('/submissions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getMySubmissions() {
    return apiRequest<BusinessSubmissionRecord[]>('/submissions/my');
  },

  // Admin Overview & Audit
  getAdminOverview() {
    return apiRequest<AdminOverviewResponse>('/admin/overview');
  },

  getAuditLogs(page = 1) {
    return apiRequest<{
      items: AdminOverviewResponse['recentAuditLogs'];
      total: number;
    }>(`/admin/audit-logs?page=${page}&limit=25`);
  },

  // Admin Submissions
  listAdminSubmissions(status?: string) {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiRequest<{ items: BusinessSubmissionRecord[]; total: number }>(
      `/admin/submissions${qs}`,
    );
  },

  approveSubmission(id: string, reviewNotes?: string) {
    return apiRequest<BusinessSubmissionRecord>(`/admin/submissions/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ reviewNotes }),
    });
  },

  rejectSubmission(id: string, reviewNotes?: string) {
    return apiRequest<BusinessSubmissionRecord>(`/admin/submissions/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reviewNotes }),
    });
  },

  // Admin Business Intelligence & Scraper
  startScan(payload: {
    targetUrl: string;
    websiteUrl?: string;
    businessId?: string;
    submissionId?: string;
    maxPages?: number;
    maxDepth?: number;
  }) {
    return apiRequest<ScrapeJobRecord>('/admin/business-intelligence/scans', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listScans() {
    return apiRequest<{ items: ScrapeJobRecord[]; total: number }>(
      '/admin/business-intelligence/scans',
    );
  },

  listStagingBusinesses() {
    return apiRequest<{
      items: Array<{
        id: string;
        name: string;
        category: string;
        city?: string | null;
        website?: string | null;
        primaryPhone?: string | null;
        primaryEmail?: string | null;
        status: string;
        verificationStatus: string;
        createdAt: string;
        _count?: { extractedFields: number };
      }>;
      total: number;
    }>('/admin/business-intelligence/scans/staging');
  },

  getScanProgress(id: string) {
    return apiRequest<ScrapeJobRecord>(
      `/admin/business-intelligence/scans/${id}/progress`,
    );
  },

  getScanResults(id: string) {
    return apiRequest<
      ScrapeJobRecord & {
        pages?: Array<{
          id: string;
          url: string;
          pageType: string;
          title?: string | null;
          engineUsed: string;
        }>;
        extractedFields?: ExtractedFieldRecord[];
      }
    >(`/admin/business-intelligence/scans/${id}/results`);
  },

  cancelScan(id: string) {
    return apiRequest<ScrapeJobRecord>(
      `/admin/business-intelligence/scans/${id}/cancel`,
      { method: 'POST' },
    );
  },

  retryScan(id: string) {
    return apiRequest<ScrapeJobRecord>(
      `/admin/business-intelligence/scans/${id}/retry`,
      { method: 'POST' },
    );
  },

  // Admin Businesses & Verification
  listAdminBusinesses() {
    return apiRequest<{
      items: Array<{
        id: string;
        name: string;
        category: string;
        city?: string | null;
        website?: string | null;
        status: string;
        verificationStatus: string;
        confidenceScore: number;
      }>;
      total: number;
    }>('/admin/businesses');
  },

  getBusinessVerification(businessId: string) {
    return apiRequest<{
      businessId: string;
      businessName: string;
      verificationStatus: string;
      confidenceScore: number;
      conflicts: Array<{ conflictGroupKey: string; distinctValuesCount: number }>;
      extractedFields: ExtractedFieldRecord[];
    }>(`/admin/businesses/${businessId}/verification`);
  },

  verifyField(fieldId: string, notes?: string) {
    return apiRequest<ExtractedFieldRecord>(`/admin/extracted-fields/${fieldId}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ notes, applyToBusiness: true }),
    });
  },

  rejectField(fieldId: string, notes?: string) {
    return apiRequest<ExtractedFieldRecord>(`/admin/extracted-fields/${fieldId}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ notes }),
    });
  },

  publishBusiness(businessId: string) {
    return apiRequest(`/admin/businesses/${businessId}/publish`, {
      method: 'POST',
    });
  },
};
