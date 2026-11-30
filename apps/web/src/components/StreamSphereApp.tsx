'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Plus,
  Check,
  Search,
  ShieldAlert,
  Film,
  Layers,
  Activity,
  LogOut,
  RefreshCw,
  Upload,
  Tv,
  AlertTriangle,
  Trash2,
  Info,
  X,
  Headphones,
  History,
} from 'lucide-react';
import { apiFetch, CatalogTitle, UserProfile } from '@/lib/api';

const QUICK_ACCOUNTS = [
  { label: 'Viewer (Standard)', email: 'viewer@streamsphere.local' },
  { label: 'Expired Account', email: 'expired@streamsphere.local' },
  { label: 'Content Editor', email: 'editor@streamsphere.local' },
  { label: 'Media Ops', email: 'ops@streamsphere.local' },
  { label: 'Sub Support', email: 'support@streamsphere.local' },
  { label: 'Administrator', email: 'admin@streamsphere.local' },
];

type TabKey = 'discover' | 'playlists' | 'membership' | 'studio' | 'support';

function formatRuntime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export default function StreamSphereApp() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('discover');

  const [email, setEmail] = useState('viewer@streamsphere.local');
  const [password, setPassword] = useState('StreamPass2026!');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [catalog, setCatalog] = useState<CatalogTitle[]>([]);
  const [watchHistory, setWatchHistory] = useState<any[]>([]);
  const [recommendations, setRecommendations] = useState<CatalogTitle[]>([]);
  const [recStrategy, setRecStrategy] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTitle, setSelectedTitle] = useState<CatalogTitle | null>(null);
  const [detailModal, setDetailModal] = useState<{
    content: CatalogTitle;
    assets: any[];
  } | null>(null);

  const [playbackState, setPlaybackState] = useState<{
    sessionId: string;
    playbackToken: string;
    streamManifestUrl: string;
    fallbackMp4Url: string;
    renditions: { profile: string; bitrate_kbps: number; resolution: string }[];
    resumePositionSeconds: number;
  } | null>(null);
  const [playbackError, setPlaybackError] = useState<{ code: string; message: string } | null>(null);
  const [activeProfile, setActiveProfile] = useState('1080p');
  const [manifestLog, setManifestLog] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [playlists, setPlaylists] = useState<any[]>([]);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [plans, setPlans] = useState<any[]>([]);
  const [activeSessions, setActiveSessions] = useState<any[]>([]);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const [jobs, setJobs] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [subscribers, setSubscribers] = useState<any[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [newSynopsis, setNewSynopsis] = useState('');
  const [newCategory, setNewCategory] = useState('Documentary');
  const [newRequiredPlan, setNewRequiredPlan] = useState<'basic' | 'standard' | 'ultra'>('standard');
  const [uploadContentId, setUploadContentId] = useState('');
  const [uploadFilename, setUploadFilename] = useState('arctic-telemetry-cut-v2.mp4');

  const deviceFingerprint = useMemo(() => {
    if (typeof window === 'undefined') return 'ssr-browser';
    let fp = window.localStorage.getItem('ss_device_fp');
    if (!fp) {
      fp = `web-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem('ss_device_fp', fp);
    }
    return fp;
  }, []);

  async function loadCatalog(currentToken: string | null) {
    const params = new URLSearchParams();
    if (selectedCategory !== 'All') params.set('category', selectedCategory);
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (currentToken) params.set('includeAll', 'true');
    const data = await apiFetch<{ items: CatalogTitle[] }>(`/catalog?${params.toString()}`, {
      token: currentToken,
    });
    setCatalog(data.items);
    if (!selectedTitle && data.items.length > 0) {
      setSelectedTitle(data.items[0]);
    }
  }

  async function loadAuthenticatedData(currentToken: string) {
    const [meData, plData, planData, recData, histData] = await Promise.all([
      apiFetch<{ user: any; subscription: any; activeSessions: any[] }>('/me', { token: currentToken }),
      apiFetch<{ playlists: any[] }>('/playlists', { token: currentToken }),
      apiFetch<{ plans: any[] }>('/subscriptions/plans', { token: currentToken }),
      apiFetch<{ recommendations: CatalogTitle[]; strategy: string }>('/recommendations', {
        token: currentToken,
      }),
      apiFetch<{ history: any[] }>('/watch-history', { token: currentToken }),
    ]);

    setUser({
      id: meData.user.id,
      email: meData.user.email,
      fullName: meData.user.full_name,
      role: meData.user.role,
      subscription: meData.subscription,
    });
    setActiveSessions(meData.activeSessions || []);
    setPlaylists(plData.playlists || []);
    setPlans(planData.plans || []);
    setRecommendations(recData.recommendations || []);
    setRecStrategy(recData.strategy || '');
    setWatchHistory(histData.history || []);

    if (['content_editor', 'media_ops', 'admin'].includes(meData.user.role)) {
      const [jobData, analyticsData] = await Promise.all([
        apiFetch<{ jobs: any[] }>('/admin/jobs', { token: currentToken }),
        apiFetch<any>('/admin/analytics', { token: currentToken }).catch(() => null),
      ]);
      setJobs(jobData.jobs || []);
      setAnalytics(analyticsData);
    }
    if (['subscription_support', 'admin'].includes(meData.user.role)) {
      const subData = await apiFetch<{ subscribers: any[] }>('/support/subscribers', {
        token: currentToken,
      });
      setSubscribers(subData.subscribers || []);
    }
  }

  useEffect(() => {
    loadCatalog(token).catch(() => {});
  }, [selectedCategory, searchQuery, token]);

  useEffect(() => {
    if (!token || !playbackState || !selectedTitle) return;
    const interval = setInterval(() => {
      const currentPos = Math.floor(
        videoRef.current?.currentTime || playbackState.resumePositionSeconds || 15
      );
      apiFetch('/playback/heartbeat', {
        method: 'POST',
        token,
        body: JSON.stringify({
          sessionId: playbackState.sessionId,
          contentId: selectedTitle.id,
          positionSeconds: currentPos,
          durationSeconds: selectedTitle.duration_seconds || 3600,
        }),
      }).catch((err) => {
        setPlaybackError({ code: err.code || 'HEARTBEAT_FAILED', message: err.message });
        setPlaybackState(null);
      });
    }, 15000);
    return () => clearInterval(interval);
  }, [token, playbackState, selectedTitle]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await apiFetch<{ accessToken: string; user: UserProfile }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(res.accessToken);
      setUser(res.user);
      setPlaybackError(null);
      setPlaybackState(null);
      await loadAuthenticatedData(res.accessToken);
      await loadCatalog(res.accessToken);
    } catch (err: any) {
      setAuthError(err.message || 'Sign in failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSignOut() {
    if (token && playbackState) {
      await apiFetch('/playback/stop', {
        method: 'POST',
        token,
        body: JSON.stringify({ sessionId: playbackState.sessionId }),
      }).catch(() => {});
    }
    setToken(null);
    setUser(null);
    setPlaybackState(null);
    setPlaybackError(null);
    setActiveTab('discover');
  }

  async function handleOpenDetails(title: CatalogTitle) {
    try {
      const detail = await apiFetch<{ content: CatalogTitle; assets: any[] }>(
        `/catalog/${title.id}`,
        { token }
      );
      setDetailModal(detail);
    } catch {
      setDetailModal({ content: title, assets: [] });
    }
  }

  async function handleStartPlayback(title: CatalogTitle) {
    setDetailModal(null);
    setSelectedTitle(title);
    setPlaybackError(null);
    setManifestLog(null);
    if (!token) {
      setPlaybackError({
        code: 'SIGN_IN_REQUIRED',
        message: 'Sign in with a subscriber account to authorize playback.',
      });
      return;
    }

    try {
      const authRes = await apiFetch<any>('/playback/authorize', {
        method: 'POST',
        token,
        body: JSON.stringify({
          contentId: title.id,
          deviceFingerprint,
          deviceName: 'Chrome Desktop Studio',
          platform: 'web',
        }),
      });
      setPlaybackState(authRes);
      setActiveProfile(authRes.renditions?.[0]?.profile || '1080p');

      const manifestResp = await fetch(authRes.streamManifestUrl);
      const manifestText = await manifestResp.text();
      setManifestLog(manifestText);
      await loadAuthenticatedData(token);
    } catch (err: any) {
      setPlaybackState(null);
      setPlaybackError({
        code: err.code || 'PLAYBACK_DENIED',
        message: err.message,
      });
    }
  }

  async function handleTestReplayProtection() {
    if (!playbackState) return;
    const replayResp = await fetch(playbackState.streamManifestUrl);
    const body = await replayResp.json().catch(() => ({}));
    setManifestLog(
      `Replay attempt status: HTTP ${replayResp.status} (${body?.error?.code || 'BLOCKED'}) — ${
        body?.error?.message || 'Single-use token already consumed'
      }`
    );
  }

  async function handleStopPlayback() {
    if (!token || !playbackState) return;
    await apiFetch('/playback/stop', {
      method: 'POST',
      token,
      body: JSON.stringify({ sessionId: playbackState.sessionId }),
    });
    setPlaybackState(null);
    await loadAuthenticatedData(token);
  }

  async function handleSwitchPlan(planId: string) {
    if (!token) return;
    await apiFetch('/subscriptions/change', {
      method: 'POST',
      token,
      body: JSON.stringify({ planId }),
    });
    setBannerMessage(`Subscription updated to ${planId.toUpperCase()} tier.`);
    setPlaybackError(null);
    await loadAuthenticatedData(token);
  }

  async function handleCreatePlaylist(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !newPlaylistName.trim()) return;
    await apiFetch('/playlists', {
      method: 'POST',
      token,
      body: JSON.stringify({ name: newPlaylistName, description: 'Personal screening list' }),
    });
    setNewPlaylistName('');
    await loadAuthenticatedData(token);
  }

  async function handleAddToPlaylist(contentId: string, playlistId?: string) {
    if (!token) return;
    let targetId = playlistId || playlists[0]?.id;
    if (!targetId) {
      const created = await apiFetch<{ playlist: { id: string } }>('/playlists', {
        method: 'POST',
        token,
        body: JSON.stringify({ name: 'Watchlist', description: 'Saved titles' }),
      });
      targetId = created.playlist.id;
    }
    await apiFetch(`/playlists/${targetId}/items`, {
      method: 'POST',
      token,
      body: JSON.stringify({ contentId }),
    });
    setBannerMessage('Saved to playlist.');
    await loadAuthenticatedData(token);
  }

  async function handleRemoveFromPlaylist(playlistId: string, contentId: string) {
    if (!token) return;
    await apiFetch(`/playlists/${playlistId}/items/${contentId}`, {
      method: 'DELETE',
      token,
    });
    setBannerMessage('Removed title from playlist.');
    await loadAuthenticatedData(token);
  }

  async function handleCreateContent(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    const res = await apiFetch<{ content: CatalogTitle }>('/admin/contents', {
      method: 'POST',
      token,
      body: JSON.stringify({
        title: newTitle,
        synopsis: newSynopsis,
        category: newCategory,
        tags: ['premiere', newCategory.toLowerCase()],
        requiredPlan: newRequiredPlan,
        durationSeconds: 5400,
      }),
    });
    setUploadContentId(res.content.id);
    setNewTitle('');
    setNewSynopsis('');
    setBannerMessage(`Created draft "${res.content.title}". Ready for master ingest.`);
    await loadCatalog(token);
  }

  async function handleTriggerIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !uploadContentId) return;
    await apiFetch('/admin/uploads', {
      method: 'POST',
      token,
      body: JSON.stringify({
        contentId: uploadContentId,
        filename: uploadFilename,
        mimeType: 'video/mp4',
        fileSizeBytes: 512000000,
      }),
    });
    setBannerMessage('Master asset queued for transcoding and HLS packaging.');
    await new Promise((r) => setTimeout(r, 600));
    await loadAuthenticatedData(token);
    await loadCatalog(token);
  }

  async function handleRetryJob(jobId: string) {
    if (!token) return;
    await apiFetch(`/admin/jobs/${jobId}/retry`, {
      method: 'POST',
      token,
    });
    setBannerMessage(`Retried processing job ${jobId.slice(0, 8)}.`);
    await new Promise((r) => setTimeout(r, 500));
    await loadAuthenticatedData(token);
  }

  async function handleIncidentAction(scenario: string) {
    if (!token) return;
    const res = await apiFetch<any>('/ops/incidents/simulate', {
      method: 'POST',
      token,
      body: JSON.stringify({ scenario }),
    });
    setBannerMessage(`Ops action executed: ${JSON.stringify(res)}`);
    await loadAuthenticatedData(token);
  }

  async function handleSupportGrant(targetUserId: string, planId: string) {
    if (!token) return;
    await apiFetch(`/support/subscribers/${targetUserId}/grant`, {
      method: 'POST',
      token,
      body: JSON.stringify({ planId, days: 30 }),
    });
    setBannerMessage(`Granted 30-day ${planId.toUpperCase()} access.`);
    await loadAuthenticatedData(token);
  }

  const categories = ['All', 'Sci-Fi & Thriller', 'Documentary', 'Crime & Drama', 'Action & Adventure', 'Drama'];
  const featured = catalog.find((c) => c.featured) || catalog[0];
  const canAccessStudio = user && ['content_editor', 'media_ops', 'admin'].includes(user.role);
  const canAccessSupport = user && ['subscription_support', 'admin'].includes(user.role);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-hairline bg-obsidian/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8">
            <button
              onClick={() => setActiveTab('discover')}
              className="flex items-center gap-2.5 text-left"
            >
              <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <rect x="2" y="4" width="24" height="20" rx="4" stroke="#E59A3C" strokeWidth="2.2" />
                <polygon points="11,9 20,14 11,19" fill="#E59A3C" />
              </svg>
              <span className="font-semibold tracking-tight text-lg text-alabaster">
                Stream<span className="text-cinema">Sphere</span>
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-1">
              <button
                onClick={() => setActiveTab('discover')}
                className={`px-3.5 py-1.5 rounded-md text-sm font-medium transition ${
                  activeTab === 'discover'
                    ? 'bg-elevated text-alabaster'
                    : 'text-mutedink hover:text-alabaster'
                }`}
              >
                Catalog
              </button>
              <button
                onClick={() => setActiveTab('playlists')}
                className={`px-3.5 py-1.5 rounded-md text-sm font-medium transition ${
                  activeTab === 'playlists'
                    ? 'bg-elevated text-alabaster'
                    : 'text-mutedink hover:text-alabaster'
                }`}
              >
                Playlists & History
              </button>
              <button
                onClick={() => setActiveTab('membership')}
                className={`px-3.5 py-1.5 rounded-md text-sm font-medium transition ${
                  activeTab === 'membership'
                    ? 'bg-elevated text-alabaster'
                    : 'text-mutedink hover:text-alabaster'
                }`}
              >
                Membership & Devices
              </button>
              {canAccessStudio && (
                <button
                  onClick={() => setActiveTab('studio')}
                  className={`px-3.5 py-1.5 rounded-md text-sm font-medium transition flex items-center gap-1.5 ${
                    activeTab === 'studio'
                      ? 'bg-cinema text-obsidian font-semibold'
                      : 'text-cinema hover:bg-elevated'
                  }`}
                >
                  <Layers className="w-4 h-4" />
                  Studio & Ops
                </button>
              )}
              {canAccessSupport && (
                <button
                  onClick={() => setActiveTab('support')}
                  className={`px-3.5 py-1.5 rounded-md text-sm font-medium transition flex items-center gap-1.5 ${
                    activeTab === 'support'
                      ? 'bg-cinema text-obsidian font-semibold'
                      : 'text-cinema hover:bg-elevated'
                  }`}
                >
                  <Headphones className="w-4 h-4" />
                  Support Desk
                </button>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {user ? (
              <div className="flex items-center gap-3">
                <div className="text-right hidden sm:block">
                  <div className="text-xs font-medium text-alabaster">{user.fullName}</div>
                  <div className="text-[11px] text-mutedink uppercase tracking-wider">
                    {user.role.replace('_', ' ')} •{' '}
                    <span
                      className={
                        user.subscription?.status === 'active' ? 'text-emerald-400' : 'text-rose-400'
                      }
                    >
                      {user.subscription?.plan_id || 'none'} ({user.subscription?.status || 'none'})
                    </span>
                  </div>
                </div>
                <button
                  onClick={handleSignOut}
                  className="px-3 py-1.5 rounded-md border border-hairline bg-slatepanel hover:bg-elevated text-xs text-alabaster flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            ) : (
              <span className="text-xs text-mutedink">Guest Preview</span>
            )}
          </div>
        </div>
      </header>

      {bannerMessage && (
        <div className="bg-elevated border-b border-cinema/40 px-6 py-2.5 text-xs text-alabaster flex items-center justify-between">
          <span>{bannerMessage}</span>
          <button onClick={() => setBannerMessage(null)} className="text-cinema underline">
            Dismiss
          </button>
        </div>
      )}

      {!user && (
        <section className="border-b border-hairline bg-slatepanel">
          <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-alabaster">Subscriber & Operator Sign-In</h2>
              <p className="text-xs text-mutedink mt-0.5">
                Select a cohort role account or sign in to verify playback entitlements, device stream limits, and ingest jobs.
              </p>
              <div className="flex flex-wrap gap-1.5 mt-2.5">
                {QUICK_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('StreamPass2026!');
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] border transition ${
                      email === acc.email
                        ? 'border-cinema bg-cinema/15 text-cinema'
                        : 'border-hairline bg-obsidian text-mutedink hover:text-alabaster'
                    }`}
                  >
                    {acc.label}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleLogin} className="flex flex-wrap items-center gap-2.5">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-label="Email address"
                className="px-3 py-2 rounded-md bg-obsidian border border-hairline text-sm text-alabaster w-60"
                required
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-label="Password"
                className="px-3 py-2 rounded-md bg-obsidian border border-hairline text-sm text-alabaster w-44"
                required
              />
              <button
                type="submit"
                disabled={authLoading}
                className="px-4 py-2 rounded-md bg-cinema hover:bg-cinemahover text-obsidian font-semibold text-sm transition"
              >
                {authLoading ? 'Signing in...' : 'Sign In'}
              </button>
              {authError && <p className="text-xs text-rose-400 w-full">{authError}</p>}
            </form>
          </div>
        </section>
      )}

      {detailModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-2xl w-full rounded-xl border border-hairline bg-slatepanel overflow-hidden">
            <div className="relative h-56 bg-obsidian">
              <img
                src={detailModal.content.backdrop_url}
                alt={detailModal.content.title}
                className="w-full h-full object-cover"
              />
              <button
                onClick={() => setDetailModal(null)}
                aria-label="Close details"
                className="absolute top-3 right-3 p-2 rounded-full bg-obsidian/80 border border-hairline text-alabaster hover:bg-elevated"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-semibold text-alabaster">{detailModal.content.title}</h2>
                <span className="px-2.5 py-0.5 rounded bg-cinema/20 text-cinema text-xs font-semibold uppercase">
                  {detailModal.content.required_plan} Tier
                </span>
              </div>
              <p className="text-xs text-mutedink">
                {detailModal.content.category} • {detailModal.content.release_year} •{' '}
                {detailModal.content.maturity_rating} •{' '}
                {formatRuntime(detailModal.content.duration_seconds)}
              </p>
              <p className="text-sm text-alabaster/90 leading-relaxed">
                {detailModal.content.synopsis}
              </p>

              {detailModal.assets?.[0]?.renditions?.length > 0 && (
                <div className="pt-2 border-t border-hairline">
                  <div className="text-xs font-semibold text-mutedink mb-2">
                    Packaged HLS Renditions
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {detailModal.assets[0].renditions.map((r: any) => (
                      <span
                        key={r.profile}
                        className="px-2.5 py-1 rounded bg-obsidian border border-hairline text-xs font-mono text-alabaster"
                      >
                        {r.profile} • {r.resolution} • {r.bitrate_kbps} kbps
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-3 flex items-center gap-3">
                <button
                  onClick={() => handleStartPlayback(detailModal.content)}
                  className="px-5 py-2 rounded-md bg-cinema hover:bg-cinemahover text-obsidian font-semibold text-xs flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Authorize & Play
                </button>
                {user && (
                  <button
                    onClick={() => handleAddToPlaylist(detailModal.content.id)}
                    className="px-4 py-2 rounded-md border border-hairline bg-elevated text-xs text-alabaster"
                  >
                    + Save to Playlist
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 space-y-10">
        {(playbackState || playbackError) && selectedTitle && (
          <section className="rounded-xl border border-hairline bg-slatepanel overflow-hidden">
            <div className="px-5 py-3.5 border-b border-hairline flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Tv className="w-4 h-4 text-cinema" />
                <div>
                  <h2 className="text-sm font-semibold text-alabaster">
                    Screening Stage: {selectedTitle.title}
                  </h2>
                  <p className="text-xs text-mutedink">
                    {playbackState
                      ? `Session ${playbackState.sessionId.slice(0, 8)} • Signed single-use manifest active`
                      : 'Playback authorization check'}
                  </p>
                </div>
              </div>

              {playbackState && (
                <div className="flex items-center gap-2">
                  <select
                    value={activeProfile}
                    onChange={(e) => setActiveProfile(e.target.value)}
                    aria-label="Stream rendition"
                    className="px-2.5 py-1 rounded bg-obsidian border border-hairline text-xs text-alabaster"
                  >
                    {playbackState.renditions.map((r) => (
                      <option key={r.profile} value={r.profile}>
                        {r.profile} ({r.bitrate_kbps} kbps)
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={handleTestReplayProtection}
                    className="px-3 py-1 rounded border border-hairline bg-obsidian hover:bg-elevated text-xs text-alabaster"
                  >
                    Test Token Replay
                  </button>
                  <button
                    onClick={handleStopPlayback}
                    className="px-3 py-1 rounded bg-rose-600/90 hover:bg-rose-600 text-xs font-medium text-white"
                  >
                    Release Stream Slot
                  </button>
                </div>
              )}
            </div>

            {playbackError ? (
              <div className="p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-rose-950/20">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-6 h-6 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-mono uppercase tracking-wider text-rose-400">
                      {playbackError.code}
                    </div>
                    <p className="text-sm text-alabaster mt-1">{playbackError.message}</p>
                  </div>
                </div>
                {user && (
                  <button
                    onClick={() => setActiveTab('membership')}
                    className="px-4 py-2 rounded-md bg-cinema text-obsidian text-xs font-semibold shrink-0"
                  >
                    Manage Subscription
                  </button>
                )}
              </div>
            ) : (
              playbackState && (
                <div className="grid grid-cols-1 lg:grid-cols-3">
                  <div className="lg:col-span-2 bg-black">
                    <video
                      ref={videoRef}
                      controls
                      autoPlay
                      muted
                      onLoadedMetadata={(e) => {
                        if (playbackState.resumePositionSeconds > 0 && Number.isFinite(e.currentTarget.duration)) {
                          e.currentTarget.currentTime = Math.min(
                            playbackState.resumePositionSeconds,
                            Math.max(0, e.currentTarget.duration - 5)
                          );
                        }
                      }}
                      poster={selectedTitle.backdrop_url}
                      src={playbackState.fallbackMp4Url}
                      className="w-full aspect-video object-cover"
                    />
                  </div>
                  <div className="p-5 border-t lg:border-t-0 lg:border-l border-hairline flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-wider text-mutedink">
                        Edge Manifest & DRM Telemetry
                      </div>
                      <pre className="p-3 rounded bg-obsidian border border-hairline text-[11px] font-mono text-emerald-300 overflow-x-auto whitespace-pre-wrap">
                        {manifestLog || 'Fetching signed HLS master playlist...'}
                      </pre>
                    </div>
                    <div className="text-xs text-mutedink space-y-1">
                      <div>Resume offset: {playbackState.resumePositionSeconds}s</div>
                      <div>Heartbeat interval: 15s server sync</div>
                    </div>
                  </div>
                </div>
              )
            )}
          </section>
        )}

        {activeTab === 'discover' && (
          <>
            {featured && (
              <section className="relative rounded-xl border border-hairline overflow-hidden bg-slatepanel">
                <div className="grid grid-cols-1 lg:grid-cols-12">
                  <div className="lg:col-span-7 p-8 lg:p-10 flex flex-col justify-between space-y-6">
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-xs font-medium">
                        <span className="px-2 py-0.5 rounded bg-cinema/20 text-cinema uppercase tracking-wider">
                          Featured Premiere
                        </span>
                        <span className="text-mutedink">
                          {featured.category} • {featured.release_year} • {featured.maturity_rating} •{' '}
                          {formatRuntime(featured.duration_seconds)}
                        </span>
                      </div>
                      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-alabaster">
                        {featured.title}
                      </h1>
                      <p className="text-sm text-mutedink leading-relaxed max-w-2xl">
                        {featured.synopsis}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        onClick={() => handleStartPlayback(featured)}
                        className="px-5 py-2.5 rounded-md bg-cinema hover:bg-cinemahover text-obsidian font-semibold text-sm flex items-center gap-2 transition"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        Watch Now
                      </button>
                      <button
                        onClick={() => handleOpenDetails(featured)}
                        className="px-4 py-2.5 rounded-md border border-hairline bg-elevated hover:bg-hairline text-alabaster text-sm font-medium flex items-center gap-2"
                      >
                        <Info className="w-4 h-4" />
                        Details & Specs
                      </button>
                      {user && (
                        <button
                          onClick={() => handleAddToPlaylist(featured.id)}
                          className="px-4 py-2.5 rounded-md border border-hairline bg-obsidian hover:bg-elevated text-alabaster text-sm font-medium flex items-center gap-2"
                        >
                          <Plus className="w-4 h-4" />
                          Playlist
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="lg:col-span-5 relative min-h-[260px]">
                    <img
                      src={featured.backdrop_url}
                      alt={featured.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              </section>
            )}

            <section className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${
                        selectedCategory === cat
                          ? 'bg-alabaster text-obsidian'
                          : 'bg-slatepanel border border-hairline text-mutedink hover:text-alabaster'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="relative w-full md:w-72">
                  <Search className="w-4 h-4 text-mutedink absolute left-3 top-2.5" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search titles or synopses..."
                    className="w-full pl-9 pr-3 py-1.5 rounded-md bg-slatepanel border border-hairline text-sm text-alabaster placeholder:text-mutedink"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {catalog.map((item) => {
                  const pct =
                    item.watchProgress && item.watchProgress.duration_seconds > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (item.watchProgress.position_seconds / item.watchProgress.duration_seconds) *
                              100
                          )
                        )
                      : 0;

                  return (
                    <article
                      key={item.id}
                      className="rounded-xl border border-hairline bg-slatepanel overflow-hidden flex flex-col justify-between group"
                    >
                      <div>
                        <div className="relative aspect-video bg-obsidian overflow-hidden">
                          <img
                            src={item.poster_url}
                            alt={item.title}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition duration-300"
                          />
                          <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-obsidian/85 border border-hairline text-[10px] font-semibold uppercase tracking-wider text-alabaster">
                              {item.required_plan}
                            </span>
                            {item.status !== 'published' && (
                              <span className="px-2 py-0.5 rounded bg-amber-500/90 text-obsidian text-[10px] font-bold uppercase">
                                {item.status}
                              </span>
                            )}
                          </div>
                          {pct > 0 && (
                            <div className="absolute bottom-0 inset-x-0 h-1 bg-obsidian/80">
                              <div className="h-full bg-cinema" style={{ width: `${pct}%` }} />
                            </div>
                          )}
                        </div>

                        <div className="p-5 space-y-2">
                          <div className="flex items-center justify-between text-xs text-mutedink">
                            <span>{item.category}</span>
                            <span>
                              {item.release_year} • {formatRuntime(item.duration_seconds)}
                            </span>
                          </div>
                          <h3 className="text-base font-semibold text-alabaster">{item.title}</h3>
                          <p className="text-xs text-mutedink line-clamp-2 leading-relaxed">
                            {item.synopsis}
                          </p>
                        </div>
                      </div>

                      <div className="px-5 pb-5 pt-2 flex items-center gap-2">
                        <button
                          onClick={() => handleStartPlayback(item)}
                          className="flex-1 py-2 px-3 rounded-md bg-elevated hover:bg-cinema hover:text-obsidian text-alabaster text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {pct > 0 ? `Resume (${pct}%)` : 'Stream Title'}
                        </button>
                        <button
                          onClick={() => handleOpenDetails(item)}
                          title="Title details"
                          className="p-2 rounded-md border border-hairline bg-obsidian hover:bg-elevated text-alabaster"
                        >
                          <Info className="w-4 h-4" />
                        </button>
                        {user && (
                          <button
                            onClick={() => handleAddToPlaylist(item.id)}
                            title="Add to playlist"
                            className="p-2 rounded-md border border-hairline bg-obsidian hover:bg-elevated text-alabaster"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            {user && recommendations.length > 0 && (
              <section className="space-y-4 pt-4 border-t border-hairline">
                <div>
                  <h2 className="text-lg font-semibold text-alabaster">Recommended For You</h2>
                  <p className="text-xs text-mutedink">
                    Ranked by StreamSphere Python Recommendation Engine ({recStrategy})
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {recommendations.slice(0, 3).map((rec) => (
                    <div
                      key={rec.id}
                      className="p-4 rounded-lg border border-hairline bg-slatepanel flex items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-alabaster">{rec.title}</div>
                        <div className="text-xs text-cinema">{rec.reason}</div>
                        <div className="text-[11px] text-mutedink">
                          Affinity score: {rec.score} • {rec.category}
                        </div>
                      </div>
                      <button
                        onClick={() => handleStartPlayback(rec)}
                        className="px-3 py-1.5 rounded bg-elevated hover:bg-cinema hover:text-obsidian text-xs font-medium"
                      >
                        Play
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {activeTab === 'playlists' && (
          <section className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-alabaster">Playlists & Watch History</h1>
                <p className="text-xs text-mutedink">
                  Manage personal screening queues and resume positions synchronized across devices.
                </p>
              </div>
              {user && (
                <form onSubmit={handleCreatePlaylist} className="flex gap-2">
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="New playlist title..."
                    className="px-3 py-1.5 rounded-md bg-slatepanel border border-hairline text-sm text-alabaster"
                  />
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-md bg-cinema text-obsidian text-xs font-semibold"
                  >
                    Create
                  </button>
                </form>
              )}
            </div>

            {!user ? (
              <div className="p-8 rounded-xl border border-hairline bg-slatepanel text-sm text-mutedink">
                Sign in above to view your playlists and watch progress.
              </div>
            ) : (
              <>
                <div className="space-y-6">
                  {playlists.map((pl) => (
                    <div key={pl.id} className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-4">
                      <div>
                        <h3 className="text-base font-semibold text-alabaster">{pl.name}</h3>
                        <p className="text-xs text-mutedink">{pl.description}</p>
                      </div>
                      {pl.items.length === 0 ? (
                        <p className="text-xs text-mutedink">No titles added yet.</p>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {pl.items.map((item: any) => (
                            <div
                              key={item.id}
                              className="p-3.5 rounded-lg border border-hairline bg-obsidian flex items-center justify-between gap-3"
                            >
                              <div>
                                <div className="text-sm font-medium text-alabaster">{item.title}</div>
                                <div className="text-xs text-mutedink">{item.category}</div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => handleStartPlayback(item)}
                                  className="px-3 py-1.5 rounded bg-elevated hover:bg-cinema hover:text-obsidian text-xs font-semibold"
                                >
                                  Watch
                                </button>
                                <button
                                  onClick={() => handleRemoveFromPlaylist(pl.id, item.id)}
                                  title="Remove from playlist"
                                  className="p-1.5 rounded border border-hairline text-mutedink hover:text-rose-400"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-4">
                  <h2 className="text-base font-semibold text-alabaster flex items-center gap-2">
                    <History className="w-4 h-4 text-cinema" />
                    Recent Watch Progress
                  </h2>
                  {watchHistory.length === 0 ? (
                    <p className="text-xs text-mutedink">No playback activity recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-hairline">
                      {watchHistory.map((h) => (
                        <div key={h.content_id} className="py-3 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-medium text-alabaster">{h.title}</div>
                            <div className="text-mutedink">
                              Watched {h.position_seconds}s of {h.duration_seconds}s •{' '}
                              {h.completed ? 'Completed' : 'In Progress'}
                            </div>
                          </div>
                          <button
                            onClick={() => handleStartPlayback(h)}
                            className="px-3 py-1.5 rounded bg-elevated hover:bg-cinema hover:text-obsidian font-semibold"
                          >
                            Resume
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {activeTab === 'membership' && (
          <section className="space-y-8">
            <div>
              <h1 className="text-2xl font-semibold text-alabaster">Subscription & Active Streams</h1>
              <p className="text-xs text-mutedink">
                Entitlements and concurrent device stream limits are enforced server-side on every playback request.
              </p>
            </div>

            {!user ? (
              <div className="p-8 rounded-xl border border-hairline bg-slatepanel text-sm text-mutedink">
                Sign in to view your billing tier and active playback leases.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {plans.map((p) => {
                    const isCurrent =
                      user.subscription?.plan_id === p.id && user.subscription?.status === 'active';
                    return (
                      <div
                        key={p.id}
                        className={`p-6 rounded-xl border ${
                          isCurrent ? 'border-cinema bg-elevated' : 'border-hairline bg-slatepanel'
                        } flex flex-col justify-between space-y-5`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-base font-semibold text-alabaster">{p.name}</span>
                            <span className="text-lg font-bold text-cinema">
                              ${(p.monthly_price_cents / 100).toFixed(2)}/mo
                            </span>
                          </div>
                          <p className="text-xs text-mutedink">
                            Up to {p.max_concurrent_streams} simultaneous stream(s) • {p.max_resolution}
                          </p>
                          <ul className="pt-2 space-y-1.5 text-xs text-alabaster">
                            {(p.features || []).map((f: string) => (
                              <li key={f} className="flex items-center gap-2">
                                <Check className="w-3.5 h-3.5 text-cinema" />
                                {f}
                              </li>
                            ))}
                          </ul>
                        </div>

                        <button
                          onClick={() => handleSwitchPlan(p.id)}
                          disabled={isCurrent}
                          className={`w-full py-2 rounded-md text-xs font-semibold transition ${
                            isCurrent
                              ? 'bg-obsidian text-mutedink cursor-default'
                              : 'bg-cinema hover:bg-cinemahover text-obsidian'
                          }`}
                        >
                          {isCurrent ? 'Current Active Plan' : `Activate ${p.name}`}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-alabaster">
                      Active Playback Sessions ({activeSessions.length} /{' '}
                      {user.subscription?.max_concurrent_streams || 0} slots)
                    </h2>
                    <button
                      onClick={() => token && loadAuthenticatedData(token)}
                      className="text-xs text-cinema flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh
                    </button>
                  </div>
                  {activeSessions.length === 0 ? (
                    <p className="text-xs text-mutedink">No active streams on your account.</p>
                  ) : (
                    <div className="divide-y divide-hairline">
                      {activeSessions.map((s) => (
                        <div key={s.id} className="py-3 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-medium text-alabaster">{s.content_title}</div>
                            <div className="text-mutedink">
                              {s.device_name} ({s.platform}) • Last heartbeat:{' '}
                              {new Date(s.last_heartbeat_at).toLocaleTimeString()}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                            Active Lease
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {activeTab === 'studio' && canAccessStudio && (
          <section className="space-y-8">
            <div>
              <h1 className="text-2xl font-semibold text-alabaster">Studio Ingest & Media Operations</h1>
              <p className="text-xs text-mutedink">
                Create catalog metadata, dispatch idempotent transcode jobs to the FastAPI media worker, and test incident runbooks.
              </p>
            </div>

            
            {analytics && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl border border-hairline bg-slatepanel">
                  <div className="text-xs text-mutedink">Active Subscribers</div>
                  <div className="text-2xl font-semibold text-alabaster mt-1">
                    {analytics.platform?.active_subscribers ?? 0} / {analytics.platform?.total_users ?? 0}
                  </div>
                </div>
                <div className="p-4 rounded-xl border border-hairline bg-slatepanel">
                  <div className="text-xs text-mutedink">Live Concurrent Streams</div>
                  <div className="text-2xl font-semibold text-cinema mt-1">
                    {analytics.platform?.active_streams ?? 0}
                  </div>
                </div>
                <div className="p-4 rounded-xl border border-hairline bg-slatepanel">
                  <div className="text-xs text-mutedink">Watch Time (FastAPI)</div>
                  <div className="text-2xl font-semibold text-alabaster mt-1">
                    {analytics.viewing?.totalWatchMinutes ?? 0} min
                  </div>
                </div>
                <div className="p-4 rounded-xl border border-hairline bg-slatepanel">
                  <div className="text-xs text-mutedink">Completion Rate</div>
                  <div className="text-2xl font-semibold text-emerald-400 mt-1">
                    {analytics.viewing?.completionRatePct ?? 0}%
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleCreateContent}
                className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-4"
              >
                <h2 className="text-base font-semibold text-alabaster flex items-center gap-2">
                  <Film className="w-4 h-4 text-cinema" />
                  1. Register New Catalog Title
                </h2>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Title (e.g., Orbital Relay 09)"
                  className="w-full px-3 py-2 rounded bg-obsidian border border-hairline text-sm text-alabaster"
                />
                <textarea
                  required
                  rows={3}
                  value={newSynopsis}
                  onChange={(e) => setNewSynopsis(e.target.value)}
                  placeholder="Editorial synopsis (minimum 10 characters)..."
                  className="w-full px-3 py-2 rounded bg-obsidian border border-hairline text-sm text-alabaster"
                />
                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="px-3 py-2 rounded bg-obsidian border border-hairline text-sm text-alabaster"
                  >
                    <option>Documentary</option>
                    <option>Sci-Fi & Thriller</option>
                    <option>Crime & Drama</option>
                    <option>Action & Adventure</option>
                  </select>
                  <select
                    value={newRequiredPlan}
                    onChange={(e) => setNewRequiredPlan(e.target.value as any)}
                    className="px-3 py-2 rounded bg-obsidian border border-hairline text-sm text-alabaster"
                  >
                    <option value="basic">Basic Plan</option>
                    <option value="standard">Standard Plan</option>
                    <option value="ultra">Ultra Plan</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-cinema text-obsidian text-xs font-semibold"
                >
                  Create Draft Metadata
                </button>
              </form>

              <form
                onSubmit={handleTriggerIngest}
                className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-4"
              >
                <h2 className="text-base font-semibold text-alabaster flex items-center gap-2">
                  <Upload className="w-4 h-4 text-cinema" />
                  2. Ingest Master Asset & Package HLS
                </h2>
                <select
                  required
                  value={uploadContentId}
                  onChange={(e) => setUploadContentId(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-obsidian border border-hairline text-sm text-alabaster"
                >
                  <option value="">Select target catalog title...</option>
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.status})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={uploadFilename}
                  onChange={(e) => setUploadFilename(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-obsidian border border-hairline text-sm text-alabaster"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-cinema text-obsidian text-xs font-semibold"
                >
                  Dispatch Transcode Job
                </button>
              </form>
            </div>

            <div className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-alabaster flex items-center gap-2">
                  <Activity className="w-4 h-4 text-cinema" />
                  Transcoding & Packaging Jobs
                </h2>
                <button
                  onClick={() => token && loadAuthenticatedData(token)}
                  className="text-xs text-cinema"
                >
                  Refresh Queue
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-hairline text-mutedink">
                    <tr>
                      <th className="py-2 pr-4">Title</th>
                      <th className="py-2 pr-4">Source File</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">Attempts</th>
                      <th className="py-2 pr-4">Idempotency Key</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {jobs.map((j) => (
                      <tr key={j.id}>
                        <td className="py-2.5 pr-4 font-medium text-alabaster">{j.content_title}</td>
                        <td className="py-2.5 pr-4 text-mutedink">{j.original_filename}</td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`px-2 py-0.5 rounded uppercase text-[10px] font-semibold ${
                              j.status === 'completed'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : j.status === 'failed'
                                ? 'bg-rose-500/20 text-rose-400'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {j.status}
                          </span>
                          {j.error_message && (
                            <div className="text-[11px] text-rose-400 mt-0.5">{j.error_message}</div>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-mutedink">{j.attempts}</td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-mutedink">
                          {j.idempotency_key}
                        </td>
                        <td className="py-2.5">
                          {j.status === 'failed' && ['media_ops', 'admin'].includes(user.role) && (
                            <button
                              onClick={() => handleRetryJob(j.id)}
                              className="px-2.5 py-1 rounded bg-cinema text-obsidian font-semibold text-[11px]"
                            >
                              Retry Job
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {['media_ops', 'admin'].includes(user.role) && (
              <div className="p-6 rounded-xl border border-hairline bg-slatepanel space-y-3">
                <h2 className="text-base font-semibold text-alabaster flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-cinema" />
                  Incident Simulation & Recovery Controls (Assessment 15)
                </h2>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => handleIncidentAction('simulate_failed_job')}
                    className="px-3 py-1.5 rounded bg-elevated hover:bg-hairline text-xs text-amber-300"
                  >
                    Simulate Failed Transcode Job
                  </button>
                  <button
                    onClick={() => handleIncidentAction('reconcile_entitlements')}
                    className="px-3 py-1.5 rounded bg-elevated hover:bg-hairline text-xs text-alabaster"
                  >
                    Reconcile Expired Entitlements
                  </button>
                  <button
                    onClick={() => handleIncidentAction('high_latency_on')}
                    className="px-3 py-1.5 rounded bg-elevated hover:bg-hairline text-xs text-alabaster"
                  >
                    Inject 450ms API/CDN Latency
                  </button>
                  <button
                    onClick={() => handleIncidentAction('high_latency_off')}
                    className="px-3 py-1.5 rounded bg-elevated hover:bg-hairline text-xs text-emerald-400"
                  >
                    Clear Latency Injection
                  </button>
                  <button
                    onClick={() => handleIncidentAction('storage_outage_on')}
                    className="px-3 py-1.5 rounded bg-elevated hover:bg-hairline text-xs text-rose-400"
                  >
                    Simulate S3 Storage Outage
                  </button>
                  <button
                    onClick={() => handleIncidentAction('storage_outage_off')}
                    className="px-3 py-1.5 rounded bg-elevated hover:bg-hairline text-xs text-emerald-400"
                  >
                    Restore S3 Storage
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {activeTab === 'support' && canAccessSupport && (
          <section className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-alabaster">Subscription Support Desk</h1>
              <p className="text-xs text-mutedink">
                Inspect subscriber entitlements, active stream slots, and grant 30-day plan renewals.
              </p>
            </div>

            <div className="p-6 rounded-xl border border-hairline bg-slatepanel overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-hairline text-mutedink">
                  <tr>
                    <th className="py-2 pr-4">Subscriber</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">Plan</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Streams</th>
                    <th className="py-2">Support Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {subscribers.map((s) => (
                    <tr key={s.id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium text-alabaster">{s.full_name}</div>
                        <div className="text-mutedink">{s.email}</div>
                      </td>
                      <td className="py-3 pr-4 uppercase text-mutedink">{s.role}</td>
                      <td className="py-3 pr-4 uppercase font-semibold text-alabaster">
                        {s.plan_id || 'none'}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`px-2 py-0.5 rounded uppercase text-[10px] font-semibold ${
                            s.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-rose-500/20 text-rose-400'
                          }`}
                        >
                          {s.status || 'none'}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-mutedink">
                        {s.active_streams} / {s.max_concurrent_streams || 0}
                      </td>
                      <td className="py-3">
                        <button
                          onClick={() => handleSupportGrant(s.id, s.plan_id || 'standard')}
                          className="px-3 py-1 rounded bg-cinema text-obsidian font-semibold text-[11px]"
                        >
                          Grant 30d Active
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
