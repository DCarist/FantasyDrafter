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
    newsFetchError: null,
    newsLeagueStatuses: [],
    newsSyncNotice: null,
    serverIncompatible: false,
    serverIncompatibleNotice: null,
    isNewsSyncing: false,
    newsSyncPendingScope: null, // 'portfolio' | 'feeds'
    waivers: [],
    waiverFilters: {
      leagueId: 'all',
      format: 'dyn_sf',
      pos: 'ALL',
      needsOnly: false,
      watchlistOnly: false,
      hideUnavailable: false,
      search: '',
    },
    watchlist: {},
    powerRankings: null,
    powerRankingsByLeague: {},
    playerDetailsCache: {},
    activePlayerDetails: null,
    activePlayerModalTab: 'overview',
    isServerOnline: true,
    lastSyncTimestamp: null,
  };
  let detailsCacheGeneration = 0;
  let waiverRequestGen = 0;
  let viewSessionId = 0;
  let newsRequestId = 0;
  let managerStylesPromise = null;

  function ensureManagerStyles() {
    if (typeof document === 'undefined') {
      return Promise.reject(new Error('Document is not available'));
    }
    const existingLink =
      typeof document.querySelector === 'function'
        ? document.querySelector('link[href*="css/manager-views.css"]')
        : null;
    if (existingLink && existingLink.dataset?.loaded === 'true') {
      return Promise.resolve();
    }
    if (managerStylesPromise) {
      return managerStylesPromise;
    }

    managerStylesPromise = new Promise((resolve, reject) => {
      const link = existingLink || document.createElement('link');
      if (!existingLink) {
        link.rel = 'stylesheet';
        link.href = 'css/manager-views.css';
      }

      const onLoad = () => {
        link.removeEventListener('load', onLoad);
        link.removeEventListener('error', onError);
        if (link.dataset) link.dataset.loaded = 'true';
        resolve();
      };

      const onError = () => {
        link.removeEventListener('load', onLoad);
        link.removeEventListener('error', onError);
        if (link.parentNode) {
          link.parentNode.removeChild(link);
        } else if (typeof link.remove === 'function') {
          link.remove();
        }
        managerStylesPromise = null;
        reject(new Error('Failed to load manager stylesheet'));
      };

      link.addEventListener('load', onLoad);
      link.addEventListener('error', onError);

      if (!existingLink) {
        document.head.appendChild(link);
      }
    });

    return managerStylesPromise;
  }

  function getDetailsCacheGeneration() {
    return detailsCacheGeneration;
  }

  function invalidatePlayerDetailsCache() {
    detailsCacheGeneration++;
    inSeasonState.playerDetailsCache = {};
  }

  function bumpWaiverGeneration() {
    return ++waiverRequestGen;
  }

  function getWaiverGeneration() {
    return waiverRequestGen;
  }

  function getViewGeneration() {
    return viewSessionId;
  }

  function getWaiverFilterSignature(wf) {
    return JSON.stringify([
      wf?.leagueId || 'all',
      wf?.format || 'dyn_sf',
      wf?.pos || 'ALL',
      Boolean(wf?.needsOnly),
      Boolean(wf?.watchlistOnly),
      Boolean(wf?.hideUnavailable),
      (wf?.search || '').trim(),
    ]);
  }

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
            inSeasonState.newsFetchError = cached.newsFetchError || null;
            inSeasonState.newsLeagueStatuses = Array.isArray(cached.newsLeagueStatuses)
              ? cached.newsLeagueStatuses
              : [];
            inSeasonState.newsSyncNotice = cached.newsSyncNotice || null;
            inSeasonState.serverIncompatible = Boolean(cached.serverIncompatible);
            inSeasonState.serverIncompatibleNotice = cached.serverIncompatibleNotice || null;
            inSeasonState.waivers = Array.isArray(cached.waivers) ? cached.waivers : [];
            inSeasonState.waiverFilters = {
              leagueId: cached.waiverFilters?.leagueId || 'all',
              format: cached.waiverFilters?.format || 'dyn_sf',
              pos: cached.waiverFilters?.pos || 'ALL',
              needsOnly: Boolean(cached.waiverFilters?.needsOnly),
              watchlistOnly: Boolean(cached.waiverFilters?.watchlistOnly),
              hideUnavailable: Boolean(cached.waiverFilters?.hideUnavailable),
              search: cached.waiverFilters?.search || '',
            };
            inSeasonState.watchlist =
              cached.watchlist && typeof cached.watchlist === 'object' ? cached.watchlist : {};
            inSeasonState.powerRankingsByLeague =
              cached.powerRankingsByLeague && typeof cached.powerRankingsByLeague === 'object'
                ? cached.powerRankingsByLeague
                : {};
            const cachedPr = cached.powerRankings;
            if (cachedPr && typeof cachedPr === 'object') {
              if (cachedPr.league_id) {
                inSeasonState.powerRankingsByLeague[cachedPr.league_id] = cachedPr;
                if (inSeasonState.activeLeagueId === cachedPr.league_id) {
                  inSeasonState.powerRankings = cachedPr;
                } else {
                  inSeasonState.powerRankings =
                    inSeasonState.powerRankingsByLeague[inSeasonState.activeLeagueId] || null;
                }
              } else {
                inSeasonState.powerRankings = null;
              }
            } else if (
              inSeasonState.activeLeagueId &&
              inSeasonState.powerRankingsByLeague[inSeasonState.activeLeagueId]
            ) {
              inSeasonState.powerRankings =
                inSeasonState.powerRankingsByLeague[inSeasonState.activeLeagueId];
            } else {
              inSeasonState.powerRankings = null;
            }
            inSeasonState.lastSyncTimestamp = cached.lastSyncTimestamp || null;
            migrateWatchlistNotes();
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
        const activePr =
          inSeasonState.powerRankings &&
          inSeasonState.powerRankings.league_id === inSeasonState.activeLeagueId
            ? inSeasonState.powerRankings
            : inSeasonState.powerRankingsByLeague?.[inSeasonState.activeLeagueId] || null;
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
          newsFetchError: inSeasonState.newsFetchError,
          newsLeagueStatuses: inSeasonState.newsLeagueStatuses,
          newsSyncNotice: inSeasonState.newsSyncNotice,
          serverIncompatible: inSeasonState.serverIncompatible,
          serverIncompatibleNotice: inSeasonState.serverIncompatibleNotice,
          waivers: inSeasonState.waivers,
          waiverFilters: inSeasonState.waiverFilters,
          watchlist: inSeasonState.watchlist,
          powerRankings: activePr,
          powerRankingsByLeague: inSeasonState.powerRankingsByLeague || {},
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
        const errObj = data && typeof data === 'object' ? data : {};
        return {
          ok: false,
          status: typeof errObj.status === 'number' ? errObj.status : res.status,
          error: errObj.error || `HTTP ${res.status}`,
          method,
          endpoint,
          request_id: errObj.request_id || null,
          ...errObj,
        };
      }
      return data;
    } catch (_jsonErr) {
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: `HTTP ${res.status}`,
          method,
          endpoint,
        };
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

  async function checkServerCompatibility() {
    const res = await apiRequest('/api/manager/status');
    if (!res) {
      // Network/transport failure: server is unreachable
      return { ok: false, offline: true, incompatible: false };
    }

    if (res.ok) {
      const version = typeof res.manager_api_version === 'number' ? res.manager_api_version : 0;
      if (version < 2) {
        inSeasonState.serverIncompatible = true;
        inSeasonState.serverIncompatibleNotice = {
          message:
            'This server predates news sync. Stop/restart D.R.A.G.O., then reload this page.',
          diagnostic: `GET /api/manager/status (HTTP 200, manager_api_version: ${res.manager_api_version !== undefined ? res.manager_api_version : 'missing'})`,
        };
        saveLocalCache();
        return { ok: false, incompatible: true, version, res };
      }
      inSeasonState.serverIncompatible = false;
      inSeasonState.serverIncompatibleNotice = null;
      saveLocalCache();
      return { ok: true, incompatible: false, version, res };
    }

    if (res.status === 404) {
      inSeasonState.serverIncompatible = true;
      inSeasonState.serverIncompatibleNotice = {
        message: 'This server predates news sync. Stop/restart D.R.A.G.O., then reload this page.',
        diagnostic: `${res.method || 'GET'} ${res.endpoint || '/api/manager/status'} (HTTP 404)`,
      };
      saveLocalCache();
      return { ok: false, incompatible: true, res };
    }

    // Other HTTP error (500, 502, etc.): general server status error, NOT a version skew
    inSeasonState.serverIncompatible = false;
    inSeasonState.serverIncompatibleNotice = null;
    const diag = `${res.method || 'GET'} ${res.endpoint || '/api/manager/status'} (HTTP ${res.status || 'ERR'})`;
    const errMsg = `${diag}: ${res.error || 'Server status check failed'}`;
    inSeasonState.newsRefreshError = errMsg;
    inSeasonState.newsSyncNotice = {
      type: 'error',
      message: errMsg,
      diagnostic: diag,
    };
    saveLocalCache();
    return { ok: false, statusError: true, status: res.status, error: errMsg, res };
  }

  async function fetchLeagues() {
    const res = await apiRequest('/api/manager/leagues');
    if (res?.ok && Array.isArray(res.leagues)) {
      inSeasonState.leagues = res.leagues;
      const leagueIds = new Set(res.leagues.map((l) => l.id));
      const hadActiveId = inSeasonState.activeLeagueId;
      if (!hadActiveId || !leagueIds.has(hadActiveId)) {
        inSeasonState.activeLeagueId = res.leagues.length > 0 ? res.leagues[0].id : null;
      }
      if (!inSeasonState.activeLeagueId) {
        inSeasonState.rosterData = null;
        inSeasonState.powerRankings = null;
      } else {
        if (
          inSeasonState.rosterData &&
          inSeasonState.rosterData.league_id !== inSeasonState.activeLeagueId
        ) {
          inSeasonState.rosterData = null;
        }
        if (
          inSeasonState.powerRankings?.league_id &&
          inSeasonState.powerRankings.league_id !== inSeasonState.activeLeagueId
        ) {
          inSeasonState.powerRankings =
            inSeasonState.powerRankingsByLeague?.[inSeasonState.activeLeagueId] || null;
        } else if (hadActiveId !== inSeasonState.activeLeagueId) {
          inSeasonState.powerRankings =
            inSeasonState.powerRankingsByLeague?.[inSeasonState.activeLeagueId] || null;
        }
      }
      if (
        inSeasonState.powerRankingsByLeague &&
        typeof inSeasonState.powerRankingsByLeague === 'object'
      ) {
        for (const id of Object.keys(inSeasonState.powerRankingsByLeague)) {
          if (!leagueIds.has(id)) {
            delete inSeasonState.powerRankingsByLeague[id];
          }
        }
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
      inSeasonState.powerRankings = inSeasonState.powerRankingsByLeague?.[leagueId] || null;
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
    const url = `/api/manager/roster?league_id=${encodeURIComponent(leagueId)}${teamId ? `&team_id=${encodeURIComponent(teamId)}` : ''}`;
    const res = await apiRequest(url);
    // Guard against state mutation by old request if activeLeagueId changed while in-flight!
    if (inSeasonState.activeLeagueId !== leagueId) {
      return null;
    }
    if (res?.ok && res.data) {
      inSeasonState.rosterData = res.data;
      inSeasonState.activeTeamId = res.data.team_id || null;
      saveLocalCache();
      migrateWatchlistNotes();
    } else {
      if (inSeasonState.rosterData && inSeasonState.rosterData.league_id !== leagueId) {
        inSeasonState.rosterData = null;
        saveLocalCache();
      }
    }
    return inSeasonState.rosterData;
  }

  async function fetchNews(impactOrOpts = null, limit = null, offset = null, leagueId = null) {
    const thisRequestId = ++newsRequestId;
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

    const qParts = [`limit=${encodeURIComponent(lim)}`, `offset=${encodeURIComponent(off)}`];
    if (impact && impact !== 'all') {
      qParts.push(`impact=${encodeURIComponent(impact)}`);
    }
    if (lId && lId !== 'all') {
      qParts.push(`league_id=${encodeURIComponent(lId)}`);
    }

    const endpoint = `/api/manager/news?${qParts.join('&')}`;
    const res = await apiRequest(endpoint);
    if (thisRequestId !== newsRequestId) {
      return { news: inSeasonState.news, meta: inSeasonState.newsMeta };
    }
    if (res?.ok && Array.isArray(res.news)) {
      inSeasonState.news = res.news;
      if (res.meta && typeof res.meta === 'object') {
        inSeasonState.newsMeta = res.meta;
      }
      inSeasonState.newsFetchError = null;
      saveLocalCache();
    } else if (res && !res.ok) {
      const diag = `${res.method || 'GET'} ${res.endpoint || endpoint} (HTTP ${res.status || 'ERR'})`;
      inSeasonState.newsFetchError = `${diag}: ${res.error || 'Failed to fetch news'}`;
      saveLocalCache();
    }
    return { news: inSeasonState.news, meta: inSeasonState.newsMeta };
  }

  async function refreshNews(syncRosters = false, force = false, options = {}) {
    inSeasonState.isNewsSyncing = true;
    inSeasonState.newsSyncPendingScope = syncRosters ? 'portfolio' : 'feeds';
    if (typeof global.renderManagerView === 'function') {
      global.renderManagerView();
    }
    try {
      if (!options?.knownCompatible) {
        const compat = await checkServerCompatibility();
        if (!compat.ok) {
          if (compat.incompatible) {
            inSeasonState.newsRefreshError =
              inSeasonState.serverIncompatibleNotice?.message || 'Server incompatible.';
            inSeasonState.newsSyncNotice = null;
            await fetchNews({
              impact: inSeasonState.newsFilter,
              leagueId: inSeasonState.newsLeagueFilter,
              offset: 0,
            });
            saveLocalCache();
            return {
              ok: false,
              incompatible: true,
              error: inSeasonState.serverIncompatibleNotice?.message,
              diagnostic: inSeasonState.serverIncompatibleNotice?.diagnostic,
            };
          }
          if (compat.statusError) {
            await fetchNews({
              impact: inSeasonState.newsFilter,
              leagueId: inSeasonState.newsLeagueFilter,
              offset: 0,
            });
            saveLocalCache();
            return {
              ok: false,
              statusError: true,
              status: compat.status,
              error: compat.error,
            };
          }
          if (compat.offline) {
            saveLocalCache();
            return { ok: false, offline: true, error: 'Server offline' };
          }
        }
      }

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

      if (res?.status === 404) {
        inSeasonState.serverIncompatible = true;
        inSeasonState.serverIncompatibleNotice = {
          message:
            'This server predates news sync. Stop/restart D.R.A.G.O., then reload this page.',
          diagnostic: `${res.method || 'POST'} ${res.endpoint || '/api/manager/news/refresh'} (HTTP 404)`,
        };
        inSeasonState.newsRefreshError = inSeasonState.serverIncompatibleNotice.message;
        inSeasonState.newsSyncNotice = null;
        saveLocalCache();
        return {
          ok: false,
          status: 404,
          incompatible: true,
          error: inSeasonState.serverIncompatibleNotice.message,
          diagnostic: inSeasonState.serverIncompatibleNotice.diagnostic,
        };
      }

      if (res?.status === 429) {
        inSeasonState.newsRefreshError =
          res.error || 'Rate limit exceeded: Please wait before refreshing again';
        inSeasonState.newsSyncNotice = {
          type: 'warn',
          message:
            res.error || 'News was just refreshed. Please wait 2 seconds before syncing again.',
          diagnostic: `${res.method || 'POST'} ${res.endpoint || '/api/manager/news/refresh'} (HTTP 429)`,
        };
        saveLocalCache();
        return { ok: false, status: 429, error: inSeasonState.newsRefreshError };
      }

      if (!res?.ok) {
        const errMsg =
          res?.error ||
          (res?.status ? `HTTP ${res.status}` : 'News refresh could not be completed.');
        const diag = `${res?.method || 'POST'} ${res?.endpoint || '/api/manager/news/refresh'} (HTTP ${res?.status || 'ERR'})${res?.request_id ? ` [req: ${res.request_id}]` : ''}`;
        inSeasonState.newsRefreshError = errMsg;
        inSeasonState.newsSyncNotice = {
          type: 'error',
          message: errMsg,
          diagnostic: diag,
        };
        saveLocalCache();
        return { ok: false, status: res?.status, error: errMsg, diagnostic: diag };
      }

      const refreshData = res?.refresh || {};
      const currentStatus = refreshData.status;

      const currentProviderStatus =
        refreshData.provider_status && typeof refreshData.provider_status === 'object'
          ? refreshData.provider_status
          : {};
      const currentErrors =
        refreshData.errors && typeof refreshData.errors === 'object' ? refreshData.errors : {};

      const currentProvEntries = Object.entries(currentProviderStatus);
      const hasProviderData =
        currentProvEntries.length > 0 || Object.keys(currentErrors).length > 0;

      const failedCurrentProviders = currentProvEntries.filter(
        ([, st]) => st && (st.status === 'error' || st.error || st.last_error),
      );
      for (const [p, err] of Object.entries(currentErrors)) {
        if (!failedCurrentProviders.some(([name]) => name === p)) {
          failedCurrentProviders.push([p, { status: 'error', last_error: err }]);
        }
      }

      const okCurrentProviders = currentProvEntries.filter(
        ([, st]) => st && st.status === 'ok' && !st.error && !st.last_error,
      );

      const isExplicitError = currentStatus === 'error';
      const allFeedsFailed =
        isExplicitError ||
        (hasProviderData &&
          currentProvEntries.length > 0 &&
          failedCurrentProviders.length === currentProvEntries.length);

      const allProvidersExplicitlyOk =
        currentProvEntries.length > 0 &&
        okCurrentProviders.length === currentProvEntries.length &&
        Object.keys(currentErrors).length === 0;

      const feedsSucceeded = !isExplicitError && currentStatus === 'ok' && allProvidersExplicitlyOk;

      const isPartialFeed =
        !allFeedsFailed && !feedsSucceeded && (currentStatus === 'partial' || hasProviderData);

      const hasProviderResult = isExplicitError || (Boolean(currentStatus) && hasProviderData);

      inSeasonState.newsLeagueStatuses = Array.isArray(res?.league_statuses)
        ? res.league_statuses
        : [];
      const totalLeagues = inSeasonState.newsLeagueStatuses.length;
      const syncedLeagues = inSeasonState.newsLeagueStatuses.filter((st) => st.ok).length;
      const failedLeagues = inSeasonState.newsLeagueStatuses.filter((st) => !st.ok).length;
      const allLeaguesFailed = totalLeagues > 0 && syncedLeagues === 0;
      const someLeaguesFailed = totalLeagues > 0 && failedLeagues > 0;

      if (!hasProviderResult) {
        inSeasonState.newsRefreshError =
          refreshData.error || 'News refresh response lacks provider status.';
      } else if (allFeedsFailed) {
        inSeasonState.newsRefreshError =
          refreshData.error ||
          (failedCurrentProviders.length > 0
            ? failedCurrentProviders
                .map(([k, st]) => `${k.toUpperCase()}: ${st.last_error || st.error || 'error'}`)
                .join(', ')
            : 'All news feeds failed to refresh.');
      } else {
        inSeasonState.newsRefreshError = null;
      }

      if (feedsSucceeded) {
        inSeasonState.lastNewsSyncTimestamp =
          refreshData.last_success || inSeasonState.lastNewsSyncTimestamp;
      }

      // Merge into newsMeta ONLY for display
      if (hasProviderData) {
        const merged = { ...(inSeasonState.newsMeta.provider_status || {}) };
        Object.assign(merged, currentProviderStatus);
        for (const [p, err] of Object.entries(currentErrors)) {
          merged[p] = { ...(merged[p] || {}), status: 'error', last_error: err };
        }
        inSeasonState.newsMeta.provider_status = merged;
      }

      if (
        feedsSucceeded ||
        isPartialFeed ||
        currentStatus === 'partial' ||
        okCurrentProviders.length > 0 ||
        (refreshData.items_ingested && refreshData.items_ingested > 0) ||
        (syncRosters && inSeasonState.newsLeagueStatuses.some((status) => status.ok))
      ) {
        invalidatePlayerDetailsCache();
      }

      await fetchCurrentView();

      const uniquePlayers = inSeasonState.newsMeta?.unique_players ?? 0;
      const itemsIngested = refreshData.items_ingested ?? 0;
      const timeStr = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      if (!hasProviderResult) {
        inSeasonState.newsSyncNotice = {
          type: 'warn',
          scope: syncRosters ? 'portfolio' : 'feeds',
          message: 'News refresh response did not include feed provider status.',
        };
      } else if (allFeedsFailed && (!syncRosters || totalLeagues === 0 || allLeaguesFailed)) {
        inSeasonState.newsSyncNotice = {
          type: 'error',
          scope: syncRosters ? 'portfolio' : 'feeds',
          message:
            syncRosters && totalLeagues > 0
              ? `Portfolio sync failed: All news feeds failed and all ${totalLeagues} league rosters failed to sync.`
              : `News feed update failed: ${inSeasonState.newsRefreshError || 'All news feeds failed to refresh.'}`,
        };
      } else if (syncRosters && totalLeagues > 0 && allLeaguesFailed) {
        inSeasonState.newsSyncNotice = {
          type: 'error',
          scope: 'portfolio',
          message: `Roster sync failed: All ${totalLeagues} monitored leagues failed to synchronize rosters.`,
        };
      } else if (isPartialFeed || (syncRosters && someLeaguesFailed) || allFeedsFailed) {
        const reasons = [];
        if (isPartialFeed || allFeedsFailed) {
          if (failedCurrentProviders.length > 0) {
            const provSummary = failedCurrentProviders
              .map(([k, st]) => `${k.toUpperCase()}: ${st.last_error || st.error || 'error'}`)
              .join(', ');
            reasons.push(
              allFeedsFailed ? 'all news feeds failed' : `feeds partial (${provSummary})`,
            );
          } else {
            reasons.push('feeds partial');
          }
        }
        if (syncRosters && someLeaguesFailed) {
          reasons.push(`${failedLeagues} of ${totalLeagues} leagues failed`);
        }
        inSeasonState.newsSyncNotice = {
          type: 'warn',
          scope: syncRosters ? 'portfolio' : 'feeds',
          message: syncRosters
            ? `Partial sync: Synchronized ${syncedLeagues} of ${totalLeagues} leagues (${uniquePlayers} players monitored). Issues: ${reasons.join('; ')}.`
            : `Partial feed update: ${reasons.join('; ')}. Displaying latest available stories.`,
        };
      } else {
        inSeasonState.newsSyncNotice = {
          type: 'success',
          scope: syncRosters ? 'portfolio' : 'feeds',
          message: syncRosters
            ? `Synchronized rosters across ${syncedLeagues} of ${totalLeagues || inSeasonState.leagues.length} leagues (${uniquePlayers} players monitored). ${itemsIngested > 0 ? `${itemsIngested} new stories ingested.` : 'News feeds are up to date.'} (at ${timeStr})`
            : `News feeds are up to date (${itemsIngested > 0 ? `${itemsIngested} new stories ingested` : 'no new stories'}). (at ${timeStr})`,
        };
      }

      saveLocalCache();
      const overallSuccess =
        hasProviderResult && feedsSucceeded && (!syncRosters || !allLeaguesFailed);
      return overallSuccess
        ? res
        : {
            ...(res || {}),
            ok: false,
            error: inSeasonState.newsRefreshError || inSeasonState.newsSyncNotice?.message,
          };
    } finally {
      inSeasonState.isNewsSyncing = false;
      inSeasonState.newsSyncPendingScope = null;
      if (typeof global.renderManagerView === 'function') {
        global.renderManagerView();
      }
    }
  }

  async function setLeagueTeam(leagueId, teamId) {
    if (!leagueId || !teamId) return { ok: false, error: 'League ID and Team ID required' };
    const res = await apiRequest('/api/manager/leagues/team', 'POST', {
      league_id: leagueId,
      team_id: teamId,
    });
    if (res?.ok) {
      // Invalidate dossier cache after selection refresh
      invalidatePlayerDetailsCache();
      await fetchLeagues();
      if (inSeasonState.activeLeagueId === leagueId) {
        await fetchTeamView(leagueId, teamId);
      }
      await fetchNews({ offset: 0 });
      saveLocalCache();
      return res;
    }
    return res || { ok: false, error: 'Failed to update team for league' };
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
      invalidatePlayerDetailsCache();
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
    if (inSeasonState.serverIncompatible) return true;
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
    if (filters && typeof filters === 'object') {
      inSeasonState.waiverFilters = { ...inSeasonState.waiverFilters, ...filters };
    }
    const reqGen = ++waiverRequestGen;
    const wf = inSeasonState.waiverFilters;
    const reqSignature = getWaiverFilterSignature(wf);
    const reqView = inSeasonState.currentView;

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
    if (wf.hideUnavailable) {
      params.set('hide_unavailable', 'true');
    }
    if (wf.search?.trim()) {
      params.set('search', wf.search.trim());
    }

    let res = null;
    let fetchError = null;
    try {
      res = await apiRequest(`/api/manager/waivers?${params.toString()}`);
    } catch (err) {
      fetchError = err;
    }

    const isCurrent =
      reqGen === waiverRequestGen &&
      reqSignature === getWaiverFilterSignature(inSeasonState.waiverFilters) &&
      reqView === inSeasonState.currentView;

    if (!isCurrent) {
      return inSeasonState.waivers;
    }

    if (!fetchError && res?.ok && Array.isArray(res.waivers)) {
      inSeasonState.waivers = res.waivers;
      migrateWatchlistNotes(res.waivers.map((w) => w.name || w.player?.name).filter(Boolean));
      saveLocalCache();
    }
    return inSeasonState.waivers;
  }

  async function fetchWatchlist() {
    const res = await apiRequest('/api/manager/watchlist');
    if (res?.ok && res.watchlist && typeof res.watchlist === 'object') {
      inSeasonState.watchlist = res.watchlist;
      saveLocalCache();
      migrateWatchlistNotes();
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

  function migrateWatchlistNotes(additionalKnownNames = []) {
    if (!inSeasonState.watchlist || typeof inSeasonState.watchlist !== 'object') {
      return 0;
    }

    const knownNames = new Set();

    // Full draft / global player pool if available
    const pool = (typeof window !== 'undefined' ? window.PLAYERS : null) || global.PLAYERS;
    if (Array.isArray(pool)) {
      for (const p of pool) {
        if (p?.name && typeof p.name === 'string') knownNames.add(p.name);
      }
    }
    const draftSt =
      (typeof window !== 'undefined' ? window.state : null) || global.state || global.draftState;
    if (draftSt?.playerSnapshots && typeof draftSt.playerSnapshots === 'object') {
      for (const snap of Object.values(draftSt.playerSnapshots)) {
        if (snap?.name && typeof snap.name === 'string') knownNames.add(snap.name);
      }
    }

    if (Array.isArray(additionalKnownNames)) {
      for (const n of additionalKnownNames) {
        if (n && typeof n === 'string') knownNames.add(n);
      }
    }
    if (Array.isArray(inSeasonState.waivers)) {
      for (const w of inSeasonState.waivers) {
        const n = w.name || w.player?.name;
        if (n && typeof n === 'string') knownNames.add(n);
      }
    }
    if (inSeasonState.rosterData) {
      const allRoster = [
        ...(inSeasonState.rosterData.starters || []),
        ...(inSeasonState.rosterData.bench || []),
        ...(inSeasonState.rosterData.taxi || []),
        ...(inSeasonState.rosterData.ir || []),
      ];
      for (const p of allRoster) {
        if (p?.name && typeof p.name === 'string') knownNames.add(p.name);
      }
    }
    if (inSeasonState.playerDetailsCache) {
      for (const d of Object.values(inSeasonState.playerDetailsCache)) {
        if (d?.player?.name && typeof d.player.name === 'string') {
          knownNames.add(d.player.name);
        }
      }
    }
    if (inSeasonState.activePlayerDetails?.player?.name) {
      knownNames.add(inSeasonState.activePlayerDetails.player.name);
    }

    if (knownNames.size === 0) {
      return 0;
    }

    // Compute full known canonical keys to protect single-word and existing canonical identities
    const knownCanonicalKeys = new Set();
    for (const raw of knownNames) {
      const canon = normalizePlayerName(raw);
      if (canon) knownCanonicalKeys.add(canon);
    }

    const legacyToCanonicals = new Map();
    for (const raw of knownNames) {
      const canon = normalizePlayerName(raw);
      if (!canon) continue;

      const leg1 = String(raw)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      const leg2 = canon.replace(/\s+/g, '');

      for (const leg of [leg1, leg2]) {
        // Never map a key as legacy if it is itself a known canonical identity
        if (leg && leg !== canon && !knownCanonicalKeys.has(leg)) {
          let s = legacyToCanonicals.get(leg);
          if (!s) {
            s = new Set();
            legacyToCanonicals.set(leg, s);
          }
          s.add(canon);
        }
      }
    }

    let migrated = 0;
    const watchlistKeys = Object.keys(inSeasonState.watchlist);
    for (const key of watchlistKeys) {
      // Never migrate a key that itself is a known canonical identity
      if (knownCanonicalKeys.has(key)) {
        continue;
      }

      const canonicals = legacyToCanonicals.get(key);
      if (canonicals?.size !== 1) {
        // Unattributed or ambiguous across full pool: preserve unchanged
        continue;
      }

      const targetCanon = Array.from(canonicals)[0];
      if (inSeasonState.watchlist[targetCanon] !== undefined) {
        // Existing canonical entry wins: do not overwrite
        continue;
      }

      inSeasonState.watchlist[targetCanon] = inSeasonState.watchlist[key];
      delete inSeasonState.watchlist[key];
      migrated++;

      if (Array.isArray(inSeasonState.waivers)) {
        for (const w of inSeasonState.waivers) {
          const pNorm = normalizePlayerName(w.name || w.player?.name);
          if (pNorm === targetCanon) {
            w.watchlist_note = inSeasonState.watchlist[targetCanon];
            w.is_watchlisted = true;
          }
        }
      }
    }

    if (migrated > 0) {
      saveLocalCache();
    }
    return migrated;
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
    if (inSeasonState.activeLeagueId === leagueId) {
      if (inSeasonState.powerRankings && inSeasonState.powerRankings.league_id !== leagueId) {
        inSeasonState.powerRankings = inSeasonState.powerRankingsByLeague?.[leagueId] || null;
      }
    }
    const res = await apiRequest(
      `/api/manager/power-rankings?league_id=${encodeURIComponent(leagueId)}`,
    );
    // Guard against state mutation by old request if activeLeagueId changed while in-flight!
    if (inSeasonState.activeLeagueId !== leagueId) {
      return null;
    }
    if (res?.ok && res.rankings) {
      if (res.rankings.league_id && res.rankings.league_id !== leagueId) {
        if (inSeasonState.powerRankings && inSeasonState.powerRankings.league_id !== leagueId) {
          inSeasonState.powerRankings = inSeasonState.powerRankingsByLeague?.[leagueId] || null;
          saveLocalCache();
        }
        return inSeasonState.powerRankings;
      }
      const rankings = { ...res.rankings, league_id: res.rankings.league_id || leagueId };
      inSeasonState.powerRankings = rankings;
      if (!inSeasonState.powerRankingsByLeague) {
        inSeasonState.powerRankingsByLeague = {};
      }
      inSeasonState.powerRankingsByLeague[leagueId] = rankings;
      saveLocalCache();
    } else if (res && !res.ok) {
      if (inSeasonState.powerRankings && inSeasonState.powerRankings.league_id !== leagueId) {
        inSeasonState.powerRankings = inSeasonState.powerRankingsByLeague?.[leagueId] || null;
        saveLocalCache();
      }
    }
    return inSeasonState.powerRankings;
  }

  async function syncLeague(leagueId = inSeasonState.activeLeagueId) {
    const targetId = leagueId || inSeasonState.activeLeagueId;
    if (!targetId) {
      return { ok: false, error: 'No league selected to sync' };
    }
    try {
      const res = await apiRequest('/api/manager/sync', 'POST', { league_id: targetId });
      if (res?.ok) {
        inSeasonState.lastSyncTimestamp = new Date().toISOString();
        // Invalidate dossier cache after roster refresh
        invalidatePlayerDetailsCache();
        saveLocalCache();
        return res;
      }
      return res || { ok: false, error: 'Sync request failed' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function syncAllLeagues(leagueIds = null) {
    try {
      const manualDrafts = {};
      const connectedLeagues = Array.isArray(inSeasonState.leagues) ? inSeasonState.leagues : [];
      for (const lg of connectedLeagues) {
        if (String(lg.platform || 'manual').toLowerCase() !== 'manual') continue;
        let st = null;
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem(`fantasy_drafter_league_${lg.id}`);
            if (raw) st = JSON.parse(raw);
          }
        } catch (_e) {}
        if (!st && global.state && global.state.activeLeagueId === lg.id) {
          st = global.state;
        }
        if (st && typeof st === 'object') {
          manualDrafts[lg.id] = {
            ...st,
            tradedPicks: st.tradedPicks || st.settings?.tradedPicks || {},
            playerSnapshots: st.playerSnapshots || {},
          };
        }
      }
      const payload = { action: 'sync_all', manual_drafts: manualDrafts };
      if (Array.isArray(leagueIds) && leagueIds.length > 0) {
        payload.league_ids = leagueIds;
      }
      const res = await apiRequest('/api/manager/sync', 'POST', payload);
      if (res && (res.ok || (res.synced || 0) > 0)) {
        inSeasonState.lastSyncTimestamp = new Date().toISOString();
        invalidatePlayerDetailsCache();
        saveLocalCache();
      }
      return res || { ok: false, error: 'Bulk sync request failed' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function fetchCurrentView() {
    const requestSession = viewSessionId;
    const currentView = inSeasonState.currentView;
    if (currentView === 'draft') {
      return;
    }
    // League selectors/status are visible on manager surfaces; refresh them once.
    // Retain last-good snapshots on failure. Every view re-reads its data on entry.
    await fetchLeagues();
    if (requestSession !== viewSessionId || inSeasonState.currentView !== currentView) return;
    const capturedLeagueId = inSeasonState.activeLeagueId;

    if (currentView === 'team') {
      await fetchTeamView(capturedLeagueId);
      if (
        requestSession !== viewSessionId ||
        inSeasonState.currentView !== 'team' ||
        inSeasonState.activeLeagueId !== capturedLeagueId
      ) {
        return;
      }
    } else if (currentView === 'waivers') {
      bumpWaiverGeneration();
      await fetchWatchlist();
      if (requestSession !== viewSessionId || inSeasonState.currentView !== 'waivers') {
        return;
      }
      const request = fetchWaivers();
      const reqGen = getWaiverGeneration();
      await request;
      if (
        requestSession !== viewSessionId ||
        inSeasonState.currentView !== 'waivers' ||
        reqGen !== getWaiverGeneration()
      ) {
        return;
      }
    } else if (currentView === 'rankings') {
      await fetchPowerRankings(capturedLeagueId);
      if (
        requestSession !== viewSessionId ||
        inSeasonState.currentView !== 'rankings' ||
        inSeasonState.activeLeagueId !== capturedLeagueId
      ) {
        return;
      }
    } else if (currentView === 'news') {
      await fetchNews({
        impact: inSeasonState.newsFilter,
        leagueId: inSeasonState.newsLeagueFilter,
        offset: (inSeasonState.newsPage || 0) * (inSeasonState.newsPageSize || 20),
      });
      if (requestSession !== viewSessionId || inSeasonState.currentView !== 'news') {
        return;
      }
    }

    return true;
  }

  async function refreshCurrentView() {
    if ((await fetchCurrentView()) && typeof global.renderManagerView === 'function') {
      global.renderManagerView();
    }
  }

  function getUnsyncedDraftLeagues(explicitManifest) {
    let manifest = explicitManifest;
    if (explicitManifest === undefined) {
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem('fantasy_drafter_leagues_manifest');
          if (raw) manifest = JSON.parse(raw);
        }
      } catch (_e) {
        manifest = null;
      }
    }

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
        const isManual = !s.platform || s.platform === 'manual';
        const leagueItem = {
          id: dl.id,
          name: s.leagueName || dl.name || 'Draft League',
          platform: s.platform || 'manual',
          season: s.season || defSeason,
          settings: s,
        };
        if (isManual) {
          leagueItem.my_team_id = s.platformUserId || String(s.slot || 1);
          leagueItem.draft_state = {
            ...st,
            tradedPicks: st.tradedPicks || s.tradedPicks || {},
            playerSnapshots: st.playerSnapshots || {},
          };
        } else if (s.platform !== 'sleeper' && s.platformUserId) {
          leagueItem.my_team_id = s.platformUserId;
        }
        batchPayload.push(leagueItem);
      }
    }

    if (batchPayload.length === 0) return { ok: true, count: 0 };

    try {
      const res = await apiRequest('/api/manager/leagues/batch-add', 'POST', {
        leagues: batchPayload,
      });
      if (res?.ok) {
        invalidatePlayerDetailsCache();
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
      return { ok: false, error: err.message };
    }
  }

  async function seedDemoData() {
    const res = await apiRequest('/api/manager/seed-demo', 'POST', {});
    if (res?.ok) {
      invalidatePlayerDetailsCache();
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
    bumpWaiverGeneration();
    const thisSession = ++viewSessionId;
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
        // Manager view selected. Wait for styles before revealing/rendering manager!
        let didRenderInside = false;
        try {
          await ensureManagerStyles();
        } catch (err) {
          if (thisSession !== viewSessionId || inSeasonState.currentView !== viewName) {
            return;
          }
          // Restore coherent Draft selection/header visibility on failure
          inSeasonState.currentView = 'draft';
          const tabs = document.querySelectorAll('.nav-tab');
          for (const tab of tabs) {
            if (tab.dataset.view === 'draft') {
              tab.classList.add('active');
            } else {
              tab.classList.remove('active');
            }
          }
          if (managerContainer?.style) managerContainer.style.display = 'none';
          if (draftMain?.style) draftMain.style.display = '';
          if (draftHeaderRows) {
            for (const row of draftHeaderRows) {
              if (row?.style) row.style.display = '';
            }
          }
          if (typeof alert === 'function') {
            alert('Failed to load manager styles. Please check your connection and try again.');
          } else {
            console.error('[InSeasonManager] Stylesheet load failure:', err);
          }
          if (typeof global.render === 'function') global.render();
          return;
        }

        // Recheck view generation after await; rapid Draft return wins!
        if (thisSession !== viewSessionId || inSeasonState.currentView !== viewName) {
          return;
        }

        if (draftMain?.style) draftMain.style.display = 'none';
        if (draftHeaderRows) {
          for (const row of draftHeaderRows) {
            if (row?.style) row.style.display = 'none';
          }
        }
        if (managerContainer?.style) managerContainer.style.display = 'block';

        // Load data corresponding to the view
        if (viewName === 'team') {
          const hasValidActive = Boolean(
            inSeasonState.activeLeagueId &&
              inSeasonState.leagues?.some((l) => l.id === inSeasonState.activeLeagueId),
          );
          if (!hasValidActive) {
            const doFetchLeagues = global.inSeasonManager?.fetchLeagues || fetchLeagues;
            await doFetchLeagues();
            if (thisSession !== viewSessionId || inSeasonState.currentView !== 'team') {
              return;
            }
          }
          if (
            inSeasonState.activeLeagueId &&
            inSeasonState.leagues?.some((l) => l.id === inSeasonState.activeLeagueId)
          ) {
            const doFetchTeam = global.inSeasonManager?.fetchTeamView || fetchTeamView;
            await doFetchTeam();
          }
        } else if (viewName === 'leagues') {
          const doFetchLeagues = global.inSeasonManager?.fetchLeagues || fetchLeagues;
          await doFetchLeagues();
        } else if (viewName === 'news') {
          const checkCompat =
            global.inSeasonManager?.checkServerCompatibility || checkServerCompatibility;
          const compat = await checkCompat();
          if (!compat.ok) {
            const doFetch = global.inSeasonManager?.fetchNews || fetchNews;
            await doFetch({
              impact: inSeasonState.newsFilter,
              leagueId: inSeasonState.newsLeagueFilter,
              offset: (inSeasonState.newsPage || 0) * (inSeasonState.newsPageSize || 20),
            });
          } else {
            const isStale =
              typeof global.inSeasonManager?.isNewsStale === 'function'
                ? global.inSeasonManager.isNewsStale()
                : isNewsStale();
            if (isStale && inSeasonState.isServerOnline) {
              const doRefresh = global.inSeasonManager?.refreshNews || refreshNews;
              await doRefresh(false, false, { knownCompatible: true });
              didRenderInside = true;
            } else {
              const doFetch = global.inSeasonManager?.fetchNews || fetchNews;
              await doFetch({
                impact: inSeasonState.newsFilter,
                leagueId: inSeasonState.newsLeagueFilter,
                offset: (inSeasonState.newsPage || 0) * (inSeasonState.newsPageSize || 20),
              });
            }
          }
        } else if (viewName === 'waivers') {
          await fetchWatchlist();
          if (thisSession !== viewSessionId || inSeasonState.currentView !== 'waivers') return;
          await fetchWaivers();
          if (thisSession !== viewSessionId || inSeasonState.currentView !== 'waivers') return;
        } else if (viewName === 'rankings') {
          const hasValidActive = Boolean(
            inSeasonState.activeLeagueId &&
              inSeasonState.leagues?.some((l) => l.id === inSeasonState.activeLeagueId),
          );
          if (!hasValidActive) {
            const doFetchLeagues = global.inSeasonManager?.fetchLeagues || fetchLeagues;
            await doFetchLeagues();
            if (thisSession !== viewSessionId || inSeasonState.currentView !== 'rankings') {
              return;
            }
          }
          if (
            inSeasonState.activeLeagueId &&
            inSeasonState.leagues?.some((l) => l.id === inSeasonState.activeLeagueId)
          ) {
            const doFetchRankings =
              global.inSeasonManager?.fetchPowerRankings || fetchPowerRankings;
            await doFetchRankings();
          }
        }

        if (thisSession !== viewSessionId || inSeasonState.currentView !== viewName) {
          return;
        }

        // Suppress duplicate final render if refreshNews already rendered
        if (!didRenderInside && typeof global.renderManagerView === 'function') {
          global.renderManagerView();
        }
      }
    }
  }

  async function fetchPlayerDetails(playerName) {
    if (!playerName) return null;
    const normKey = normalizePlayerName(playerName);
    if (inSeasonState.playerDetailsCache[normKey]) {
      return inSeasonState.playerDetailsCache[normKey];
    }
    const reqCacheGen = detailsCacheGeneration;
    try {
      const res = await apiRequest('/api/manager/player/details', 'POST', {
        name: playerName,
      });
      // If invalidated while in-flight, return null and do not cache
      if (reqCacheGen !== detailsCacheGeneration) {
        return null;
      }
      if (res?.ok && res.details) {
        inSeasonState.playerDetailsCache[normKey] = res.details;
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
    syncAllLeagues,
    refreshCurrentView,
    ensureManagerStyles,
    fetchLeagues,
    fetchTeamView,
    fetchNews,
    refreshNews,
    checkServerCompatibility,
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
    getWaiverGeneration,
    getViewGeneration,
    saveLocalCache,
    bumpWaiverGeneration,
    getDetailsCacheGeneration,
    invalidatePlayerDetailsCache,
    migrateWatchlistNotes,
    getUnsyncedDraftLeagues,
    pullDraftLeagues,
  };
})(typeof window !== 'undefined' ? window : globalThis);
