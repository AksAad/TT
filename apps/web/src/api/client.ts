// Typed API client for the Verakis API.
// Single fetch wrapper: attaches bearer token, normalizes structured errors,
// redirects to /login on 401.

import type {
  AccountDetailResponse,
  AccountListResponse,
  AgentInfo,
  AgentRun,
  ApiErrorBody,
  AuditCategoriesResponse,
  AuditResponse,
  AuditSummariesBatchResponse,
  AuditSummary,
  BriefingResponse,
  BulkGenerateOutreachResult,
  BulkScheduleCallsResult,
  ChurnDefinition,
  ChurnDefinitionsResponse,
  DashboardHeaderMetrics,
  ExecutiveSummary,
  GoogleStartResponse,
  GoogleStatus,
  ProposalsResponse,
  ProposalApprovalResponse,
  MrrForecastResponse,
  OutreachDeliveryResponse,
  ScheduleCallRequest,
  ScheduleCallResponse,
  ScheduledCall,
  UserPreferences,
  CsvUploadResult,
  DriftReport,
  IntegrationsResponse,
  Integration,
  LoginResponse,
  MrrAtRiskReport,
  OutreachDraft,
  RiskScoreSummary,
  SegmentDimension,
  SegmentReport,
  Settings,
  SyncResult,
  Task,
  TaskPriority,
  TaskStatus,
  User,
  ApprovalPolicy,
  NewApprovalPolicy,
  InboxItem,
  ConnectorHealthSnapshot,
  ConnectorHealthReport,
} from "./types";

