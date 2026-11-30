export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4014/api/v1';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'viewer' | 'content_editor' | 'media_ops' | 'subscription_support' | 'admin';
  subscription?: {
    plan_id: string;
    plan_name: string;
    status: string;
    current_period_end: string;
    max_concurrent_streams: number;
    max_resolution: string;
  } | null;
}

export interface CatalogTitle {
  id: string;
  slug: string;
  title: string;
  synopsis: string;
  category: string;
  tags: string[];
  release_year: number;
  maturity_rating: string;
  duration_seconds: number;
  poster_url: string;
  backdrop_url: string;
  required_plan: 'basic' | 'standard' | 'ultra';
  status: string;
  featured: boolean;
  watchProgress?: {
    position_seconds: number;
    duration_seconds: number;
    completed: boolean;
  } | null;
  score?: number;
  reason?: string;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Request failed with status ${res.status}`;
    const errCode = data?.error?.code || 'API_ERROR';
    const error = new Error(errMsg) as Error & { code?: string; status?: number };
    error.code = errCode;
    error.status = res.status;
    throw error;
  }
  return data as T;
}
