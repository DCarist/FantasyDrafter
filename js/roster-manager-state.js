// 🏈 Reactive State & Cache Manager for In-Season Roster Management
if (typeof window !== 'undefined' && !window.global) {
  window.global = window;
}
((global) => {
  const CACHE_KEY = 'fantasy_drafter_in_season_latest_cache';

  const inSeasonState = {
    currentView: 'draft', // 'draft' | 'team' | 'leagues' | 'news' | 'waivers' | 'rankings'
    activeLeagueId: null,
    activeTeamId: null,
    leagues: [],
    rosterData: null,
    news: [],
    newsMeta: {
      unique_players: 0,
      unresolved_identities: 0,
      included_leagues: [],
      excluded_leagues: [],
      total_items: 0,
      last_success: null,
      provider_status: {},
    },
    newsFilter: 'all', // 'all' | 'breaking' | 'injury' | 'outlook'
    newsLeagueFilter: 'all', // 'all' | leagueId
    newsPage: 0,
    newsPageSize: 20,
    newsAiEnabled: false,
    newsAiModel: 'qwen3:1.7b',
    lastNewsSyncTimestamp: null,
    newsRefreshError: null,
    newsLeagueStatuses: [],
    newsSyncNotice: null,
    isNewsSyncing: false,
    isNewsRefreshing: false,
    waivers: [],
    waiverFilters: {
      leagueId: 'all',
      format: 'dyn_sf',
      pos: 'ALL',
      needsOnly: false,
      watchlistOnly: false,
      search: '',
    },
    watchlist: {},
    powerRankings: null,
    playerDetailsCache: {},
    activePlayerDetails: null,
    activePlayerModalTab: 'overview',
    isServerOnline: true,
    lastSyncTimestamp: null,
    loading: false,
  };

  function loadLocalCache() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) {
          const cached = JSON.parse(raw);
          if (cached && typeof cached === 'object') {
            inSeasonState.activeLeagueId = cached.activeLeagueId || null;
            inSeasonState.leagues = Array.isArray(cached.leagues) ? cached.leagues : [];
            inSeasonState.rosterData = cached.rosterData || null;
            inSeasonState.news = Array.isArray(cached.news) ? cached.news : [];
            if (cached.newsMeta && typeof cached.newsMeta === 'object') {
              inSeasonState.newsMeta = cached.newsMeta;
            }
            inSeasonState.newsFilter = cached.newsFilter || 'all';
            inSeasonState.newsLeagueFilter = cached.newsLeagueFilter || 'all';
            inSeasonState.lastNewsSyncTimestamp = cached.lastNewsSyncTimestamp || null;
            inSeasonState.newsRefreshError = cached.newsRefreshError || null;
            inSeasonState.newsLeagueStatuses = Array.isArray(cached.newsLeagueStatuses)
              ? cached.newsLeagueStatuses
              : [];
            inSeasonState.newsSyncNotice = cached.newsSyncNotice || null;
            inSeasonState.waivers = Array.isArray(cached.waivers) ? cached.waivers : [];
            inSeasonState.waiverFilters = {
              leagueId: cached.waiverFilters?.leagueId || 'all',
              format: cached.waiverFilters?.format || 'dyn_sf',
              pos: cached.waiverFilters?.pos || 'ALL',
              needsOnly: Boolean(cached.waiverFilters?.needsOnly),
              watchlistOnly: Boolean(cached.waiverFilters?.watchlistOnly),
              search: cached.waiverFilters?.search || '',
            };
            inSeasonState.watchlist =
              cached.watchlist && typeof cached.watchlist === 'object' ? cached.watchlist : {};
            inSeasonState.powerRankings = cached.powerRankings || null;
            inSeasonState.lastSyncTimestamp = cached.lastSyncTimestamp || null;
          }
        }
        const aiPref = localStorage.getItem('fantasy_drafter_ai_news_enabled');
        inSeasonState.newsAiEnabled = aiPref === 'true';
      }
    } catch (_e) {
      /* fallback on error */
    }
  }

  function saveLocalCache() {
    try {
      if (typeof localStorage !== 'undefined') {
        const payload = {
          activeLeagueId: inSeasonState.activeLeagueId,
          leagues: inSeasonState.leagues,
          rosterData: inSeasonState.rosterData,
          news: inSeasonState.news,
          newsMeta: inSeasonState.newsMeta,
          newsFilter: inSeasonState.newsFilter,
          newsLeagueFilter: inSeasonState.newsLeagueFilter,
          lastNewsSyncTimestamp: inSeasonState.lastNewsSyncTimestamp,
          newsRefreshError: inSeasonState.newsRefreshError,
          newsLeagueStatuses: inSeasonState.newsLeagueStatuses,
          newsSyncNotice: inSeasonState.newsSyncNotice,
          waivers: inSeasonState.waivers,
          waiverFilters: inSeasonState.waiverFilters,
          watchlist: inSeasonState.watchlist,
          powerRankings: inSeasonState.powerRankings,
          lastSyncTimestamp: inSeasonState.lastSyncTimestamp,
        };
        localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
      }
    } catch (_e) {
      /* ignore quota errors */
    }
  }

  // Load latest offline snapshot on boot
  loadLocalCache();

  async function apiRequest(endpoint, method = 'GET', body = null) {
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (body && method !== 'GET') {
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(endpoint, opts);
    } catch (err) {
      // Network/transport failure: server is unreachable
      inSeasonState.isServerOnline = false;
      updateServerStatusBadge(false);
      console.warn(`[InSeasonManager] Network request failed (${endpoint}):`, err);
      return null;
    }

    // Server responded: server is online
    inSeasonState.isServerOnline = true;
    updateServerStatusBadge(true);

    try {
      const data = await res.json();
      if (!res.ok) {
        return (
          data || {
            ok: false,
            status: res.status,
            error: `HTTP ${res.status}`,
          }
        );
      }
      return data;
    } catch (_jsonErr) {
      if (!res.ok) {
        return { ok: false, status: res.status, error: `HTTP ${res.status}` };
      }
      return null;
    }
  }

  function updateServerStatusBadge(isOnline) {
    if (typeof document !== 'undefined') {
      const badge = document.getElementById('in_season_status_badge');
      if (badge) {
        if (isOnline) {
          badge.className = 'sync-badge on';
          badge.textContent = 'ONLINE';
          badge.title = 'In-Season Manager Server Connected';
        } else {
          badge.className = 'sync-badge off';
          badge.textContent = 'OFFLINE (CACHE)';
          badge.title = 'Server offline. Viewing latest cached snapshot.';
        }
      }
    }
  }

  async function fetchLeagues() {
    inSeasonState.loading = true;
    const res = await apiRequest('/api/manager/leagues');
    inSeasonState.loading = false;
    if (res?.ok && Array.isArray(res.leagues)) {
      inSeasonState.leagues = res.leagues;
      if (!inSeasonState.activeLeagueId && res.leagues.length > 0) {
        inSeasonState.activeLeagueId = res.leagues[0].id;
      }
      inSeasonState.lastSyncTimestamp = new Date().toISOString();
      saveLocalCache();
    }
    return inSeasonState.leagues;
  }

  async function selectLeague(leagueId) {
    if (inSeasonState.activeLeagueId !== leagueId) {
      if (inSeasonState.rosterData && inSeasonState.rosterData.league_id !== leagueId) {
        inSeasonState.rosterData = null;
      }
    }
    inSeasonState.activeLeagueId = leagueId;
    saveLocalCache();
    if (inSeasonState.currentView === 'team') {
      await fetchTeamView(leagueId);
    } else if (inSeasonState.currentView === 'rankings') {
      await fetchPowerRankings(leagueId);
    }
    if (typeof global.renderManagerView === 'function') {
      global.renderManagerView();
    }
  }

  async function fetchTeamView(leagueId = inSeasonState.activeLeagueId, teamId = null) {
    if (!leagueId) return null;
    inSeasonState.loading = true;
    const url = `/api/manager/roster?league_id=${encodeURIComponent(leagueId)}${teamId ? `&team_id=${encodeURIComponent(teamId)}` : ''}`;
    const res = await apiRequest(url);
    inSeasonState.loading = false;
    if (res?.ok && res.data) {
      inSeasonState.rosterData = res.data;
      inSeasonState.activeTeamId = res.data.team_id || null;
      saveLocalCache();
    } else {
      if (inSeasonState.rosterData && inSeasonState.rosterData.league_id !== leagueId) {
        inSeasonState.rosterData = null;
        saveLocalCache();
      }
    }
    return inSeasonState.rosterData;
  }

  async function fetchNews(impactOrOpts = null, limit = null, offset = null, leagueId = null) {
    let impact = inSeasonState.newsFilter || 'all';
    let lim = inSeasonState.newsPageSize || 20;
    let off = (inSeasonState.newsPage || 0) * lim;
    let lId = inSeasonState.newsLeagueFilter || 'all';

    if (impactOrOpts && typeof impactOrOpts === 'object') {
      if (impactOrOpts.impact !== undefined && impactOrOpts.impact !== null)
        impact = impactOrOpts.impact;
      if (impactOrOpts.limit !== undefined && impactOrOpts.limit !== null) lim = impactOrOpts.limit;
      if (impactOrOpts.offset !== undefined && impactOrOpts.offset !== null)
        off = impactOrOpts.offset;
      if (impactOrOpts.leagueId !== undefined && impactOrOpts.leagueId !== null)
        lId = impactOrOpts.leagueId;
      if (impactOrOpts.page !== undefined && impactOrOpts.page !== null) {
        inSeasonState.newsPage = impactOrOpts.page;
        off = impactOrOpts.page * lim;
      }
    } else {
      if (impactOrOpts !== null && impactOrOpts !== undefined) impact = impactOrOpts;
      if (limit !== undefined && limit !== null) lim = limit;
      if (offset !== undefined && offset !== null) off = offset;
      if (leagueId !== undefined && leagueId !== null) lId = leagueId;
    }

    inSeasonState.newsFilter = impact;
    inSeasonState.newsLeagueFilter = lId;
    inSeasonState.newsPageSize = lim;
    if (lim > 0) inSeasonState.newsPage = Math.floor(off / lim);

    inSeasonState.loading = true;
    const qParts = [`limit=${encodeURIComponent(lim)}`, `offset=${encodeURIComponent(off)}`];
    if (impact && impact !== 'all') {
      qParts.push(`impact=${encodeURIComponent(impact)}`);
    }
    if (lId && lId !== 'all') {
      qParts.push(`league_id=${encodeURIComponent(lId)}`);
    }

    const res = await apiRequest(`/api/manager/news?${qParts.join('&')}`);
    inSeasonState.loading = false;
    if (res?.ok && Array.isArray(res.news)) {
      inSeasonState.news = res.news;
      if (res.meta && typeof res.meta === 'object') {
        inSeasonState.newsMeta = res.meta;
      }
      saveLocalCache();
    }
    return { news: inSeasonState.news, meta: inSeasonState.newsMeta };
  }

  async function refreshNews(syncRosters = false, force = false) {
    inSeasonState.isNewsRefreshing = true;
    inSeasonState.loading = true;
    try {
      const manualDrafts = [];
      if (syncRosters && typeof localStorage !== 'undefined') {
        let manifest = null;
        try {
          manifest = JSON.parse(localStorage.getItem('fantasy_drafter_leagues_manifest') || 'null');
        } catch (_err) {
          // A damaged local draft cannot be treated as a successful roster refresh.
        }
        for (const league of inSeasonState.leagues) {
          if (league.platform !== 'manual') continue;
          let draftState = null;
          try {
            const raw = localStorage.getItem(`fantasy_drafter_league_${league.id}`);
            if (raw) draftState = JSON.parse(raw);
          } catch (_err) {
            // Reported by the server as a skipped manual roster.
          }
          if (manifest?.activeLeagueId === league.id && global.state) {
            draftState = global.state;
          }
          if (draftState && typeof draftState === 'object' && !Array.isArray(draftState)) {
            manualDrafts.push({ league_id: league.id, draft_state: draftState });
          }
        }
      }
      const res = await apiRequest('/api/manager/news/refresh', 'POST', {
        sync_rosters: Boolean(syncRosters),
        force: Boolean(force || syncRosters),
        manual_drafts: manualDrafts,
      });
      const refreshData = res?.refresh || {};
      const feedSucceeded = res?.ok && refreshData.status !== 'error';
      inSeasonState.newsLeagueStatuses = Array.isArray(res?.league_statuses)
        ? res.league_statuses
        : [];
      inSeasonState.newsRefreshError = res?.ok
        ? refreshData.status === 'error'
          ? refreshData.error || 'All news feeds failed to refresh.'
          : null
        : res?.error || 'News refresh could not be completed.';

      if (feedSucceeded) {
        inSeasonState.lastNewsSyncTimestamp =
          refreshData.last_success || inSeasonState.lastNewsSyncTimestamp;
      }
      if (
        feedSucceeded ||
        (syncRosters && inSeasonState.newsLeagueStatuses.some((status) => status.ok))
      ) {
        inSeasonState.playerDetailsCache = {};
      }
      if (syncRosters && res?.ok) {
        await fetchLeagues();
        if (inSeasonState.activeLeagueId) {
          await fetchTeamView(inSeasonState.activeLeagueId);
        }
      }
      await fetchNews({
        impact: inSeasonState.newsFilter,
        leagueId: inSeasonState.newsLeagueFilter,
        offset: 0,
      });

      if (res?.ok) {
        if (syncRosters) {
          const syncedCount = inSeasonState.newsLeagueStatuses.filter((st) => st.ok).length;
          const totalCount =
            inSeasonState.newsLeagueStatuses.length || inSeasonState.leagues.length;
          const uniquePlayers = inSeasonState.newsMeta?.unique_players ?? 0;
          const itemsIngested = refreshData.items_ingested ?? 0;
          const timeStr = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          inSeasonState.newsSyncNotice = {
            type: 'success',
            message: `Synchronized rosters across ${syncedCount} of ${totalCount} leagues (${uniquePlayers} players monitored). ${itemsIngested > 0 ? `${itemsIngested} new stories ingested.` : 'News feeds are up to date.'} (at ${timeStr})`,
          };
        }
      } else if (res && !res.ok && res.status === 429) {
        inSeasonState.newsSyncNotice = {
          type: 'warn',
          message: 'News was just refreshed. Please wait 2 seconds before syncing again.',
        };
      }

      saveLocalCache();
      return feedSucceeded
        ? res
        : { ...(res || {}), ok: false, error: inSeasonState.newsRefreshError };
    } finally {
      inSeasonState.isNewsRefreshing = false;
      inSeasonState.loading = false;
    }
  }

  async function setLeagueTeam(leagueId, teamId) {
    if (!leagueId || !teamId) return { ok: false, error: 'League ID and Team ID required' };
    inSeasonState.loading = true;
    try {
      const res = await apiRequest('/api/manager/leagues/team', 'POST', {
        league_id: leagueId,
        team_id: teamId,
      });
      if (res?.ok) {
        // Invalidate dossier cache after selection refresh
        inSeasonState.playerDetailsCache = {};
        await fetchLeagues();
        if (inSeasonState.activeLeagueId === leagueId) {
          await fetchTeamView(leagueId, teamId);
        }
        await fetchNews({ offset: 0 });
        saveLocalCache();
        return res;
      }
      return res || { ok: false, error: 'Failed to update team for league' };
    } finally {
      inSeasonState.loading = false;
    }
  }

  const _activeSummaryPromises = new Set();

  async function toggleNewsAi(enabled) {
    const isEnabled = Boolean(enabled);
    inSeasonState.newsAiEnabled = isEnabled;
    if (typeof global._bumpAiSummaryEpoch === 'function') {
      global._bumpAiSummaryEpoch();
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('fantasy_drafter_ai_news_enabled', isEnabled ? 'true' : 'false');
      }
    } catch (_e) {}

    if (!isEnabled) {
      // Opt-out: restores raw news and clears cache on opt-out
      inSeasonState.playerDetailsCache = {};
      if (inSeasonState.activePlayerDetails) {
        delete inSeasonState.activePlayerDetails.ai_summary;
        delete inSeasonState.activePlayerDetails.ai_summary_loading;
      }

      // Await settlement of in-flight summary requests before clearing server cache
      if (_activeSummaryPromises.size > 0) {
        try {
          const timeoutPromise = new Promise((resolve) => setTimeout(resolve, 45000));
          await Promise.race([
            Promise.allSettled(Array.from(_activeSummaryPromises)),
            timeoutPromise,
          ]);
        } catch (_e) {}
      }

      await apiRequest('/api/manager/news/summaries/clear', 'POST', {});
    }
    saveLocalCache();
    return inSeasonState.newsAiEnabled;
  }

  async function fetchPlayerNewsSummary(playerName, model = null) {
    if (!inSeasonState.newsAiEnabled) {
      return null; // Disabled AI makes zero requests
    }
    if (!playerName) return null;
    const mdl = model || inSeasonState.newsAiModel || 'qwen3:1.7b';
    const reqPromise = (async () => {
      try {
        const res = await apiRequest('/api/manager/news/summary', 'POST', {
          name: playerName,
          model: mdl,
        });
        if (res?.ok && res.summary) {
          return res.summary;
        }
        return (
          res?.summary || {
            status: 'unavailable',
            error: res?.error || 'Summary request failed',
          }
        );
      } catch (err) {
        return { status: 'unavailable', error: err.message };
      }
    })();

    _activeSummaryPromises.add(reqPromise);
    try {
      return await reqPromise;
    } finally {
      _activeSummaryPromises.delete(reqPromise);
    }
  }

  function isNewsStale() {
    const ts = inSeasonState.lastNewsSyncTimestamp || inSeasonState.newsMeta?.last_success;
    if (!ts) return true;
    try {
      const last = new Date(ts).getTime();
      const diffMinutes = (Date.now() - last) / (1000 * 60);
      return diffMinutes >= 30; // 30-minute staleness threshold
    } catch {
      return true;
    }
  }

  async function fetchWaivers(filters = {}) {
    inSeasonState.loading = true;
    if (filters && typeof filters === 'object') {
      inSeasonState.waiverFilters = { ...inSeasonState.waiverFilters, ...filters };
    }
    const wf = inSeasonState.waiverFilters;
    const params = new URLSearchParams();
    params.set('limit', '100');
    if (wf.leagueId && wf.leagueId !== 'all') {
      params.set('league_id', wf.leagueId);
    }
    if (wf.format) {
      params.set('format', wf.format);
    }
    if (wf.pos && wf.pos !== 'ALL') {
      params.set('pos', wf.pos);
    }
    if (wf.needsOnly) {
      params.set('needs_only', 'true');
    }
    if (wf.watchlistOnly) {
      params.set('watchlist_only', 'true');
    }
    if (wf.search?.trim()) {
      params.set('search', wf.search.trim());
    }

    const res = await apiRequest(`/api/manager/waivers?${params.toString()}`);
    inSeasonState.loading = false;
    if (res?.ok && Array.isArray(res.waivers)) {
      inSeasonState.waivers = res.waivers;
      saveLocalCache();
    }
    return inSeasonState.waivers;
  }

  async function fetchWatchlist() {
    const res = await apiRequest('/api/manager/watchlist');
    if (res?.ok && res.watchlist && typeof res.watchlist === 'object') {
      inSeasonState.watchlist = res.watchlist;
      saveLocalCache();
    }
    return inSeasonState.watchlist;
  }

  function normalizePlayerName(name) {
    let s = String(name || '')
      .toLowerCase()
      .trim();
    for (const ch of ['.', "'", '’', '-', ',', '/', '`']) {
      s = s.replaceAll(ch, '');
    }
    for (const suffix of [' jr', ' sr', ' ii', ' iii', ' iv', ' v']) {
      if (s.endsWith(suffix)) {
        s = s.slice(0, -suffix.length).trim();
      }
    }
    return s.split(/\s+/).join(' ');
  }

  async function toggleWatchlist(playerName, note = '') {
    if (!playerName) return { ok: false };
    const normKey = normalizePlayerName(playerName);
    const wasWatchlisted = inSeasonState.watchlist?.[normKey] !== undefined;
    const willBeWatchlisted = !wasWatchlisted;

    // 1. Optimistic instant UI update
    if (!inSeasonState.watchlist) {
      inSeasonState.watchlist = {};
    }
    if (willBeWatchlisted) {
      inSeasonState.watchlist[normKey] = note || '';
    } else {
      delete inSeasonState.watchlist[normKey];
    }
    for (const w of inSeasonState.waivers) {
      const pNorm = normalizePlayerName(w.name || w.player?.name);
      if (pNorm === normKey || (w.name && w.name.toLowerCase() === playerName.toLowerCase())) {
        w.is_watchlisted = willBeWatchlisted;
        w.watchlist_note = willBeWatchlisted ? w.watchlist_note || note || '' : '';
      }
    }
    saveLocalCache();
    if (typeof global.renderManagerView === 'function') {
      global.renderManagerView();
    }

    // 2. Persist to server
    const res = await apiRequest('/api/manager/watchlist/toggle', 'POST', {
      player_name: playerName,
      note,
    });
    if (res?.ok) {
      const serverNorm = normalizePlayerName(res.player_name || playerName);
      const finalWatchlisted =
        res.is_watchlisted !== undefined ? Boolean(res.is_watchlisted) : willBeWatchlisted;
      if (finalWatchlisted) {
        inSeasonState.watchlist[serverNorm] = res.note || note || '';
      } else {
        delete inSeasonState.watchlist[serverNorm];
      }
      for (const w of inSeasonState.waivers) {
        const pNorm = normalizePlayerName(w.name || w.player?.name);
        if (
          pNorm === serverNorm ||
          pNorm === normKey ||
          (w.name && w.name.toLowerCase() === playerName.toLowerCase())
        ) {
          w.is_watchlisted = finalWatchlisted;
          w.watchlist_note = finalWatchlisted ? res.note || note || '' : '';
        }
      }
      saveLocalCache();
      if (typeof global.renderManagerView === 'function') {
        global.renderManagerView();
      }
    }
    return res;
  }

  async function saveWatchlistNote(playerName, note = '') {
    if (!playerName) return { ok: false };
    const normKey = normalizePlayerName(playerName);
    if (!inSeasonState.watchlist) {
      inSeasonState.watchlist = {};
    }
    inSeasonState.watchlist[normKey] = note || '';
    for (const w of inSeasonState.waivers) {
      const pNorm = normalizePlayerName(w.name || w.player?.name);
      if (pNorm === normKey || (w.name && w.name.toLowerCase() === playerName.toLowerCase())) {
        w.watchlist_note = note || '';
      }
    }
    saveLocalCache();
    if (typeof global.renderManagerView === 'function') {
      global.renderManagerView();
    }

    const res = await apiRequest('/api/manager/watchlist/note', 'POST', {
      player_name: playerName,
      note,
    });
    if (res?.ok) {
      const serverNorm = normalizePlayerName(res.player_name || playerName);
      inSeasonState.watchlist[serverNorm] = res.note || note || '';
      for (const w of inSeasonState.waivers) {
        const pNorm = normalizePlayerName(w.name || w.player?.name);
        if (
          pNorm === serverNorm ||
          pNorm === normKey ||
          (w.name && w.name.toLowerCase() === playerName.toLowerCase())
        ) {
          w.watchlist_note = res.note || note || '';
        }
      }
      saveLocalCache();
    }
    return res;
  }

  async function fetchPowerRankings(leagueId = inSeasonState.activeLeagueId) {
    if (!leagueId) return null;
    inSeasonState.loading = true;
    const res = await apiRequest(
      `/api/manager/power-rankings?league_id=${encodeURIComponent(leagueId)}`,
    );
    inSeasonState.loading = false;
    if (res?.ok && res.rankings) {
      inSeasonState.powerRankings = res.rankings;
      saveLocalCache();
    }
    return inSeasonState.powerRankings;
  }

  async function syncLeague(leagueId = inSeasonState.activeLeagueId) {
    const targetId = leagueId || inSeasonState.activeLeagueId;
    if (!targetId) {
      return { ok: false, error: 'No league selected to sync' };
    }
    inSeasonState.loading = true;
    try {
      const res = await apiRequest('/api/manager/sync', 'POST', { league_id: targetId });
      inSeasonState.loading = false;
      if (res?.ok) {
        inSeasonState.lastSyncTimestamp = new Date().toISOString();
        // Invalidate dossier cache after roster refresh
        inSeasonState.playerDetailsCache = {};
        await fetchLeagues();
        if (inSeasonState.activeLeagueId === targetId) {
          await fetchTeamView(targetId);
        }
        await fetchWaivers();
        await fetchPowerRankings(targetId);
        saveLocalCache();
        return res;
      }
      return res || { ok: false, error: 'Sync request failed' };
    } catch (err) {
      inSeasonState.loading = false;
      return { ok: false, error: err.message };
    }
  }

  function getUnsyncedDraftLeagues() {
    let manifest = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('fantasy_drafter_leagues_manifest');
        if (raw) manifest = JSON.parse(raw);
      }
    } catch (_e) {}

    const draftList = manifest && Array.isArray(manifest.leagues) ? manifest.leagues : [];
    if (draftList.length === 0) return [];

    const inSeasonIds = new Set((inSeasonState.leagues || []).map((l) => l.id));
    const inSeasonNames = new Set(
      (inSeasonState.leagues || []).map((l) => (l.name || '').toLowerCase().trim()),
    );

    const unsynced = [];
    for (const dl of draftList) {
      let st = null;
      try {
        if (typeof localStorage !== 'undefined') {
          const rawState = localStorage.getItem(`fantasy_drafter_league_${dl.id}`);
          if (rawState) st = JSON.parse(rawState);
        }
      } catch (_e) {}

      const s = st?.settings || {};
      const targetId = s.inSeasonLeagueId || dl.id;
      const lName = (s.leagueName || dl.name || '').trim();
      const isAlreadyLinked =
        inSeasonIds.has(targetId) ||
        inSeasonIds.has(dl.id) ||
        (lName && inSeasonNames.has(lName.toLowerCase()));

      if (!isAlreadyLinked) {
        unsynced.push({
          id: dl.id,
          name: lName || 'Draft League',
          platform: s.platform || 'manual',
          teams: s.teams || 12,
          season: s.season || '2026',
          state: st,
        });
      }
    }
    return unsynced;
  }

  async function pullDraftLeagues(leagueIds = null) {
    let manifest = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('fantasy_drafter_leagues_manifest');
        if (raw) manifest = JSON.parse(raw);
      }
    } catch (_e) {}

    const draftList = manifest && Array.isArray(manifest.leagues) ? manifest.leagues : [];
    if (draftList.length === 0) return { ok: true, count: 0 };

    const targetSet = Array.isArray(leagueIds) ? new Set(leagueIds) : null;
    const batchPayload = [];

    for (const dl of draftList) {
      if (targetSet && !targetSet.has(dl.id)) continue;

      let st = null;
      try {
        if (typeof localStorage !== 'undefined') {
          const rawState = localStorage.getItem(`fantasy_drafter_league_${dl.id}`);
          if (rawState) st = JSON.parse(rawState);
        }
      } catch (_e) {}

      if (dl.id === manifest?.activeLeagueId && global.state) {
        st = global.state;
      }

      if (st) {
        const s = st.settings || {};
        const defSeason =
          typeof global.getDefaultSeason === 'function' ? global.getDefaultSeason() : '2026';
        batchPayload.push({
          id: dl.id,
          name: s.leagueName || dl.name || 'Draft League',
          platform: s.platform || 'manual',
          season: s.season || defSeason,
          my_team_id: s.platformUserId || String(s.slot || 1),
          settings: s,
          draft_state: st,
        });
      }
    }

    if (batchPayload.length === 0) return { ok: true, count: 0 };

    inSeasonState.loading = true;
    try {
      const res = await apiRequest('/api/manager/leagues/batch-add', 'POST', {
        leagues: batchPayload,
      });
      inSeasonState.loading = false;
      if (res?.ok) {
        await fetchLeagues();
        if (!inSeasonState.activeLeagueId && inSeasonState.leagues.length > 0) {
          inSeasonState.activeLeagueId = inSeasonState.leagues[0].id;
        }
        if (inSeasonState.activeLeagueId) {
          if (inSeasonState.currentView === 'team') await fetchTeamView();
          else if (inSeasonState.currentView === 'waivers') await fetchWaivers();
          else if (inSeasonState.currentView === 'rankings') await fetchPowerRankings();
        }
        saveLocalCache();
        if (typeof global.renderManagerView === 'function') {
          global.renderManagerView();
        }
      }
      return res;
    } catch (err) {
      inSeasonState.loading = false;
      return { ok: false, error: err.message };
    }
  }

  async function seedDemoData() {
    inSeasonState.loading = true;
    const res = await apiRequest('/api/manager/seed-demo', 'POST', {});
    inSeasonState.loading = false;
    if (res?.ok) {
      await fetchLeagues();
      if (inSeasonState.leagues.length > 0) {
        inSeasonState.activeLeagueId = inSeasonState.leagues[0].id;
      }
      await fetchTeamView();
      await fetchNews();
      await fetchWaivers();
      await fetchPowerRankings();
      if (typeof global.renderManagerView === 'function') {
        global.renderManagerView();
      }
    }
    return res;
  }

  async function setView(viewName) {
    inSeasonState.currentView = viewName;
    if (typeof document !== 'undefined') {
      // Update top tabs
      const tabs = document.querySelectorAll('.nav-tab');
      for (const tab of tabs) {
        if (tab.dataset.view === viewName) {
          tab.classList.add('active');
        } else {
          tab.classList.remove('active');
        }
      }

      // Hide or show views
      const draftMain = document.getElementById('main_draft_view');
      const draftHeaderRows = document.querySelectorAll('.draft-only-row');
      const managerContainer = document.getElementById('manager_views_container');

      if (viewName === 'draft') {
        if (draftMain?.style) draftMain.style.display = '';
        if (draftHeaderRows) {
          for (const row of draftHeaderRows) {
            if (row?.style) row.style.display = '';
          }
        }
        if (managerContainer?.style) managerContainer.style.display = 'none';
        if (typeof global.render === 'function') global.render();
      } else {
        if (draftMain?.style) draftMain.style.display = 'none';
        if (draftHeaderRows) {
          for (const row of draftHeaderRows) {
            if (row?.style) row.style.display = 'none';
          }
        }
        if (managerContainer?.style) managerContainer.style.display = 'block';

        // Load data corresponding to the view
        if (viewName === 'team') {
          await fetchTeamView();
        } else if (viewName === 'leagues') {
          await fetchLeagues();
        } else if (viewName === 'news') {
          const isStale =
            typeof global.inSeasonManager?.isNewsStale === 'function'
              ? global.inSeasonManager.isNewsStale()
              : isNewsStale();
          if (isStale && inSeasonState.isServerOnline) {
            const doRefresh = global.inSeasonManager?.refreshNews || refreshNews;
            await doRefresh(false);
          } else {
            const doFetch = global.inSeasonManager?.fetchNews || fetchNews;
            await doFetch({
              impact: inSeasonState.newsFilter,
              leagueId: inSeasonState.newsLeagueFilter,
              offset: (inSeasonState.newsPage || 0) * (inSeasonState.newsPageSize || 20),
            });
          }
        } else if (viewName === 'waivers') {
          await fetchWatchlist();
          await fetchWaivers();
        } else if (viewName === 'rankings') {
          await fetchPowerRankings();
        }

        if (typeof global.renderManagerView === 'function') {
          global.renderManagerView();
        }
      }
    }
  }

  async function fetchPlayerDetails(playerName, leagueId = null) {
    if (!playerName) return null;
    const normKey = normalizePlayerName(playerName);
    if (inSeasonState.playerDetailsCache[normKey]) {
      inSeasonState.activePlayerDetails = inSeasonState.playerDetailsCache[normKey];
      return inSeasonState.activePlayerDetails;
    }
    try {
      const res = await apiRequest('/api/manager/player/details', 'POST', {
        name: playerName,
        league_id: leagueId || inSeasonState.activeLeagueId || null,
      });
      if (res?.ok && res.details) {
        inSeasonState.playerDetailsCache[normKey] = res.details;
        inSeasonState.activePlayerDetails = res.details;
        return res.details;
      }
    } catch (err) {
      console.error('Failed to fetch player details for', playerName, err);
    }
    return null;
  }

  // Export to global scope
  global.inSeasonState = inSeasonState;
  global.normalizePlayerName = normalizePlayerName;
  global.inSeasonManager = {
    setView,
    selectLeague,
    syncLeague,
    fetchLeagues,
    fetchTeamView,
    fetchNews,
    refreshNews,
    setLeagueTeam,
    toggleNewsAi,
    fetchPlayerNewsSummary,
    isNewsStale,
    fetchWaivers,
    fetchWatchlist,
    toggleWatchlist,
    saveWatchlistNote,
    fetchPowerRankings,
    fetchPlayerDetails,
    normalizePlayerName,
    seedDemoData,
    saveLocalCache,
    getUnsyncedDraftLeagues,
    pullDraftLeagues,
  };
})(typeof window !== 'undefined' ? window : globalThis);