declare global { interface Window { readonly verakisApiBase: string } }
export const API_BASE: string =
  location.protocol === "verakis:" ? window.verakisApiBase :
  (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:4000";

const TOKEN_KEY = "verakis.token";
const USER_KEY = "verakis.user";
export function workspaceHeaders(): Record<string,string> {
  const id=window.desktopWorkspace?.workspaceId;
  return id ? {"X-Verakis-Workspace":id} : {};
}
// Retire the recovered persistent browser credentials on first launch.
localStorage.removeItem(TOKEN_KEY);
localStorage.removeItem(USER_KEY);

export class ApiError extends Error {
  code: string;
  details?: unknown;
  recovery?: string;
  retryable: boolean;
  requestId?: string;
  status: number;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message || `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = body.code || "UNKNOWN";
    this.details = body.details;
    this.recovery = body.recovery;
    this.retryable = body.retryable ?? false;
    this.requestId = body.requestId;
  }
}

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): User | null {
  const raw = sessionStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

export function setSession(token: string, user: User): void {
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
}

function redirectToLogin(): void {
  clearSession();
  if (window.location.pathname !== "/login") {
    window.location.assign("/login");
  }
}

export async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { method = "GET", body, auth = true } = options;
  const headers=workspaceHeaders();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const token = getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      redirect:"error", credentials:"omit",
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "Could not reach the Verakis API.",
      recovery: "Check that the API server is running and your network connection is active.",
      retryable: true,
    });
  }

  if (res.status === 401 && auth) {
    redirectToLogin();
    throw new ApiError(401, {
      code: "UNAUTHORIZED",
      message: "Your session has expired.",
      recovery: "Sign in again to continue.",
      retryable: false,
    });
  }

  if (!res.ok) {
    let errBody: ApiErrorBody;
    try {
      const parsed = (await res.json()) as Partial<ApiErrorBody> & { error?: ApiErrorBody };
      errBody = (parsed.error ?? parsed) as ApiErrorBody;
      if (!errBody.message) {
        errBody = { code: "HTTP_ERROR", message: `Request failed with status ${res.status}.`, retryable: res.status >= 500 };
      }
    } catch {
      errBody = {
        code: "HTTP_ERROR",
        message: `Request failed with status ${res.status}.`,
        retryable: res.status >= 500,
      };
    }
    throw new ApiError(res.status, errBody);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const api = {
  // Auth
  login(email: string, password: string): Promise<LoginResponse> {
    return request("/api/v1/auth/login", { method: "POST", body: { email, password }, auth: false });
  },

  // Briefing
  getBriefing(): Promise<BriefingResponse> {
    return request("/api/v1/briefing");
  },

  // Accounts
  getAccounts(params: { search?: string; sort?: string; category?: string; page?: number; pageSize?: number }): Promise<AccountListResponse> {
    return request(`/api/v1/accounts${qs(params)}`);
  },
  getAccount(id: string): Promise<AccountDetailResponse> {
    return request(`/api/v1/accounts/${encodeURIComponent(id)}`);
  },
  recalculateRisk(accountId: string): Promise<RiskScoreSummary> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/risk/recalculate`, { method: "POST" });
  },

  // Outreach
  generateOutreach(accountId: string): Promise<OutreachDraft> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/outreach/generate`, { method: "POST" });
  },
  updateOutreach(id: string, patch: { subject?: string; body?: string }): Promise<OutreachDraft> {
    return request(`/api/v1/outreach/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
  },
  approveOutreach(
    accountId: string,
    body: { outreachId: string; decision: "approved" | "rejected"; note?: string },
  ): Promise<OutreachDraft> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/outreach/approve`, { method: "POST", body });
  },

  // Tasks
  getTasks(params: { accountId?: string; status?: string } = {}): Promise<{ items: Task[] }> {
    return request(`/api/v1/tasks${qs(params)}`);
  },
  createTask(body: {
    accountId: string;
    title: string;
    description?: string;
    priority: TaskPriority;
    dueDate?: string;
    suggestedOwner?: string;
  }): Promise<Task> {
    return request("/api/v1/tasks", { method: "POST", body });
  },
  deleteTask(id: string) {
    return request<void>("/api/v1/tasks/" + encodeURIComponent(id), {method:"DELETE"});
  },
  updateTask(id: string, patch: { title?:string; description?:string; suggestedOwner?:string|null; status?: TaskStatus; priority?: TaskPriority; dueDate?: string }): Promise<Task> {
    return request(`/api/v1/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
  },

  // Agents
  getAgents(): Promise<{ items: AgentInfo[] }> {
    return request("/api/v1/agents");
  },
  runAgent(id: string,accountId?:string): Promise<AgentRun> {
    return request(`/api/v1/agents/${encodeURIComponent(id)}/run`, { method: "POST",body:accountId?{accountId}:undefined });
  },
  getAgentRuns(agentId?: string): Promise<{ items: AgentRun[] }> {
    return request(`/api/v1/agents/runs${qs({ agentId })}`);
  },

  // Reports
  getDriftReports(): Promise<{ items: DriftReport[] }> {
    return request("/api/v1/reports/drift");
  },
  getSegmentReports(dimension: SegmentDimension): Promise<{ items: SegmentReport[] }> {
    return request(`/api/v1/reports/segments${qs({ dimension })}`);
  },
  getMrrAtRisk(): Promise<MrrAtRiskReport> {
    return request("/api/v1/reports/mrr-at-risk");
  },

  // Integrations
  getIntegrations(): Promise<IntegrationsResponse> {
    return request("/api/v1/integrations");
  },
  createIntegration(body: { connectorId: string; name: string; settings: Record<string, unknown> }): Promise<Integration> {
    return request("/api/v1/integrations", { method: "POST", body });
  },
  updateIntegration(id: string, patch: { enabled?: boolean }): Promise<Integration> {
    return request(`/api/v1/integrations/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
  },
  syncIntegration(id: string): Promise<SyncResult> {
    return request(`/api/v1/integrations/${encodeURIComponent(id)}/sync`, { method: "POST" });
  },
  uploadCsv(content: string): Promise<CsvUploadResult> {
    return request("/api/v1/integrations/csv/upload", { method: "POST", body: { content } });
  },

  // Audit
  getAudit(params: {
    accountId?: string;
    action?: string;
    actorId?: string;
    categories?: string;
    page?: number;
    pageSize?: number;
  }): Promise<AuditResponse> {
    return request(`/api/v1/audit${qs(params)}`);
  },
  getAuditCategories(): Promise<AuditCategoriesResponse> {
    return request("/api/v1/audit/categories");
  },

  // Dashboard header / forecast
  getHeaderMetrics(): Promise<DashboardHeaderMetrics> {
    return request("/api/v1/dashboard/header-metrics");
  },
  getMrrForecast(): Promise<MrrForecastResponse> {
    return request("/api/v1/dashboard/mrr-forecast");
  },

  // Churn definitions
  getChurnDefinitions(): Promise<ChurnDefinitionsResponse> {
    return request("/api/v1/churn-definitions");
  },
  createChurnDefinition(body: { name: string; description: string; rule: string; active?: boolean }): Promise<ChurnDefinition> {
    return request("/api/v1/churn-definitions", { method: "POST", body });
  },
  updateChurnDefinition(id: string, patch: Partial<{ name: string; description: string; rule: string; active: boolean }>): Promise<ChurnDefinition> {
    return request(`/api/v1/churn-definitions/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
  },
  activateChurnDefinition(id: string): Promise<ChurnDefinition> {
    return request(`/api/v1/churn-definitions/${encodeURIComponent(id)}/activate`, { method: "POST" });
  },
  deleteChurnDefinition(id: string): Promise<void> {
    return request(`/api/v1/churn-definitions/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  // Settings
  getSettings(): Promise<Settings> {
    return request("/api/v1/settings");
  },
  updateSettings(patch: Partial<Pick<Settings, "outreachRiskThreshold" | "criticalRiskThreshold">>): Promise<Settings> {
    return request("/api/v1/settings", { method: "PATCH", body: patch });
  },

  // Dashboard / executive summary
  getExecutiveSummary(): Promise<ExecutiveSummary> {
    return request("/api/v1/dashboard/executive-summary");
  },
  refreshExecutiveSummary(): Promise<ExecutiveSummary> {
    return request("/api/v1/dashboard/executive-summary/refresh", { method: "POST" });
  },

  // Google OAuth
  getGoogleStatus(): Promise<GoogleStatus> {
    return request("/api/v1/auth/google/status");
  },
  startGoogleConnect(returnTo: string): Promise<GoogleStartResponse> {
    return request("/api/v1/auth/google/start", { method: "POST", body: { returnTo } });
  },
  disconnectGoogle(): Promise<{ ok: boolean }> {
    return request("/api/v1/auth/google/disconnect", { method: "POST" });
  },

  // Action proposals (ADR-004 Phase 2)
  getProposals(accountId: string): Promise<ProposalsResponse> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/proposals`);
  },
  generateProposals(accountId: string): Promise<ProposalsResponse> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/proposals`, { method: "POST" });
  },
  approveProposal(proposalId: string, note?: string): Promise<ProposalApprovalResponse> {
    return request(`/api/v1/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: "POST",
      body: { note },
    });
  },
  rejectProposal(proposalId: string, reason: string): Promise<ProposalApprovalResponse> {
    return request(`/api/v1/proposals/${encodeURIComponent(proposalId)}/reject`, {
      method: "POST",
      body: { reason },
    });
  },
  approveProposalWithEdit(
    proposalId: string,
    payload: Record<string, unknown>,
    note?: string,
  ): Promise<ProposalApprovalResponse> {
    return request(`/api/v1/proposals/${encodeURIComponent(proposalId)}/approve-with-edit`, {
      method: "POST",
      body: { payload, note },
    });
  },
  getInbox(status?: "pending" | "approved" | "rejected" | "blocked" | "all"): Promise<{
    items: InboxItem[];
  }> {
    return request(`/api/v1/inbox${qs({ status: status ?? "pending" })}`);
  },

  // Approval policies (Phase B)
  listApprovalPolicies(): Promise<{ items: ApprovalPolicy[] }> {
    return request("/api/v1/approval-policies");
  },
  createApprovalPolicy(body: NewApprovalPolicy): Promise<ApprovalPolicy> {
    return request("/api/v1/approval-policies", { method: "POST", body });
  },
  deleteApprovalPolicy(id: string): Promise<{ ok: true }> {
    return request(`/api/v1/approval-policies/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  // Connector health (Phase A)
  getConnectorHealth(): Promise<{ items: ConnectorHealthSnapshot[] }> {
    return request("/api/v1/connector-health");
  },
  probeConnectorHealth(): Promise<{ items: ConnectorHealthReport[] }> {
    return request("/api/v1/connector-health/probe", { method: "POST" });
  },

  // Scheduled calls
  scheduleCall(accountId: string, body: ScheduleCallRequest): Promise<ScheduleCallResponse> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/schedule-call`, {
      method: "POST",
      body,
    });
  },
  getScheduledCalls(accountId: string): Promise<{ items: ScheduledCall[] }> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}/calls`);
  },

  // Outreach delivery
  deliverOutreach(
    outreachId: string,
    body: { channel: "gmail" | "outlook_mailto"; to: string },
  ): Promise<OutreachDeliveryResponse> {
    return request(`/api/v1/outreach/${encodeURIComponent(outreachId)}/deliver`, {
      method: "POST",
      body,
    });
  },

  // Audit summaries
  getAuditSummary(id: string): Promise<AuditSummary> {
    return request(`/api/v1/audit/${encodeURIComponent(id)}/summary`);
  },
  getAuditSummariesBatch(auditIds: string[]): Promise<AuditSummariesBatchResponse> {
    return request("/api/v1/audit/summaries", { method: "POST", body: { auditIds } });
  },

  // User preferences
  getPreferences(): Promise<UserPreferences> {
    return request("/api/v1/me/preferences");
  },
  updatePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    return request("/api/v1/me/preferences", { method: "PATCH", body: patch });
  },

  // Bulk actions
  bulkGenerateOutreach(body: { minScore?: number } = {}): Promise<BulkGenerateOutreachResult> {
    return request("/api/v1/bulk/generate-outreach", { method: "POST", body });
  },
  bulkScheduleCalls(
    body: { minScore?: number; timezone?: string; extraAttendees?: string[] } = {},
  ): Promise<BulkScheduleCallsResult> {
    return request("/api/v1/bulk/schedule-calls", { method: "POST", body });
  },
};
