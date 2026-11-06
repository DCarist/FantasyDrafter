// ⚡ Live Draft Synchronization Client for Fantasy Drafter (Sleeper & ESPN)
((global) => {
  const SYNC_CHANNEL_NAME = 'fantasy_drafter_sync';

  const syncState = {
    type: 'off', // 'off' | 'sleeper' | 'espn'
    sleeperTimer: null,
    sleeperStatus: 'Disconnected',
    sleeperLastPoll: null,
    sleeperPicksCount: 0,
    espnConnected: false,
    espnLastSeen: null,
    espnLeagueInfo: null,
    channel: null,
    activeTab: 'sleeper',
  };

  let serverRelaySource = null;
  let serverPollTimer = null;
  let lastSyncTimestamp = 0;
  // Sync ownership generation tracking to invalidate stale in-flight continuations across context switches
  let syncGeneration = 0;

  function invalidateSyncContext() {
    syncGeneration++;
  }

  function isSyncContextValid(generation, leagueId, draftId) {
    if (generation !== syncGeneration) return false;
    const currentLeagueId =
      typeof global.getActiveLeagueId === 'function' ? global.getActiveLeagueId() : null;
    if (currentLeagueId !== leagueId) return false;
    const currentDraftId = global.state?.settings?.sleeperDraftId;
    if (!currentDraftId || currentDraftId !== draftId) return false;
    return true;
  }

  function getServerHost() {
    try {
      if (
        typeof window !== 'undefined' &&
        window.location &&
        typeof window.location.origin === 'string' &&
        window.location.origin.startsWith('http')
      ) {
        return window.location.origin;
      }
    } catch (_e) {}
    return 'http://127.0.0.1:8517';
  }

  function reportServerPick(data) {
    const host = getServerHost();
    try {
      fetch(`${host}/api/sync/pick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        mode: 'cors',
      }).catch(() => {});
    } catch (_e) {}
  }

  function reportServerEvent(message, type) {
    const host = getServerHost();
    try {
      fetch(`${host}/api/sync/log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: message, type: type || 'info' }),
        mode: 'cors',
      }).catch(() => {});
    } catch (_e) {}
  }

  function reportServerReset() {
    const host = getServerHost();
    try {
      fetch(`${host}/api/sync/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'drafter', timestamp: Date.now() }),
        mode: 'cors',
      }).catch(() => {});
    } catch (_e) {}
  }

  function initBroadcastSync() {
    // 1. Cross-Origin Local HTTP Relay (SSE & Polling)
    initServerSyncRelay();

    // 2. Window postMessage Listener (in case opened via window.opener)
    window.addEventListener('message', (e) => {
      if (e.data && typeof e.data === 'object' && e.data.source === 'espn') {
        handleIncomingSyncEvent(e.data);
      }
    });

    // 3. BroadcastChannel (same-origin fallback)
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        if (syncState.channel) syncState.channel.close();
        syncState.channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        syncState.channel.onmessage = (e) => {
          if (!e.data) return;
          handleIncomingSyncEvent(e.data);
        };
        syncState.channel.postMessage({ type: 'PING', source: 'drafter' });
      } catch (err) {
        console.warn('BroadcastChannel error:', err);
      }
    }
  }

  function startFallbackPolling() {
    if (!serverPollTimer) {
      serverPollTimer = setInterval(pollServerSync, 3000);
      pollServerSync();
    }
  }

  function stopFallbackPolling() {
    if (serverPollTimer) {
      clearInterval(serverPollTimer);
      serverPollTimer = null;
    }
  }

  function initServerSyncRelay() {
    const host = window.location.origin.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:8517';

    // Try Server-Sent Events (SSE) as primary zero-poll real-time channel
    try {
      if (serverRelaySource) {
        serverRelaySource.close();
        serverRelaySource = null;
      }
      serverRelaySource = new EventSource(`${host}/api/sync/events`);

      serverRelaySource.onopen = () => {
        // SSE connected! Shut down any fallback polling timer
        stopFallbackPolling();
      };

      serverRelaySource.onmessage = (e) => {
        if (!e.data) return;
        stopFallbackPolling();
        try {
          const data = JSON.parse(e.data);
          handleIncomingSyncEvent(data);
        } catch (_err) {
          console.warn('[Sync Relay] Malformed SSE message payload:', _err, e.data);
          reportServerEvent(
            `⚠️ [Sync Relay] Malformed SSE message: ${_err?.message || _err}`,
            'warn',
          );
        }
      };

      serverRelaySource.onerror = () => {
        // SSE disconnected or unavailable: activate fallback polling
        startFallbackPolling();
      };
    } catch (_e) {
      startFallbackPolling();
    }
  }

  function shouldAutoApplyLeagueInfo(info) {
    if (!info?.teams || !Array.isArray(info.teamNames) || info.teamNames.length === 0) return false;
    // Auto-apply if the local draft has not started yet (empty log) AND teamNames are still generic/default
    if (global.state?.log && global.state.log.length === 0 && global.state.settings) {
      const s = global.state.settings;
      const isDefaultNames =
        !s.teamNames ||
        s.teamNames.length === 0 ||
        s.teamNames.every((n, i) => n === `Team ${i + 1}` || n === 'My Team' || n === 'You');
      if (isDefaultNames || s.teams !== info.teams) {
        return true;
      }
    }
    return false;
  }

  async function pollServerSync() {
    const host = window.location.origin.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:8517';
    let data;
    try {
      const res = await fetch(`${host}/api/sync/poll?since=${lastSyncTimestamp}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      data = await res.json();
    } catch (_err) {
      // Server might be running on file:// without local backend or offline
      return;
    }

    if (!data) return;
    if (data.serverTime) lastSyncTimestamp = data.serverTime;

    if (data.leagueInfo?.teams) {
      const wasNew =
        !syncState.espnLeagueInfo ||
        syncState.espnLeagueInfo.teams !== data.leagueInfo.teams ||
        syncState.espnLeagueInfo.mySlot !== data.leagueInfo.mySlot;
      syncState.espnLeagueInfo = data.leagueInfo;
      if (wasNew && shouldAutoApplyLeagueInfo(data.leagueInfo)) {
        applyEspnLeagueSetup(true);
      }
    }

    if (data.espnConnected) {
      syncState.espnConnected = true;
      syncState.espnLastSeen = data.lastSeen || Date.now();
      if (syncState.type !== 'sleeper') {
        syncState.type = 'espn';
      }
      updateSyncBadge();
      updateEspnStatusBox();
    } else {
      if (syncState.type === 'espn' && Date.now() - (syncState.espnLastSeen || 0) > 30000) {
        syncState.espnConnected = false;
        syncState.type = 'off';
        updateSyncBadge();
        updateEspnStatusBox();
      }
    }

    try {
      if (Array.isArray(data.snapshot) && data.snapshot.length > 0) {
        handleSnapshotPicksEvent(data.snapshot, data.leagueInfo);
      } else if (Array.isArray(data.picks)) {
        for (const p of data.picks) {
          handleRemotePickEvent(p);
        }
      }
    } catch (_err) {
      console.error('[Sync Client] Failed to process remote picks:', _err);
      reportServerEvent(
        `❌ [Sync Client] Remote pick handling failed: ${_err?.message || _err}`,
        'error',
      );
    }
  }

  function handleIncomingSyncEvent(data) {
    if (!data) return;
    if (data.leagueInfo?.teams) {
      const wasNew =
        !syncState.espnLeagueInfo ||
        syncState.espnLeagueInfo.teams !== data.leagueInfo.teams ||
        syncState.espnLeagueInfo.mySlot !== data.leagueInfo.mySlot;
      syncState.espnLeagueInfo = data.leagueInfo;
      if (wasNew && shouldAutoApplyLeagueInfo(data.leagueInfo)) {
        applyEspnLeagueSetup(true);
      }
    }
    if (data.type === 'SYNC_CONNECTED' || data.type === 'PONG' || data.type === 'SYNC_STATUS') {
      if (data.espnConnected !== false) {
        syncState.espnConnected = true;
        syncState.espnLastSeen = data.timestamp || data.lastSeen || Date.now();
        if (syncState.type !== 'sleeper') {
          syncState.type = 'espn';
        }
        updateSyncBadge();
        updateEspnStatusBox();
      }
    } else if (data.type === 'DRAFT_SNAPSHOT' && Array.isArray(data.picks)) {
      syncState.espnConnected = true;
      syncState.espnLastSeen = data.timestamp || Date.now();
      if (syncState.type !== 'sleeper') {
        syncState.type = 'espn';
      }
      updateSyncBadge();
      updateEspnStatusBox();
      handleSnapshotPicksEvent(data.picks, data.leagueInfo);
    } else if (data.type === 'PICK_MADE') {
      syncState.espnConnected = true;
      syncState.espnLastSeen = data.timestamp || Date.now();
      if (syncState.type !== 'sleeper') {
        syncState.type = 'espn';
      }
      updateSyncBadge();
      updateEspnStatusBox();
      handleRemotePickEvent(data);
    }
  }

  function handleSnapshotPicksEvent(remotePicks, leagueInfo) {
    if (!Array.isArray(remotePicks) || remotePicks.length === 0) return;
    if (!global.state || !Array.isArray(global.state.log)) return;

    const draftContext = {
      teams: leagueInfo?.teams || global.state.settings.teams || 12,
      slot: leagueInfo?.mySlot || global.state.settings.slot || 1,
      mode: global.state.settings.mode || '3rr',
      teamNames: leagueInfo?.teamNames || global.state.settings.teamNames || null,
    };

    const result = reconcileDraftLog(global.state.log, remotePicks, global.PLAYERS, draftContext);

    if (result.changed) {
      global.state.log = result.log;

      // Clean drafted players from watchlist and queue
      const takenIds = global.state.log.map((e) => e.playerId).filter((id) => id != null);
      if (takenIds.length > 0) {
        global.state.watchlist = cleanWatchlist(global.state.watchlist, takenIds);
        if (typeof cleanQueue === 'function') {
          global.state.queue = cleanQueue(global.state.queue, takenIds);
        }
      }

      global.save();
      if (typeof global.render === 'function') global.render();

      if (result.added > 0) {
        reportServerEvent(
          `⚡ Live Synced ${result.added} new pick(s) from ESPN draft room (Total: #${global.state.log.length})`,
        );
      }
      if (result.rolledBack > 0) {
        reportServerEvent(`⏪ Reconciled draft: ${result.rolledBack} pick(s) rolled back`);
      }
    }
  }

  function handleRemotePickEvent(pickData) {
    if (!pickData?.name) return;
    const current = currentPick();
    let overall = pickData.overall;

    // Default to current on-the-clock pick if not specified or invalid
    if (!overall || overall <= 0) {
      overall = current;
    }

    const existingIdx = global.state.log.findIndex((e) => e.overall === overall);

    // Safety Guard: Protect past settled picks from being overwritten by stale/bad single-pick numbers
    if (existingIdx >= 0 && overall < current - 1) {
      const existing = global.state.log[existingIdx];
      const resolved = resolveRemotePick(pickData, global.PLAYERS, { unlistedFallback: true });
      const isSame =
        (resolved.playerId != null && existing.playerId === resolved.playerId) ||
        (resolved.playerId == null &&
          existing.playerId == null &&
          existing.customName === resolved.customName);
      if (!isSame) {
        console.warn(
          `[Sync Guard] Ignored stale pick event #${overall} for "${pickData.name}" as #${overall} is already filled.`,
        );
        return;
      }
    }

    const resolved = resolveRemotePick(pickData, global.PLAYERS, {
      unlistedFallback: global.state.settings.autoUnlistedSync !== false,
    });
    if (!resolved) return;

    const slotInfo = teamForOverall(
      overall,
      global.state.settings.teams,
      global.state.settings.mode,
      global.state.settings.teamNames,
      global.state.settings.slot,
      global.state.tradedPicks,
    );
    const isMine = slotInfo.isMe;

    const entry = {
      overall: overall,
      playerId: resolved.playerId,
      customName: resolved.customName || null,
      customPos: resolved.customPos || null,
      customTeam: resolved.customTeam || null,
      customBye: resolved.customBye || null,
      mine: isMine,
    };

    if (existingIdx >= 0) {
      global.state.log[existingIdx] = entry;
    } else {
      global.state.log.push(entry);
    }

    // Guarantee chronological ascending pick order
    global.state.log.sort((a, b) => a.overall - b.overall);

    if (resolved.playerId != null) {
      global.state.watchlist = cleanWatchlist(global.state.watchlist, [resolved.playerId]);
      if (typeof cleanQueue === 'function') {
        global.state.queue = cleanQueue(global.state.queue, [resolved.playerId]);
      }
    }

    global.save();
    if (typeof global.render === 'function') global.render();
  }

  function updateSyncBadge() {
    const badge = document.getElementById('syncbadge');
    if (!badge) return;

    if (syncState.type === 'sleeper' && syncState.sleeperTimer) {
      badge.className = 'sync-badge sleeper';
      badge.innerHTML = `<span class="dot-pulse"></span> Sleeper (#${global.state.log.length})`;
    } else if (syncState.type === 'espn' && syncState.espnConnected) {
      badge.className = 'sync-badge espn';
      badge.innerHTML = '<span class="dot-pulse"></span> ESPN Live';
    } else if (syncState.type === 'sleeper') {
      badge.className = 'sync-badge polling';
      badge.innerHTML = 'Sleeper (Paused)';
    } else {
      badge.className = 'sync-badge off';
      badge.innerHTML = 'OFF';
    }
  }

  function extractSleeperDraftId(input) {
    if (!input) return '';
    const str = String(input).trim();
    const urlMatch = str.match(/drafts?(?:\/nfl)?\/([a-zA-Z0-9_-]+)/i);
    if (urlMatch?.[1]) return urlMatch[1];
    return str;
  }

  async function importSleeperLeague() {
    const draftIdInput = document.getElementById('sync_sleeper_draft_id');
    const userInput = document.getElementById('sync_sleeper_username');
    const rawId = draftIdInput ? draftIdInput.value : global.state?.settings?.sleeperDraftId;
    const draftId = extractSleeperDraftId(rawId);
    const username = userInput
      ? userInput.value.trim()
      : global.state?.settings?.sleeperUsername || '';

    if (!draftId) {
      alert('Please enter a Sleeper Draft ID or League URL.');
      return;
    }

    if (!global.state) return;
    if (!global.state.settings) global.state.settings = {};

    global.state.settings.sleeperDraftId = draftId;
    global.state.settings.sleeperUsername = username;
    if (typeof global.save === 'function') global.save();

    invalidateSyncContext();
    const dispatchGeneration = syncGeneration;
    const activeLeagueId =
      typeof global.getActiveLeagueId === 'function' ? global.getActiveLeagueId() : null;

    const statusEl = document.getElementById('sleeper_import_msg');
    if (statusEl)
      statusEl.innerHTML =
        '<span style="color:var(--accent)">⏳ Fetching draft from Sleeper API...</span>';

    try {
      const draftRes = await fetch(
        `https://api.sleeper.app/v1/draft/${encodeURIComponent(draftId)}`,
      );
      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }
      if (!draftRes.ok) throw new Error(`Sleeper draft not found (Status ${draftRes.status})`);
      const draftData = await draftRes.json();
      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }

      let usersData = [];
      if (draftData.league_id) {
        try {
          const usersRes = await fetch(
            'https://api.sleeper.app/v1/league/' +
              encodeURIComponent(draftData.league_id) +
              '/users',
          );
          if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
            return;
          }
          if (usersRes.ok) {
            usersData = await usersRes.json();
            if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
              return;
            }
          }
        } catch (_uErr) {
          /* users fetch optional only for current import */
          if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
            return;
          }
        }
      }

      const parsed = parseSleeperDraft(draftData, usersData, username);
      if (!parsed) throw new Error('Could not parse Sleeper draft configuration');

      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }

      global.state.settings.leagueName = parsed.leagueName;
      global.state.settings.teams = parsed.teams;
      global.state.settings.rounds = parsed.rounds;
      global.state.settings.mode = parsed.mode;
      global.state.settings.teamNames = parsed.teamNames;
      global.state.settings.slot = parsed.slot;

      global.save();
      if (typeof global.bindHeaderControls === 'function') global.bindHeaderControls();
      if (typeof global.render === 'function') global.render();

      const currentStatusEl = document.getElementById('sleeper_import_msg');
      if (currentStatusEl) {
        currentStatusEl.innerHTML =
          '<span style="color:var(--good); font-weight:600">✅ Successfully imported ' +
          parsed.teams +
          '-team league: <b>' +
          parsed.leagueName +
          '</b> (' +
          parsed.mode.toUpperCase() +
          ') · Assigned Slot ' +
          parsed.slot +
          '!</span>';
      }
      reportServerEvent(
        '🏈 Sleeper Draft Connected: ' +
          parsed.leagueName +
          ' (' +
          parsed.teams +
          '-team ' +
          parsed.mode.toUpperCase() +
          ') · Assigned Slot ' +
          parsed.slot,
        'success',
      );
    } catch (err) {
      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }
      console.error('Sleeper import error:', err);
      const currentStatusEl = document.getElementById('sleeper_import_msg');
      if (currentStatusEl) {
        currentStatusEl.innerHTML =
          '<span style="color:var(--bad)">❌ Failed to import from Sleeper: ' +
          err.message +
          '</span>';
      }
    }
  }

  function saveSleeperSyncSettings(showFeedback = false) {
    const draftIdInput = document.getElementById('sync_sleeper_draft_id');
    const userInput = document.getElementById('sync_sleeper_username');
    if (!draftIdInput && !userInput) return;

    const rawId = draftIdInput ? draftIdInput.value : global.state?.settings?.sleeperDraftId || '';
    const draftId = extractSleeperDraftId(rawId);
    const username = userInput
      ? userInput.value.trim()
      : global.state?.settings?.sleeperUsername || '';

    if (!global.state) return;
    if (!global.state.settings) global.state.settings = {};

    const prevId = global.state.settings.sleeperDraftId || '';
    const prevUsername = global.state.settings.sleeperUsername || '';
    if (prevId !== draftId || prevUsername !== username) {
      invalidateSyncContext();
    }
    global.state.settings.sleeperDraftId = draftId;
    global.state.settings.sleeperUsername = username;

    if (!draftId) {
      invalidateSyncContext();
      if (syncState.sleeperTimer) {
        clearInterval(syncState.sleeperTimer);
        syncState.sleeperTimer = null;
      }
      syncState.type = 'off';
      syncState.sleeperStatus = 'Disconnected / Not Configured';
      syncState.sleeperPicksCount = 0;
      syncState.sleeperLastPoll = null;
      updateSyncBadge();
      updateSleeperStatusBox();
    } else if (prevId !== draftId && syncState.sleeperTimer) {
      invalidateSyncContext();
      clearInterval(syncState.sleeperTimer);
      pollSleeperPicks();
      syncState.sleeperTimer = setInterval(pollSleeperPicks, 2000);
      updateSyncBadge();
      updateSleeperStatusBox();
    }

    if (typeof global.save === 'function') global.save();

    const statusEl = document.getElementById('sleeper_import_msg');
    if (statusEl && showFeedback) {
      if (!draftId) {
        statusEl.innerHTML =
          '<span style="color:var(--good); font-weight:600">✅ Sleeper draft unlinked. Live sync disabled for this league.</span>';
      } else {
        statusEl.innerHTML =
          '<span style="color:var(--good); font-weight:600">✅ Sleeper settings saved!</span>';
      }
      setTimeout(() => {
        if (statusEl?.innerHTML.includes('saved')) statusEl.innerHTML = '';
      }, 3500);
    }
  }

  function disconnectSleeperDraft() {
    invalidateSyncContext();
    const draftIdInput = document.getElementById('sync_sleeper_draft_id');
    const userInput = document.getElementById('sync_sleeper_username');
    if (draftIdInput) draftIdInput.value = '';
    if (userInput) userInput.value = '';

    if (syncState.sleeperTimer) {
      clearInterval(syncState.sleeperTimer);
      syncState.sleeperTimer = null;
    }
    syncState.type = 'off';
    syncState.sleeperStatus = 'Disconnected / Paused';
    syncState.sleeperPicksCount = 0;
    syncState.sleeperLastPoll = null;

    if (global.state?.settings) {
      global.state.settings.sleeperDraftId = '';
      global.state.settings.sleeperUsername = '';
    }
    if (typeof global.save === 'function') global.save();

    updateSyncBadge();
    updateSleeperStatusBox();

    const statusEl = document.getElementById('sleeper_import_msg');
    if (statusEl) {
      statusEl.innerHTML =
        '<span style="color:var(--good); font-weight:600">✅ Sleeper draft unlinked & cleared. Live sync is disabled for this league.</span>';
    }
    reportServerEvent('🔌 Sleeper draft unlinked & live sync disabled', 'info');
  }

  async function pollSleeperPicks() {
    const activeLeagueId =
      typeof global.getActiveLeagueId === 'function' ? global.getActiveLeagueId() : null;
    const draftId = global.state?.settings?.sleeperDraftId;
    const dispatchGeneration = syncGeneration;

    if (!draftId) {
      invalidateSyncContext();
      if (syncState.sleeperTimer) {
        clearInterval(syncState.sleeperTimer);
        syncState.sleeperTimer = null;
        syncState.type = 'off';
        syncState.sleeperStatus = 'Disconnected / Paused';
        updateSyncBadge();
        updateSleeperStatusBox();
      }
      return;
    }

    try {
      const res = await fetch(
        `https://api.sleeper.app/v1/draft/${encodeURIComponent(draftId)}/picks`,
      );
      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const picks = await res.json();

      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }
      if (Array.isArray(picks)) {
        syncState.sleeperPicksCount = picks.length;
        syncState.sleeperLastPoll = new Date().toLocaleTimeString();
        syncState.sleeperStatus = `Active (${picks.length} picks)`;

        const _prevLen = global.state.log.length;
        const rec = reconcileDraftLog(
          global.state.log,
          picks,
          global.PLAYERS,
          global.state.settings,
        );
        if (rec.changed) {
          global.state.log = rec.log;
          const taken = global.takenMap();
          global.state.watchlist = cleanWatchlist(global.state.watchlist, taken);
          if (typeof cleanQueue === 'function') {
            global.state.queue = cleanQueue(global.state.queue, taken);
          }
          global.save();
          if (typeof global.render === 'function') global.render();

          if (rec.added > 0) {
            reportServerEvent(
              '⚡ Live Synced ' +
                rec.added +
                ' pick(s) from Sleeper draft (Total: #' +
                global.state.log.length +
                ')',
              'info',
            );
          }
          if (rec.rolledBack > 0) {
            reportServerEvent(
              '↩️ Rolled back ' +
                rec.rolledBack +
                ' pick(s) to match Sleeper history (Now at #' +
                global.state.log.length +
                ')',
              'warn',
            );
          }
        }
      }
      updateSyncBadge();
      updateSleeperStatusBox();
    } catch (err) {
      if (!isSyncContextValid(dispatchGeneration, activeLeagueId, draftId)) {
        return;
      }
      syncState.sleeperStatus = `Polling error: ${err.message}`;
      updateSleeperStatusBox();
    }
  }

  function toggleSleeperSync() {
    invalidateSyncContext();
    const draftIdInput = document.getElementById('sync_sleeper_draft_id');
    const userInput = document.getElementById('sync_sleeper_username');
    const rawId = draftIdInput ? draftIdInput.value : global.state?.settings?.sleeperDraftId;
    const draftId = extractSleeperDraftId(rawId);
    const username = userInput ? userInput.value.trim() : global.state?.settings?.sleeperUsername;

    if (!draftId) {
      disconnectSleeperDraft();
      alert('Sleeper Draft ID is empty. Live sync has been stopped and unlinked for this league.');
      return;
    }

    global.state.settings.sleeperDraftId = draftId;
    global.state.settings.sleeperUsername = username;
    global.save();

    if (syncState.sleeperTimer) {
      clearInterval(syncState.sleeperTimer);
      syncState.sleeperTimer = null;
      syncState.type = 'off';
      syncState.sleeperStatus = 'Paused';
      updateSyncBadge();
      updateSleeperStatusBox();
    } else {
      syncState.type = 'sleeper';
      syncState.sleeperStatus = 'Connecting...';
      updateSyncBadge();
      pollSleeperPicks();
      syncState.sleeperTimer = setInterval(pollSleeperPicks, 2000);
      updateSleeperStatusBox();
    }
  }

  function switchSyncContext() {
    invalidateSyncContext();
    if (syncState.sleeperTimer) {
      clearInterval(syncState.sleeperTimer);
      syncState.sleeperTimer = null;
      syncState.type = 'off';
      syncState.sleeperStatus = 'Paused';
    }
    syncState.sleeperPicksCount = 0;
    syncState.sleeperLastPoll = null;

    const sleeperDraftId = global.state?.settings?.sleeperDraftId;
    if (sleeperDraftId) {
      syncState.type = 'sleeper';
      syncState.sleeperStatus = 'Connecting...';
      pollSleeperPicks();
      syncState.sleeperTimer = setInterval(pollSleeperPicks, 2000);
    }

    updateSyncBadge();
    updateSleeperStatusBox();
  }

  function updateSleeperStatusBox() {
    const box = document.getElementById('sleeper_status_box');
    const toggleBtn = document.getElementById('sleeper_toggle_btn');
    if (toggleBtn) {
      if (syncState.sleeperTimer) {
        toggleBtn.textContent = '⏸ Pause Live Polling';
        toggleBtn.className = 'act mine';
      } else {
        toggleBtn.textContent = '▶ Start Live Sync (2s Polling)';
        toggleBtn.className = 'act primary';
      }
    }
    if (box) {
      box.innerHTML =
        '<div><b>Status:</b> ' +
        (syncState.sleeperTimer
          ? '<span style="color:var(--good); font-weight:700">🟢 Active (2s Polling)</span>'
          : '<span style="color:var(--dim)">⚪ Disconnected / Paused</span>') +
        '</div>' +
        '<div><b>Picks on Sleeper:</b> ' +
        syncState.sleeperPicksCount +
        ' (Local: ' +
        global.state.log.length +
        ')</div>' +
        '<div><b>Last Polled:</b> ' +
        (syncState.sleeperLastPoll || '—') +
        '</div>';
    }
  }

  function updateEspnStatusBox() {
    const box = document.getElementById('espn_status_box');
    if (box) {
      const isConn = syncState.espnConnected && Date.now() - (syncState.espnLastSeen || 0) < 30000;
      let leagueInfoHtml = '';
      if (syncState.espnLeagueInfo?.teams) {
        const info = syncState.espnLeagueInfo;
        const mySlotTxt = info.mySlot ? ` · Your Slot: <b>#${info.mySlot}</b>` : '';
        leagueInfoHtml =
          '<div style="margin-top:8px; padding:8px 10px; background:var(--bg); border:1px solid var(--border); border-radius:6px; font-size:12px">' +
          '<div>📋 <b>Detected ESPN League:</b> <span style="color:var(--accent); font-weight:700">' +
          info.teams +
          ' Teams</span>' +
          mySlotTxt +
          '</div>' +
          '<div style="margin-top:6px; display:flex; gap:8px">' +
          '<button type="button" class="act primary" onclick="applyEspnLeagueSetup()" style="font-size:12px; padding:4px 10px">📥 Apply ESPN League Setup (' +
          info.teams +
          ' Teams' +
          (info.mySlot ? ` & Slot #${info.mySlot}` : '') +
          ')</button>' +
          '</div>' +
          '</div>';
      }

      box.innerHTML =
        '<div><b>Extension Status:</b> ' +
        (isConn
          ? '<span style="color:var(--good); font-weight:700">🟢 Connected to ESPN Draft Room</span>'
          : '<span style="color:var(--warn)">⚪ Waiting for ESPN Draft Room tab (Auto-connects when tab is open)</span>') +
        '</div>' +
        '<div><b>Last Message:</b> ' +
        (syncState.espnLastSeen ? new Date(syncState.espnLastSeen).toLocaleTimeString() : 'None') +
        '</div>' +
        leagueInfoHtml +
        '<div style="font-size:11px; margin-top:4px; color:var(--dim)">Relay endpoint: <code style="color:var(--accent)">http://127.0.0.1:8517/api/sync/</code></div>';
    }
  }

  function applyEspnLeagueSetup(silent = false) {
    const info = syncState.espnLeagueInfo;
    if (!info?.teams) {
      if (!silent)
        alert('No ESPN league info received yet. Open or re-sync your ESPN draft room tab first.');
      return;
    }
    const tCount = Math.max(8, Math.min(16, parseInt(info.teams, 10) || 12));
    global.state.settings.teams = tCount;
    if (Array.isArray(info.teamNames) && info.teamNames.length > 0) {
      global.state.settings.teamNames = info.teamNames.slice(0, tCount);
    }
    if (info.mySlot) {
      global.state.settings.slot = Math.max(
        1,
        Math.min(tCount, parseInt(info.mySlot, 10) || global.state.settings.slot),
      );
    }
    global.save();
    if (typeof global.render === 'function') global.render();
    updateEspnStatusBox();
    const teamName = global.getTeamName(global.state.settings.slot);
    if (!silent) {
      alert(
        `✅ Successfully imported ${global.state.settings.teams} teams and Slot #${global.state.settings.slot} (${teamName}) from ESPN!`,
      );
    }
  }

  function switchSyncTab(tabName) {
    syncState.activeTab = tabName;
    for (const t of ['sleeper', 'espn', 'settings']) {
      const btn = document.getElementById(`sync_tab_${t}`);
      const sec = document.getElementById(`sync_sec_${t}`);
      if (btn) btn.className = `tab${t === tabName ? ' on' : ''}`;
      if (sec) sec.style.display = t === tabName ? 'block' : 'none';
    }
  }

  function copyExtensionPath() {
    const path = 'd:\\Programming\\FantasyDrafter\\extensions\\espn-sync';
    const btn = document.getElementById('copy_ext_btn');
    if (navigator.clipboard) {
      navigator.clipboard
        .writeText(path)
        .then(() => {
          if (btn) {
            const orig = btn.innerHTML;
            btn.innerHTML = '✅ Copied!';
            btn.style.color = 'var(--good)';
            setTimeout(() => {
              btn.innerHTML = orig;
              btn.style.color = '';
            }, 2000);
          }
        })
        .catch(() => {
          prompt('Extension folder path:', path);
        });
    } else {
      prompt('Extension folder path:', path);
    }
  }

  async function sendEspnPing() {
    const host = getServerHost();
    try {
      await fetch(`${host}/api/sync/ping`, { method: 'POST', mode: 'cors' });
    } catch (_e) {}
    if (syncState.channel) {
      try {
        syncState.channel.postMessage({ type: 'PING', source: 'drafter' });
      } catch (_e) {}
    }
    setTimeout(pollServerSync, 200);
  }

  function openSyncModal() {
    const s = global.state.settings;
    const sleeperIdVal = s.sleeperDraftId || '';
    const sleeperUserVal = s.sleeperUsername || '';

    document.getElementById('modalbox').innerHTML =
      '<h3>⚡ Live Draft Synchronization' +
      '<button class="close" onclick="closeModal()">×</button></h3>' +
      '<div style="font-size:12.5px; color:var(--dim); margin:6px 0 14px">Sync your live draft board with an ongoing online draft on Sleeper or ESPN.</div>' +
      '<div class="tabs" style="gap:6px; margin-bottom:14px">' +
      '<button type="button" class="tab' +
      (syncState.activeTab === 'sleeper' ? ' on' : '') +
      '" id="sync_tab_sleeper" onclick="switchSyncTab(\'sleeper\')">🏈 Sleeper API</button>' +
      '<button type="button" class="tab' +
      (syncState.activeTab === 'espn' ? ' on' : '') +
      '" id="sync_tab_espn" onclick="switchSyncTab(\'espn\')">📺 ESPN Extension Sync</button>' +
      '<button type="button" class="tab' +
      (syncState.activeTab === 'settings' ? ' on' : '') +
      '" id="sync_tab_settings" onclick="switchSyncTab(\'settings\')">⚙️ Cues & Options</button>' +
      '</div>' +
      '<div id="sync_sec_sleeper" style="display:' +
      (syncState.activeTab === 'sleeper' ? 'block' : 'none') +
      '">' +
      '<div class="setup-grid" style="grid-template-columns: 1fr 1fr; gap:10px">' +
      '<div class="setup-field" style="grid-column: 1 / -1;"><label>Sleeper Draft ID or League URL</label><input type="text" id="sync_sleeper_draft_id" placeholder="e.g. 10492850284 or https://sleeper.com/draft/nfl/1049..." value="' +
      sleeperIdVal.replace(/"/g, '&quot;') +
      '" oninput="saveSleeperSyncSettings(false)" onchange="saveSleeperSyncSettings(false)"></div>' +
      '<div class="setup-field" style="grid-column: 1 / -1;"><label>Your Sleeper Username (Optional for Auto-Slot Matching)</label><input type="text" id="sync_sleeper_username" placeholder="e.g. You" value="' +
      sleeperUserVal.replace(/"/g, '&quot;') +
      '" oninput="saveSleeperSyncSettings(false)" onchange="saveSleeperSyncSettings(false)"></div>' +
      '</div>' +
      '<div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; align-items:center">' +
      '<button type="button" class="act" onclick="importSleeperLeague()">📥 Import League & Order</button>' +
      '<button type="button" class="act primary" id="sleeper_toggle_btn" onclick="toggleSleeperSync()">' +
      (syncState.sleeperTimer ? '⏸ Pause Live Polling' : '▶ Start Live Sync (2s Polling)') +
      '</button>' +
      '<button type="button" class="act" id="sleeper_save_btn" onclick="saveSleeperSyncSettings(true)" title="Save changes to draft ID and username">💾 Save</button>' +
      '<button type="button" class="act" id="sleeper_disconnect_btn" onclick="disconnectSleeperDraft()" style="color:var(--bad); border-color:rgba(255,100,112,0.35); margin-left:auto" title="Clear Sleeper draft link and disable syncing for this league">🔌 Unlink Draft / Stop Sync</button>' +
      '</div>' +
      '<div id="sleeper_import_msg" style="margin-top:10px; font-size:12.5px"></div>' +
      '<div class="sync-status-box" id="sleeper_status_box"></div>' +
      '</div>' +
      // --- ESPN Tab ---
      '<div id="sync_sec_espn" style="display:' +
      (syncState.activeTab === 'espn' ? 'block' : 'none') +
      '">' +
      '<div style="background:var(--panel2); border:1px solid var(--border); border-radius:8px; padding:14px; margin-bottom:12px">' +
      '<div style="font-size:13.5px; font-weight:700; color:var(--text); margin-bottom:6px">🔌 ESPN Live Sync Extension Setup</div>' +
      '<div style="font-size:12px; color:var(--dim); line-height:1.6">' +
      'Streams live picks from ESPN automatically with 0 clicks during the draft:' +
      '<ol style="margin:8px 0 10px 18px; padding:0">' +
      '<li>Open <code style="color:var(--accent); background:var(--bg); padding:1px 5px; border-radius:3px">chrome://extensions</code> or <code style="color:var(--accent); background:var(--bg); padding:1px 5px; border-radius:3px">edge://extensions</code> in your browser.</li>' +
      '<li>Toggle on <b>Developer mode</b> in the top-right corner.</li>' +
      '<li>Click <b>Load unpacked</b> and select the extension folder:</li>' +
      '</ol>' +
      '</div>' +
      '<div style="display:flex; align-items:center; gap:8px; background:var(--bg); border:1px solid var(--border); border-radius:6px; padding:8px 12px">' +
      '<code id="ext_path_text" style="color:var(--good); font-size:12px; user-select:all; flex:1; overflow:hidden; text-overflow:ellipsis">d:\\Programming\\FantasyDrafter\\extensions\\espn-sync</code>' +
      '<button type="button" class="act" id="copy_ext_btn" onclick="copyExtensionPath()" style="padding:4px 10px; font-size:12px">📋 Copy Path</button>' +
      '</div>' +
      '</div>' +
      '<div class="sync-status-box" id="espn_status_box"></div>' +
      '<div style="margin-top:10px; display:flex; justify-content:space-between; align-items:center">' +
      '<span style="font-size:11.5px; color:var(--dim)">Auto-connects when ESPN draft room is open</span>' +
      '<button type="button" class="act" onclick="sendEspnPing()">🔄 Ping ESPN Tab</button>' +
      '</div>' +
      '</div>' +
      // --- Settings Tab ---
      '<div id="sync_sec_settings" style="display:' +
      (syncState.activeTab === 'settings' ? 'block' : 'none') +
      '">' +
      '<div style="display:flex; flex-direction:column; gap:10px; margin-top:8px">' +
      '<label style="display:flex; align-items:center; gap:8px; font-size:13px; cursor:pointer"><input type="checkbox" id="sync_opt_chime"' +
      (s.audioChime ? ' checked' : '') +
      '> 🔔 Play auditory chime when our team is on the clock</label>' +
      '<label style="display:flex; align-items:center; gap:8px; font-size:13px; cursor:pointer"><input type="checkbox" id="sync_opt_pulse"' +
      (s.visualPulse ? ' checked' : '') +
      '> ✨ Pulsing green visual glow on header clock during our turn</label>' +
      '<label style="display:flex; align-items:center; gap:8px; font-size:13px; cursor:pointer"><input type="checkbox" id="sync_opt_unlisted"' +
      (s.autoUnlistedSync ? ' checked' : '') +
      '> 📝 Auto-draft unlisted players if not found in consensus rankings</label>' +
      '<label style="display:flex; align-items:center; gap:8px; font-size:13px; cursor:pointer"><input type="checkbox" id="sync_opt_rollback"' +
      (s.syncRollback ? ' checked' : '') +
      '> ↩ Auto-reconcile picks if commissioner rolls back a pick</label>' +
      '</div>' +
      '<div style="margin-top:14px; display:flex; gap:8px">' +
      '<button type="button" class="act" onclick="playPickChime(true)">🔔 Test Audio Chime</button>' +
      '<button type="button" class="act primary" onclick="saveSyncSettings()">Save Options</button>' +
      '</div>' +
      '</div>' +
      '<div class="modal-actions" style="margin-top:18px">' +
      '<button type="button" class="act" onclick="closeModal()">Close</button>' +
      '</div>';

    document.getElementById('overlay').classList.add('show');
    updateSleeperStatusBox();
    updateEspnStatusBox();
    sendEspnPing();
  }

  function saveSyncSettings() {
    global.state.settings.audioChime = document.getElementById('sync_opt_chime')
      ? document.getElementById('sync_opt_chime').checked
      : true;
    global.state.settings.visualPulse = document.getElementById('sync_opt_pulse')
      ? document.getElementById('sync_opt_pulse').checked
      : true;
    global.state.settings.autoUnlistedSync = document.getElementById('sync_opt_unlisted')
      ? document.getElementById('sync_opt_unlisted').checked
      : true;
    global.state.settings.syncRollback = document.getElementById('sync_opt_rollback')
      ? document.getElementById('sync_opt_rollback').checked
      : true;
    global.save();
    if (typeof global.closeModal === 'function') global.closeModal();
    if (typeof global.render === 'function') global.render();
  }

  // Export to global scope
  global.syncState = syncState;
  global.reportServerPick = reportServerPick;
  global.reportServerEvent = reportServerEvent;
  global.reportServerReset = reportServerReset;
  global.initBroadcastSync = initBroadcastSync;
  global.initServerSyncRelay = initServerSyncRelay;
  global.startFallbackPolling = startFallbackPolling;
  global.stopFallbackPolling = stopFallbackPolling;
  global.pollServerSync = pollServerSync;
  global.handleIncomingSyncEvent = handleIncomingSyncEvent;
  global.handleRemotePickEvent = handleRemotePickEvent;
  global.updateSyncBadge = updateSyncBadge;
  global.extractSleeperDraftId = extractSleeperDraftId;
  global.importSleeperLeague = importSleeperLeague;
  global.pollSleeperPicks = pollSleeperPicks;
  global.toggleSleeperSync = toggleSleeperSync;
  global.updateSleeperStatusBox = updateSleeperStatusBox;
  global.updateEspnStatusBox = updateEspnStatusBox;
  global.switchSyncTab = switchSyncTab;
  global.copyExtensionPath = copyExtensionPath;
  global.sendEspnPing = sendEspnPing;
  global.openSyncModal = openSyncModal;
  global.saveSyncSettings = saveSyncSettings;
  global.saveSleeperSyncSettings = saveSleeperSyncSettings;
  global.disconnectSleeperDraft = disconnectSleeperDraft;
  global.applyEspnLeagueSetup = applyEspnLeagueSetup;
  global.switchSyncContext = switchSyncContext;
})(typeof window !== 'undefined' ? window : globalThis);
