// 🎨 In-Season Roster Management UI Component & View Renderers
if (typeof window !== 'undefined' && !window.global) {
  window.global = window;
}
((global) => {
  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escJs(str) {
    if (str == null) return '';
    return String(str)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function isSafeUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim().toLowerCase();
    return trimmed.startsWith('http://') || trimmed.startsWith('https://');
  }

  function formatRefreshAge(timestamp) {
    if (!timestamp) return 'Never refreshed';
    try {
      const diffSec = Math.floor((Date.now() - new Date(timestamp).getTime()) / 1000);
      if (diffSec < 60) return 'Just now';
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return `${diffMin}m ago`;
      const diffHours = Math.floor(diffMin / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      return new Date(timestamp).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return 'Unknown';
    }
  }

  function getInjuryBadge(injury) {
    if (!injury) return '';
    const normFn =
      global.normalizeInjuryStatus ||
      (typeof normalizeInjuryStatus === 'function' ? normalizeInjuryStatus : null);
    const st = normFn ? normFn(injury) : null;
    if (!st) return '';

    let cls = 'injury-badge-q';
    if (st === 'OUT' || st === 'IR' || st === 'PUP' || st === 'SUSPENDED') {
      cls = 'injury-badge-out';
    } else if (st === 'DOUBTFUL') {
      cls = 'injury-badge-d';
    }

    let tooltip = st;
    if (typeof injury === 'object') {
      const parts = [];
      const typeStr = typeof injury.type === 'string' ? injury.type.trim() : '';
      const detailStr = typeof injury.detail === 'string' ? injury.detail.trim() : '';
      if (typeStr && detailStr) {
        if (typeStr.toLowerCase() === detailStr.toLowerCase()) {
          parts.push(typeStr);
        } else {
          parts.push(`${typeStr} (${detailStr})`);
        }
      } else if (typeStr) {
        parts.push(typeStr);
      } else if (detailStr) {
        parts.push(detailStr);
      }

      const retDate =
        typeof injury.returnDate === 'string'
          ? injury.returnDate.trim()
          : typeof injury.return_date === 'string'
            ? injury.return_date.trim()
            : '';
      if (retDate) {
        parts.push(`Est. Return: ${retDate}`);
      }

      if (parts.length > 0) {
        tooltip = parts.join(' - ');
      }
    }

    return `<span class="injury-badge ${cls}" title="${esc(tooltip)}">${esc(st)}</span>`;
  }

  function renderSubHeader() {
    const s = global.inSeasonState;
    const leagues = s.leagues || [];
    const activeId = s.activeLeagueId;

    const dynastyLeagues = leagues.filter((l) => l.is_dynasty);
    const redraftLeagues = leagues.filter((l) => !l.is_dynasty);

    let optionsHtml = '';
    if (dynastyLeagues.length > 0) {
      optionsHtml += '<optgroup label="👑 Dynasty Leagues">';
      for (const l of dynastyLeagues) {
        const isSel = l.id === activeId;
        const platBadge = l.platform ? `[${l.platform.toUpperCase()}] ` : '';
        optionsHtml += `<option value="${esc(l.id)}"${isSel ? ' selected' : ''}>${esc(platBadge + l.name)}</option>`;
      }
      optionsHtml += '</optgroup>';
    }
    if (redraftLeagues.length > 0) {
      optionsHtml += '<optgroup label="🔄 Redraft Leagues">';
      for (const l of redraftLeagues) {
        const isSel = l.id === activeId;
        const platBadge = l.platform ? `[${l.platform.toUpperCase()}] ` : '';
        optionsHtml += `<option value="${esc(l.id)}"${isSel ? ' selected' : ''}>${esc(platBadge + l.name)}</option>`;
      }
      optionsHtml += '</optgroup>';
    }
    if (leagues.length === 0) {
      optionsHtml = '<option value="">(No Leagues Synced)</option>';
    }
    if (s.currentView === 'news') {
      const meta = s.newsMeta || {};
      const totalTracked = meta.unique_players ?? 0;
      const includedLeagues = meta.included_leagues || [];
      const includedCount = includedLeagues.length > 0 ? includedLeagues.length : leagues.length;
      return `
        <div class="manager-sub-header news-sub-header">
          <div class="sub-header-left">
            <span style="font-weight:700; color:var(--text)">🌐 All Synced Leagues:</span>
            <span class="meta" style="font-size:12.5px; color:var(--text)">Aggregated feed tracking ${includedCount} verified ${includedCount === 1 ? 'league' : 'leagues'} (${totalTracked} portfolio players)</span>
          </div>
          <div class="sub-header-right">
            <button type="button" class="act" onclick="global.inSeasonManager.seedDemoData()" title="Generate realistic sample leagues with authentic rosters and news">🌱 Seed Demo Leagues</button>
            <button type="button" class="act primary news-sync-all-btn" onclick="global.refreshActiveManagerView()" title="${s.serverIncompatible ? 'Server predates news sync. Restart D.R.A.G.O., then reload this page.' : s.isNewsSyncing ? 'Portfolio synchronization is in progress...' : 'Sync all monitored league rosters and fetch latest news updates'}" ${s.isNewsSyncing || s.serverIncompatible ? 'disabled' : ''}>${s.isNewsSyncing ? (s.newsSyncPendingScope === 'feeds' ? '🔄 Refreshing Feeds...' : '🔄 Syncing All Rosters & News...') : '🔄 Sync All Rosters & News'}</button>
          </div>
        </div>
      `;
    }

    const curLeague = leagues.find((l) => l.id === activeId);
    const platName = curLeague?.platform ? curLeague.platform.toUpperCase() : 'FANTASY';
    const typeBadge = curLeague?.is_dynasty ? 'DYNASTY' : 'REDRAFT';

    return `
      <div class="manager-sub-header">
        <div class="sub-header-left">
          <label class="set">
            <span style="font-weight:700; color:var(--text)">🏆 Active League:</span>
            <select id="mgr_league_select" class="league-select" onchange="global.inSeasonManager.selectLeague(this.value)">
              ${optionsHtml}
            </select>
          </label>
          <span class="platform-badge ${esc(platName.toLowerCase())}">${esc(platName)}</span>
          <span class="platform-badge ${esc(typeBadge.toLowerCase())}">${typeBadge}</span>
          <button type="button" class="act small league-setup-subhdr-btn" onclick="global.openLeagueSetupForManager(global.inSeasonState.activeLeagueId)" title="Open League Setup & Draft Rules for Active League">⚙️ League Setup</button>
          ${
            curLeague?.last_refreshed
              ? `<span class="meta" style="font-size:12px; color:var(--dim)">Updated ${esc(
                  new Date(curLeague.last_refreshed).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                )}</span>`
              : ''
          }
        </div>
        <div class="sub-header-right">
          <button type="button" class="act" onclick="global.inSeasonManager.seedDemoData()" title="Generate realistic sample leagues with authentic rosters and news">🌱 Seed Demo Leagues</button>
          <button type="button" class="act primary" onclick="global.refreshActiveManagerView()" title="Sync and refresh active view">🔄 Sync Now</button>
        </div>
      </div>
    `;
  }

  function renderTeamView() {
    const s = global.inSeasonState;
    const data = s.rosterData;
    if (!data || (data.league_id && s.activeLeagueId && data.league_id !== s.activeLeagueId)) {
      return `
        ${renderSubHeader()}
        <div class="empty-state-panel">
          <h3>No Roster Data Available</h3>
          <p>Connect a Sleeper or ESPN league, or click <b>Seed Demo Leagues</b> to populate realistic teams.</p>
          <button type="button" class="act primary" onclick="global.inSeasonManager.seedDemoData()">🌱 Seed Demo Leagues</button>
        </div>
      `;
    }

    // Start/Sit Alerts & Weekly Projection Context
    const recCtx = data.recommendation_context || {};
    const isOnline = s.isServerOnline !== false;
    let adviceHtml = '';

    if (!isOnline) {
      adviceHtml = `
        <div class="advice-section-container">
          <div class="advice-card-group">
            <div class="advice-card alert-tip">
              <span class="advice-icon">⚠️</span>
              <div class="advice-content">
                <b>Offline Mode:</b> Live weekly start/sit recommendations unavailable (showing offline cached roster).
              </div>
            </div>
          </div>
        </div>
      `;
    } else {
      const recWeek = recCtx.week != null ? `Week ${recCtx.week}` : '';
      const recSource = recCtx.source || 'Sleeper';
      const recTime = recCtx.fetched_at
        ? new Date(recCtx.fetched_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';
      const recMetaStr = [recWeek, `Projections via ${recSource}`, recTime]
        .filter(Boolean)
        .join(' · ');

      let cardsHtml = '';
      if (Array.isArray(data.start_sit_advice) && data.start_sit_advice.length > 0) {
        for (const adv of data.start_sit_advice) {
          const isHigh = adv.severity === 'high';
          const typeLabel =
            adv.type === 'INJURY_SUB'
              ? 'Injury Replacement'
              : adv.type === 'BYE_SUB'
                ? 'Bye Week Replacement'
                : adv.type === 'LINEUP_HAZARD'
                  ? 'Lineup Hazard'
                  : 'Start/Sit Upgrade';

          let detailsHtml = '';
          if (adv.bench_player && adv.starter_player) {
            const starterPts = adv.starter_points
              ? adv.starter_points.lower === adv.starter_points.upper
                ? `${adv.starter_points.lower} pts`
                : `${adv.starter_points.lower}–${adv.starter_points.upper} pts`
              : null;
            const benchPts = adv.bench_points
              ? adv.bench_points.lower === adv.bench_points.upper
                ? `${adv.bench_points.lower} pts`
                : `${adv.bench_points.lower}–${adv.bench_points.upper} pts`
              : null;
            const gainText =
              adv.guaranteed_gain != null ? `+${adv.guaranteed_gain} pt safe gain` : null;

            detailsHtml = `
              <div class="advice-details">
                <span class="advice-swap">
                  <span class="swap-bench">Bench: <b>${esc(adv.bench_player)}</b>${benchPts ? ` <small class="pts-pill">(${esc(benchPts)})</small>` : ''}</span>
                  <span class="swap-arrow">➔</span>
                  <span class="swap-starter">Starter: <b>${esc(adv.starter_player)}</b> <small>(${esc(adv.starter_slot)})</small>${starterPts ? ` <small class="pts-pill">(${esc(starterPts)})</small>` : ''}</span>
                </span>
                ${gainText ? `<span class="advice-gain-badge">${esc(gainText)}</span>` : ''}
              </div>
            `;
          } else if (adv.starter_player) {
            detailsHtml = `
              <div class="advice-details">
                <span class="swap-starter">Starter: <b>${esc(adv.starter_player)}</b> <small>(${esc(adv.starter_slot)})</small></span>
              </div>
            `;
          }

          cardsHtml += `
            <div class="advice-card ${isHigh ? 'alert-high' : 'alert-tip'}">
              <span class="advice-icon">${isHigh ? '🚨' : '💡'}</span>
              <div class="advice-content">
                <div class="advice-header-line">
                  <span class="advice-type-badge">${esc(typeLabel)}</span>
                  ${adv.reason ? `<span class="advice-reason-badge">${esc(adv.reason)}</span>` : ''}
                </div>
                ${detailsHtml}
                <div class="advice-message">${esc(adv.message)}</div>
              </div>
            </div>
          `;
        }
      } else {
        let noticeText = `Starting Lineup Optimal: All active starters project higher than your bench for ${recWeek || 'this week'}.`;
        let noticeIcon = '✅';
        let cardClass = 'alert-good';
        let headerLabel = 'Starting Lineup Optimal';

        if (recCtx.status === 'unavailable') {
          noticeIcon = 'ℹ️';
          cardClass = 'alert-neutral';
          headerLabel = 'Weekly Projections Unavailable';
          if (recCtx.reason === 'UNSUPPORTED_SCORING') {
            noticeText =
              'Weekly recommendations unavailable: League uses custom scoring rules or unprojected bonuses that cannot be safely evaluated against weekly projections.';
          } else if (recCtx.reason === 'SEASON_MISMATCH') {
            noticeText =
              'Weekly projections unavailable: Connected league season does not match current NFL regular season.';
          } else {
            noticeText =
              'Weekly projections unavailable: Live NFL projection feed is currently offline or unreachable.';
          }
        } else if (recCtx.status === 'partial') {
          noticeIcon = 'ℹ️';
          cardClass = 'alert-neutral';
          headerLabel = 'Lineup Status';
          noticeText = 'No verified weekly swaps. Some player projections were unavailable.';
        }

        cardsHtml = `
          <div class="advice-card ${cardClass}">
            <span class="advice-icon">${noticeIcon}</span>
            <div class="advice-content">
              <b>${esc(headerLabel)}:</b> ${esc(noticeText)}
            </div>
          </div>
        `;
      }

      const defenseIssues = Array.isArray(recCtx.defense_projection_issues)
        ? recCtx.defense_projection_issues
        : [];
      for (const issue of defenseIssues) {
        const player = String(issue.player || '').trim() || 'Defense / Special Teams';
        const reason = issue.reason || 'UNSUPPORTED_RULE';
        const ruleStr = issue.rule != null ? String(issue.rule) : null;
        const statStr = issue.stat != null ? String(issue.stat) : null;

        let reasonDesc = 'Custom scoring rule is unsupported for weekly projection evaluation.';
        if (reason === 'MISSING_STAT') {
          reasonDesc =
            statStr === 'projection'
              ? 'Player projection data is missing from weekly projection feed.'
              : `Required projected statistic (${statStr || 'unspecified'}) is missing from weekly projection feed.`;
        } else if (reason === 'INVALID_VALUE') {
          reasonDesc = statStr
            ? `Projected statistic (${statStr}) has an invalid or out-of-range value.`
            : ruleStr
              ? `Scoring rule (${ruleStr}) weight is invalid or malformed.`
              : 'Scoring rule weight or projected statistic has an invalid or malformed value.';
        } else if (reason === 'MISSING_TOTAL') {
          reasonDesc = 'Standard scoring total projection is missing for this defense.';
        } else if (reason === 'UNSUPPORTED_RULE') {
          reasonDesc = ruleStr
            ? `Scoring rule (${ruleStr}) is unsupported for weekly projection evaluation.`
            : 'Custom scoring rule is unsupported for weekly projection evaluation.';
        }

        const detailsParts = [];
        if (ruleStr) detailsParts.push(`Rule: <code>${esc(ruleStr)}</code>`);
        if (statStr) detailsParts.push(`Stat: <code>${esc(statStr)}</code>`);
        const detailsLine =
          detailsParts.length > 0
            ? `<div class="meta" style="font-size:11.5px; margin-top:2px">${detailsParts.join(' · ')}</div>`
            : '';

        cardsHtml += `
          <div class="advice-card alert-tip">
            <span class="advice-icon">🛡️</span>
            <div class="advice-content">
              <div class="advice-header-line">
                <span class="advice-type-badge">Defense Projection Diagnostic</span>
                <span class="advice-reason-badge">${esc(reason)}</span>
              </div>
              <div class="advice-details">
                <b>${esc(player)}</b>: ${esc(reasonDesc)}
              </div>
              ${detailsLine}
            </div>
          </div>
        `;
      }

      adviceHtml = `
        <div class="advice-section-container">
          <div class="advice-section-header">
            <h3 class="advice-section-title">📊 Weekly Start/Sit Intelligence</h3>
            ${recMetaStr ? `<span class="advice-meta meta">${esc(recMetaStr)}</span>` : ''}
          </div>
          <div class="advice-card-group">
            ${cardsHtml}
          </div>
        </div>
      `;
    }

    // Drop candidates
    let dropHtml = '';
    if (Array.isArray(data.drop_candidates) && data.drop_candidates.length > 0) {
      dropHtml = '<div class="drop-candidates-bar"><span>✂️ <b>Waiver Drop Candidates:</b></span>';
      for (const cand of data.drop_candidates) {
        dropHtml += `<span class="drop-chip" title="${esc(cand.reason)}">${esc(cand.pos)} ${esc(cand.name)} <small>(${esc(cand.team || 'FA')})</small></span>`;
      }
      dropHtml += '</div>';
    }

    function renderPlayerRow(p, slotName = '') {
      if (!p) return '';
      const name = p.name || 'Empty';
      const pos = p.pos || '';
      const team = p.team || '';
      const bye = p.bye != null ? `Bye ${p.bye}` : '';
      const injuryHtml = getInjuryBadge(p.injury);
      const score = p.score != null ? Math.round(p.score) : '—';
      const rank = p.rank != null ? `#${p.rank}` : '';
      const adj = p.injury_adjustment;
      let scoreTitleAttr = '';
      if (adj && (adj.redraftPenalty > 0 || adj.dynastyPenalty > 0)) {
        const league = (global.inSeasonState?.leagues || []).find(
          (l) => l.id === global.inSeasonState?.activeLeagueId,
        );
        const isDyn = Boolean(league?.is_dynasty);
        const penaltyPct = Math.round((isDyn ? adj.dynastyPenalty : adj.redraftPenalty) * 100);
        const attenuation = isDyn ? ' (dynasty attenuated)' : '';
        const durationText = adj.outForSeason ? 'Out for season' : `~${adj.estimatedWeeks}wks`;
        scoreTitleAttr = ` title="Rating discount: ${esc(adj.status)} (${durationText}, -${penaltyPct}%${attenuation})"`;
      }

      const finalSlot = slotName || p.slot || p.lineupSlot || pos || 'FLEX';
      const slotClass = String(finalSlot)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '_');

      return `
        <tr class="roster-player-row player-row-${esc(pos.toLowerCase())}">
          <td class="slot-col"><span class="slot-badge slot-${esc(slotClass)}"><b>${esc(finalSlot)}</b></span></td>
          <td class="name-col">
            <span class="player-name-link" onclick="global.openPlayerModal('${escJs(name)}')">${esc(name)}</span>
            ${injuryHtml}
          </td>
          <td class="pos-col"><span class="pos-tag pos-${esc(pos.toLowerCase())}">${esc(pos)}</span></td>
          <td class="team-col">${esc(team)}</td>
          <td class="bye-col">${esc(bye)}</td>
          <td class="rank-col num">${esc(rank)}</td>
          <td class="score-col num"${scoreTitleAttr}><b>${esc(score)}</b></td>
          <td class="action-col">
            <button type="button" class="small" onclick="global.openPlayerModal('${escJs(name)}')">📋 Dossier</button>
          </td>
        </tr>
      `;
    }

    let startersRows = '';
    for (const [idx, p] of (data.starters || []).entries()) {
      const slotLabel =
        p.slot || p.lineupSlot || (idx === 0 ? 'QB' : idx <= 2 ? 'RB' : idx <= 4 ? 'WR' : 'FLEX');
      startersRows += renderPlayerRow(p, slotLabel);
    }

    let benchRows = '';
    for (const p of data.bench || []) {
      benchRows += renderPlayerRow(p, 'BENCH');
    }

    let taxiRows = '';
    for (const p of data.taxi || []) {
      taxiRows += renderPlayerRow(p, 'TAXI');
    }

    let irRows = '';
    for (const p of data.ir || []) {
      irRows += renderPlayerRow(p, 'IR');
    }

    // Positional Rooms & Depth Hierarchy
    let roomsHtml = '';
    const posRooms = data.position_rooms || {};
    const roomPositions = ['QB', 'RB', 'WR', 'TE', 'K', 'DST'];
    const hasAnyRooms = roomPositions.some(
      (pos) => Array.isArray(posRooms[pos]) && posRooms[pos].length > 0,
    );

    if (hasAnyRooms) {
      let roomCardsHtml = '';
      for (const pos of roomPositions) {
        const pList = posRooms[pos] || [];
        if (pList.length === 0) continue;
        let playersHtml = '';
        for (const p of pList) {
          const injuryHtml = getInjuryBadge(p.injury);
          const score = p.score != null ? Math.round(p.score) : '—';
          const rankStr = p.rank != null ? `#${p.rank}` : '';
          const isStarter = Boolean(p.is_starter);
          const adj = p.injury_adjustment;
          let roomScoreTitleAttr = '';
          if (adj && (adj.redraftPenalty > 0 || adj.dynastyPenalty > 0)) {
            const league = (global.inSeasonState?.leagues || []).find(
              (l) => l.id === global.inSeasonState?.activeLeagueId,
            );
            const isDyn = Boolean(league?.is_dynasty);
            const penaltyPct = Math.round((isDyn ? adj.dynastyPenalty : adj.redraftPenalty) * 100);
            const attenuation = isDyn ? ' (dynasty attenuated)' : '';
            const durationText = adj.outForSeason ? 'Out for season' : `~${adj.estimatedWeeks}wks`;
            roomScoreTitleAttr = ` title="Rating discount: ${esc(adj.status)} (${durationText}, -${penaltyPct}%${attenuation})"`;
          }
          playersHtml += `
            <div class="room-player-item ${isStarter ? 'room-starter' : 'room-bench'}">
              <span class="depth-num">#${p.room_depth || 1}</span>
              <div class="room-player-info">
                <div class="room-player-name" onclick="global.openPlayerModal('${escJs(p.name)}')" style="cursor:pointer" title="${esc(p.name)}">
                  <b>${esc(p.name)}</b> ${injuryHtml}
                </div>
                <div class="meta" style="font-size:11px">
                  ${esc(p.team || 'FA')} ${p.bye != null ? `· Bye ${p.bye}` : ''} ${rankStr ? `· ${rankStr}` : ''} · Score <b${roomScoreTitleAttr}>${score}</b>
                </div>
              </div>
              <span class="room-role-badge ${isStarter ? 'role-starter' : 'role-bench'}">${isStarter ? 'STARTER' : 'BENCH'}</span>
            </div>
          `;
        }
        roomCardsHtml += `
          <div class="room-card room-pos-${pos.toLowerCase()}">
            <div class="room-card-header">
              <span class="pos-tag pos-${pos.toLowerCase()}"><b>${pos}</b></span>
              <span class="room-count meta">${pList.length} Players</span>
            </div>
            <div class="room-players-list">
              ${playersHtml}
            </div>
          </div>
        `;
      }

      roomsHtml = `
        <div class="team-rooms-section">
          <div class="section-title" style="margin-bottom:10px">
            <h3 style="margin:0">🏟️ Positional Depth Charts & Room Hierarchy</h3>
            <span class="meta" style="font-size:12px">Ranked positional room hierarchy evaluating starters and depth coverage</span>
          </div>
          <div class="team-rooms-grid">
            ${roomCardsHtml}
          </div>
        </div>
      `;
    }

    return `
      ${renderSubHeader()}
      <div class="team-view-container">
        <div class="team-summary-banner">
          <div class="team-banner-main">
            <h2 class="team-banner-title">🛡️ ${esc(data.team_name)}</h2>
            <div class="team-banner-meta">
              <span>Owner: <b>${esc(data.owner_name || 'You')}</b></span>
              <span>Record: <b class="record-badge">${esc(data.wins || 0)}-${esc(data.losses || 0)}</b></span>
              <span>Points For: <b>${esc(data.points || 0)}</b></span>
            </div>
          </div>
          ${dropHtml}
        </div>

        ${adviceHtml}

        <div class="roster-grid">
          <div class="panel roster-card">
            <div class="panel-header">
              <h3>⭐ Active Starting Lineup</h3>
              <span class="meta">${(data.starters || []).length} Starters</span>
            </div>
            <table class="roster-table">
              <thead>
                <tr>
                  <th style="width:60px">Slot</th>
                  <th>Player</th>
                  <th style="width:50px">Pos</th>
                  <th style="width:50px">Team</th>
                  <th style="width:60px">Bye</th>
                  <th class="num" style="width:55px">Rank</th>
                  <th class="num" style="width:65px" title="Long-term rank score (0-100)">Rank Score</th>
                  <th style="width:65px"></th>
                </tr>
              </thead>
              <tbody>${startersRows || '<tr><td colspan="8">No starters listed</td></tr>'}</tbody>
            </table>
          </div>

          <div class="panel roster-card">
            <div class="panel-header">
              <h3>📦 Bench & Reserves</h3>
              <span class="meta">${(data.bench || []).length} Bench</span>
            </div>
            <table class="roster-table">
              <thead>
                <tr>
                  <th style="width:60px">Slot</th>
                  <th>Player</th>
                  <th style="width:50px">Pos</th>
                  <th style="width:50px">Team</th>
                  <th style="width:60px">Bye</th>
                  <th class="num" style="width:55px">Rank</th>
                  <th class="num" style="width:65px" title="Long-term rank score (0-100)">Rank Score</th>
                  <th style="width:65px"></th>
                </tr>
              </thead>
              <tbody>
                ${benchRows || '<tr><td colspan="8">No bench players</td></tr>'}
                ${taxiRows}
                ${irRows}
              </tbody>
            </table>
          </div>
        </div>

        ${roomsHtml}
      </div>
    `;
  }

  function renderLeaguesView() {
    const s = global.inSeasonState;
    const leagues = s.leagues || [];

    let cardsHtml = '';
    for (const lg of leagues) {
      const isSel = lg.id === s.activeLeagueId;
      const plat = (lg.platform || 'manual').toUpperCase();
      cardsHtml += `
        <div class="league-card ${isSel ? 'active-league-card' : ''}">
          <div class="league-card-header">
            <span class="platform-badge ${esc(plat.toLowerCase())}">${esc(plat)}</span>
            <span class="platform-badge ${lg.is_dynasty ? 'dynasty' : 'redraft'}">${lg.is_dynasty ? '👑 DYNASTY' : '🔄 REDRAFT'}</span>
            <span class="league-season-badge">${esc(lg.season || '2026')}</span>
          </div>
          <h3 class="league-card-name">${esc(lg.name)}</h3>
          <div class="league-card-stats">
            <div class="stat-box">
              <span class="stat-num">${esc(lg.team_count || 12)}</span>
              <span class="stat-label">Teams</span>
            </div>
            <div class="stat-box">
              <span class="stat-num">${esc(lg.latest_snapshot_date ? 'Synced' : 'Fresh')}</span>
              <span class="stat-label">Status</span>
            </div>
          </div>
          <div class="league-card-actions">
            <button type="button" class="act primary" onclick="global.inSeasonManager.selectLeague('${escJs(lg.id)}'); global.inSeasonManager.setView('team');">
              ${isSel ? '⭐ View Roster' : 'Select League'}
            </button>
            <button type="button" class="act" onclick="global.syncManagerLeague('${escJs(lg.id)}', this)" title="Sync latest rosters from platform">
              🔄 Sync
            </button>
            <button type="button" class="act league-setup-btn" onclick="global.openLeagueSetupForManager('${escJs(lg.id)}')" title="Configure rules, roster slots, and draft settings">
              ⚙️ League Setup
            </button>
            <button type="button" class="small btn-delete" onclick="global.deleteManagerLeague('${escJs(lg.id)}')">🗑️</button>
          </div>
        </div>
      `;
    }

    let draftManifest = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('fantasy_drafter_leagues_manifest');
        if (raw) draftManifest = JSON.parse(raw);
      }
    } catch (_e) {
      draftManifest = null;
    }

    const unsynced =
      typeof global.inSeasonManager?.getUnsyncedDraftLeagues === 'function'
        ? global.inSeasonManager.getUnsyncedDraftLeagues(draftManifest)
        : [];

    const allDraftLeagues =
      draftManifest && Array.isArray(draftManifest.leagues) ? draftManifest.leagues : [];
    let draftBannerHtml = '';
    if (unsynced.length > 0) {
      draftBannerHtml = `
        <div class="draft-import-banner" style="margin-bottom:16px; padding:14px 18px; background:linear-gradient(135deg, rgba(56,189,248,0.12), rgba(99,102,241,0.10)); border:1px solid rgba(56,189,248,0.3); border-radius:10px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div>
            <div style="font-weight:700; font-size:14.5px; color:var(--text); display:flex; align-items:center; gap:8px">
              <span>📥</span>
              <span><b>${unsynced.length} Draft Window League${unsynced.length === 1 ? '' : 's'} Detected</b></span>
            </div>
            <div style="font-size:12px; color:var(--dim); margin-top:3px">
              Found leagues configured in your Draft Window ready to pull into In-Season Manager. Pull them over to track active rosters, waiver targets, and power rankings.
            </div>
          </div>
          <div style="display:flex; gap:8px">
            <button type="button" class="act primary" onclick="global.pullAllDraftLeagues(this)" style="font-weight:700; padding:6px 16px;">
              📥 Pull All ${unsynced.length} Leagues into Manager
            </button>
          </div>
        </div>
      `;
    }

    let draftRowsHtml = '';
    if (allDraftLeagues.length === 0) {
      draftRowsHtml = '<p class="meta">No draft window leagues found in browser storage.</p>';
    } else {
      draftRowsHtml = '<div class="discovered-leagues-list">';
      for (const dl of allDraftLeagues) {
        const isUnsynced = unsynced.some((u) => u.id === dl.id);
        let draftSt = null;
        try {
          if (typeof localStorage !== 'undefined') {
            const rawDraft = localStorage.getItem(`fantasy_drafter_league_${dl.id}`);
            if (rawDraft) draftSt = JSON.parse(rawDraft);
          }
        } catch (_e) {}
        const draftSettings = draftSt?.settings || {};
        const linkedLeague = leagues.find(
          (lg) =>
            lg.id === dl.id ||
            (draftSettings.inSeasonLeagueId && lg.id === draftSettings.inSeasonLeagueId),
        );
        const resolvedPlatform = String(
          linkedLeague?.platform || draftSettings.platform || 'manual',
        ).toLowerCase();
        const isLiveProvider = resolvedPlatform === 'sleeper' || resolvedPlatform === 'espn';
        const targetSyncId = linkedLeague?.id || dl.id;
        const providerLabel = resolvedPlatform === 'sleeper' ? 'Sleeper' : 'ESPN';

        let rowActionHtml = '';
        if (isUnsynced) {
          rowActionHtml = `<button type="button" class="act primary small" onclick="global.pullSingleDraftLeague('${escJs(dl.id)}', this)">📥 Pull into In-Season</button>`;
        } else if (isLiveProvider) {
          rowActionHtml = `<button type="button" class="act small" onclick="global.syncManagerLeague('${escJs(targetSyncId)}', this)" title="Sync latest live rosters from ${esc(providerLabel)}">🔄 Sync ${esc(providerLabel)}</button>`;
        } else {
          rowActionHtml = `<button type="button" class="act small" onclick="global.syncDraftBoardRoster('${escJs(dl.id)}', this)" title="Re-sync roster snapshot from manual draft board">🔄 Re-sync Draft</button>`;
        }

        draftRowsHtml += `
          <div class="discovered-league-row" style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border)">
            <div>
              <b>${esc(dl.name || 'Draft League')}</b>
              <div class="meta" style="font-size:11.5px; color:var(--dim)">ID: ${esc(dl.id)}</div>
            </div>
            <div>
              ${rowActionHtml}
            </div>
          </div>
        `;
      }
      draftRowsHtml += '</div>';
    }

    return `
      <div class="manager-sub-header">
        <h2 style="margin:0">🏆 Connected Leagues Dashboard</h2>
        <div style="margin-left:auto; display:flex; gap:8px">
          ${
            leagues.length > 0
              ? `<button type="button" class="act primary" onclick="global.syncAllManagerLeagues(this)" title="Sync latest rosters for all connected leagues">🔄 Refresh All Leagues</button>`
              : ''
          }
          ${
            unsynced.length > 0
              ? `<button type="button" class="act primary" onclick="global.pullAllDraftLeagues(this)">📥 Pull Draft Leagues (${unsynced.length})</button>`
              : ''
          }
          <button type="button" class="act" onclick="global.inSeasonManager.seedDemoData()">🌱 Seed Demo Leagues</button>
        </div>
      </div>

      ${draftBannerHtml}

      <div class="leagues-dashboard-layout">
        <div class="leagues-grid">
          ${cardsHtml || '<div class="empty-state-card">No leagues connected yet. Onboard via Draft Window, Sleeper, ESPN, or Demo Seed below.</div>'}
        </div>

        <div class="panel onboarding-panel">
          <h3>➕ Connect a League</h3>
          <div class="onboarding-tabs">
            <div class="onboarding-section">
              <h4>📋 Pull from Draft Window</h4>
              <p>Import and sync leagues already configured on your D.R.A.G.O. draft board:</p>
              ${draftRowsHtml}
            </div>

            <div class="onboarding-section" style="margin-top:16px; border-top:1px solid var(--border); padding-top:16px">
              <h4>⚡ Sleeper Auto-Sync</h4>
              <p>Enter your Sleeper username to automatically discover and import your leagues, or enter a League ID / URL:</p>
              <div class="input-action-row">
                <input type="text" id="sleeper_import_username" placeholder="Sleeper Username (e.g. your_name)">
                <button type="button" class="act primary" onclick="global.discoverSleeperLeagues()">Discover Leagues</button>
              </div>
              <div class="input-action-row" style="margin-top:8px">
                <input type="text" id="sleeper_import_league_id" placeholder="Or paste Sleeper League ID / URL">
                <button type="button" class="act" onclick="global.syncDirectSleeperLeague(this)">⚡ Sync League</button>
              </div>
              <div id="sleeper_discovered_container"></div>
            </div>

            <div class="onboarding-section" style="margin-top:16px; border-top:1px solid var(--border); padding-top:16px">
              <h4>🏈 ESPN Fantasy Sync</h4>
              <p>Enter your ESPN League ID (and cookies for private leagues):</p>
              <div class="input-action-row">
                <input type="text" id="espn_import_league_id" placeholder="ESPN League ID or URL">
                <button type="button" class="act primary" onclick="global.syncEspnLeague(this)">⚡ Sync ESPN</button>
              </div>
              <details style="margin-top:8px">
                <summary style="font-size:12px; cursor:pointer; color:var(--dim)">🔒 Private League Cookies (SWID & espn_s2)</summary>
                <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px">
                  <input type="text" id="espn_import_swid" placeholder="SWID (e.g. {12345678-ABCD-...})">
                  <input type="text" id="espn_import_s2" placeholder="espn_s2 cookie string">
                  <div class="meta" style="font-size:11px">See <a href="espn_cookies.md" target="_blank" style="color:var(--accent)">espn_cookies.md</a> for quick cookie retrieval steps.</div>
                </div>
              </details>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderNewsView() {
    const s = global.inSeasonState;
    const news = s.news || [];
    const meta = s.newsMeta || {};
    const filter = s.newsFilter || 'all';
    const leagueFilter = s.newsLeagueFilter || 'all';

    const uniquePlayers = meta.unique_players ?? 0;
    const totalStories = meta.total_items ?? news.length;
    const unresolvedIdentities = meta.unresolved_identities ?? 0;
    const includedLeagues = meta.included_leagues || [];
    const excludedLeagues = meta.excluded_leagues || [];
    const lastSuccess = meta.last_success || s.lastNewsSyncTimestamp;
    const providerStatus = meta.provider_status || {};

    // Incompatible Server Banner
    let serverIncompatibleHtml = '';
    if (s.serverIncompatible) {
      const notice = s.serverIncompatibleNotice || {};
      const msg =
        notice.message ||
        'This server predates news sync. Stop/restart D.R.A.G.O., then reload this page.';
      const diagnostic = notice.diagnostic || '';
      serverIncompatibleHtml = `
        <div class="news-banner news-incompatible-banner" id="news_server_incompatible_banner">
          ⚠️ <b>Server Restart Required:</b> ${esc(msg)}
          ${diagnostic ? `<div class="news-banner-diagnostic"><code>${esc(diagnostic)}</code></div>` : ''}
        </div>
      `;
    }

    // Status & Error Banners
    let syncFeedbackHtml = '';
    if (s.isNewsSyncing) {
      const isFeeds = s.newsSyncPendingScope === 'feeds';
      syncFeedbackHtml = `
        <div class="news-banner news-syncing-banner" id="news_syncing_banner">
          🔄 <b>${isFeeds ? 'Refreshing Feeds:' : 'Syncing Portfolio:'}</b> ${isFeeds ? 'Refreshing latest public news feeds...' : 'Synchronizing rosters across all monitored leagues and refreshing news feeds...'}
        </div>
      `;
    } else if (s.newsSyncNotice && !s.serverIncompatible) {
      const isFeedsScope = s.newsSyncNotice.scope === 'feeds';
      if (s.newsSyncNotice.type === 'success') {
        const successHeading = isFeedsScope ? 'Feeds Updated:' : 'Portfolio Sync Complete:';
        syncFeedbackHtml = `
          <div class="news-banner news-success-banner" id="news_sync_success_banner">
            ✅ <b>${successHeading}</b> ${esc(s.newsSyncNotice.message)}
          </div>
        `;
      } else if (s.newsSyncNotice.type === 'warn') {
        const warnHeading = isFeedsScope ? 'Feed Notice:' : 'Sync Notice:';
        syncFeedbackHtml = `
          <div class="news-banner news-warning-banner" id="news_sync_warn_banner">
            ⚠️ <b>${warnHeading}</b> ${esc(s.newsSyncNotice.message)}
            ${s.newsSyncNotice.diagnostic ? `<div class="news-banner-diagnostic"><code>${esc(s.newsSyncNotice.diagnostic)}</code></div>` : ''}
          </div>
        `;
      } else if (s.newsSyncNotice.type === 'error') {
        const errorHeading = isFeedsScope ? 'Feed Update Failed:' : 'Sync Failed:';
        syncFeedbackHtml = `
          <div class="news-banner news-error-banner" id="news_sync_error_banner">
            ❌ <b>${errorHeading}</b> ${esc(s.newsSyncNotice.message)}
            ${s.newsSyncNotice.diagnostic ? `<div class="news-banner-diagnostic"><code>${esc(s.newsSyncNotice.diagnostic)}</code></div>` : ''}
          </div>
        `;
      }
    }

    let statusBannerHtml = '';
    if (!s.isServerOnline) {
      statusBannerHtml = `
        <div class="news-banner news-offline-banner">
          ⚠️ <b>Offline Mode:</b> Displaying cached news snapshot. Live RSS feed refresh is currently unavailable.
        </div>
      `;
    } else if (s.serverIncompatible) {
      statusBannerHtml = `
        <div class="news-banner news-stale-banner" id="news_stale_banner">
          🕒 <b>Stale Feed Notice:</b> News feed last refreshed ${formatRefreshAge(lastSuccess)}. Live sync unavailable on this server revision.
        </div>
      `;
    } else {
      const failedProviders = Object.entries(providerStatus).filter(
        ([, st]) => st && (st.status === 'error' || st.error || st.last_error),
      );
      if (failedProviders.length > 0) {
        const provDetails = failedProviders
          .map(
            ([k, st]) => `${k.toUpperCase()}: ${esc(st.last_error || st.error || 'fetch error')}`,
          )
          .join(', ');
        statusBannerHtml = `
          <div class="news-banner news-warning-banner">
            ⚠️ <b>${failedProviders.length === Object.keys(providerStatus).length ? 'Feed Update Failed' : 'Partial Feed Notice'}:</b> Some news feeds could not be refreshed (${provDetails}). Displaying latest available stories.
          </div>
        `;
      } else {
        const isStale = global.inSeasonManager?.isNewsStale
          ? global.inSeasonManager.isNewsStale()
          : false;
        if (isStale) {
          statusBannerHtml = `
            <div class="news-banner news-stale-banner" id="news_stale_banner">
              🕒 <b>Stale Feed Notice:</b> News feed last refreshed ${formatRefreshAge(lastSuccess)}. Click "Sync Now" to update your portfolio stories.
            </div>
          `;
        }
      }
    }
    const activeNewsError = s.newsRefreshError || s.newsFetchError;
    if (activeNewsError && s.isServerOnline && !s.serverIncompatible) {
      statusBannerHtml += `<div class="news-banner news-warning-banner" id="news_fetch_error_banner">⚠️ <b>News Update Notice:</b> ${esc(activeNewsError)}. Displaying latest available stories.</div>`;
    }
    const failedLeagues = (s.newsLeagueStatuses || []).filter((entry) => !entry.ok);
    if (failedLeagues.length > 0 && !s.serverIncompatible) {
      const details = failedLeagues
        .map(
          (entry) =>
            `${esc(entry.name || entry.league_id || 'League')}: ${esc(entry.error || 'Roster refresh skipped')}`,
        )
        .join('; ');
      statusBannerHtml += `<div class="news-banner news-warning-banner">⚠️ <b>Roster sync incomplete:</b> ${details}. Stories for previously verified rosters may be stale.</div>`;
    }
    // Excluded Leagues Panel with manual team candidate selection
    let excludedPanelHtml = '';
    if (excludedLeagues.length > 0) {
      let rowsHtml = '';
      for (const ex of excludedLeagues) {
        const lgId = ex.league_id || ex.id;
        const eligibleTeams = ex.eligible_teams || [];
        let teamSelectHtml = '';
        if (
          eligibleTeams.length > 0 &&
          (ex.reason === 'UNVERIFIED_TEAM_SELECTION' || ex.reason === 'TEAM_NOT_IN_SNAPSHOT')
        ) {
          teamSelectHtml = `
            <div class="excluded-team-select-wrap">
              <label for="select_team_${esc(lgId)}">Select Your Team:</label>
              <select id="select_team_${esc(lgId)}" class="team-select-dropdown">
                <option value="">-- Choose Your Team --</option>
                ${eligibleTeams
                  .map(
                    (t) =>
                      `<option value="${esc(t.team_id)}">${esc(t.team_name || t.owner_name || `Team ${t.team_id}`)}${t.owner_name ? ` (${esc(t.owner_name)})` : ''}</option>`,
                  )
                  .join('')}
              </select>
              <button type="button" class="act-btn confirm-team-btn" onclick="global.confirmExcludedLeagueTeam('${escJs(lgId)}')">Confirm My Team</button>
            </div>
          `;
        } else {
          teamSelectHtml = `<span class="meta">${esc(ex.reason || 'Team ownership unverified')}</span>`;
        }

        rowsHtml += `
          <div class="excluded-league-row">
            <div class="excluded-league-info">
              <span class="platform-tag">${esc((ex.platform || 'league').toUpperCase())}</span>
              <b>${esc(ex.name || lgId)}</b>
              <span class="excluded-reason">— ${esc(ex.reason || 'Ownership unverified')}</span>
            </div>
            ${teamSelectHtml}
          </div>
        `;
      }

      excludedPanelHtml = `
        <div class="news-excluded-panel">
          <div class="excluded-panel-header">
            <h4>⚠️ Excluded Leagues (${excludedLeagues.length})</h4>
            <span class="meta">Only verified current-season rosters contribute to this feed; select your team when available.</span>
          </div>
          <div class="excluded-leagues-list">
            ${rowsHtml}
          </div>
        </div>
      `;
    }
    // Included leagues roster provenance & snapshot dates
    let includedLeaguesHtml = '';
    if (includedLeagues.length > 0) {
      includedLeaguesHtml = `
        <div class="news-included-leagues-bar">
          <span class="included-leagues-title"><b>Included Rosters (${includedLeagues.length}):</b></span>
          <div class="included-leagues-chips">
            ${includedLeagues
              .map((lg) => {
                const snapDate = lg.snapshot_date || lg.last_refreshed || lg.updated_at;
                const snapStr = snapDate
                  ? ` <span class="roster-snap-time" title="Roster snapshot date: ${esc(snapDate)}">(${esc(formatRefreshAge(snapDate))})</span>`
                  : '';
                return `<span class="news-included-league-chip">${esc(lg.name || lg.id)}${snapStr}</span>`;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    // Top Portfolio Stats
    const summaryStatsHtml = `
      <div class="news-portfolio-stats">
        <div class="stat-card">
          <div class="stat-num">${uniquePlayers}</div>
          <div class="stat-label">👥 Portfolio Players Monitored</div>
          <div class="stat-sub">${includedLeagues.length} of ${includedLeagues.length + excludedLeagues.length} leagues included</div>
        </div>
        <div class="stat-card">
          <div class="stat-num">${totalStories}</div>
          <div class="stat-label">📰 Feed Articles Available</div>
          <div class="stat-sub">Free public NFL RSS feeds</div>
        </div>
        <div class="stat-card">
          <div class="stat-num">${unresolvedIdentities > 0 ? `⚠️ ${unresolvedIdentities}` : '0'}</div>
          <div class="stat-label">Ambiguous Identities</div>
          <div class="stat-sub">${unresolvedIdentities > 0 ? 'Cross-platform name collision' : 'All identities resolved'}</div>
        </div>
        <div class="stat-card">
          <div class="stat-num" style="font-size:14px; font-weight:600; padding-top:4px">${formatRefreshAge(lastSuccess)}</div>
          <div class="stat-label">Feed Refresh Status</div>
          <div class="stat-sub">${s.isServerOnline ? 'Server connected' : 'Offline cache'}</div>
        </div>
      </div>
    `;

    // Impact filter tabs
    const impactFilters = [
      { key: 'all', label: `All News (${totalStories})` },
      { key: 'breaking', label: '🚨 Breaking' },
      { key: 'injury', label: '🚑 Injuries' },
      { key: 'outlook', label: '📊 Matchup Outlook' },
    ];
    let filterTabsHtml = '<div class="news-filter-tabs">';
    for (const f of impactFilters) {
      const isAct = filter === f.key;
      filterTabsHtml += `<button type="button" class="tab-btn ${isAct ? 'active' : ''}" onclick="global.setNewsImpactFilter('${f.key}')">${f.label}</button>`;
    }
    filterTabsHtml += '</div>';

    // League filter dropdown
    let leagueOptionsHtml = `<option value="all"${leagueFilter === 'all' ? ' selected' : ''}>🌐 All Monitored Leagues</option>`;
    const activeLeagues = includedLeagues.length > 0 ? includedLeagues : s.leagues || [];
    for (const lg of activeLeagues) {
      const isSel = leagueFilter === lg.id;
      leagueOptionsHtml += `<option value="${esc(lg.id)}"${isSel ? ' selected' : ''}>${esc(lg.name || lg.id)}</option>`;
    }
    const leagueFilterHtml = `
      <div class="news-league-filter-wrap">
        <label for="news_league_filter">League:</label>
        <select id="news_league_filter" class="news-league-select" onchange="global.setNewsLeagueFilter(this.value)">
          ${leagueOptionsHtml}
        </select>
      </div>
    `;

    // AI summary toggle
    const aiToggleHtml = `
      <div class="news-ai-toggle-wrap">
        <label class="ai-toggle-label" title="Generate pros/cons using localhost Ollama model (qwen3:1.7b). Default off. Never transmits data externally.">
          <input type="checkbox" id="news_ai_toggle" ${s.newsAiEnabled ? 'checked' : ''} onchange="global.onToggleNewsAi(this.checked)">
          <span>🤖 Localhost AI Summaries (qwen3:1.7b)</span>
        </label>
        <span class="ai-toggle-sub">Default-off · Localhost only</span>
      </div>
    `;

    // News Cards
    let newsCardsHtml = '';
    if (news.length > 0) {
      for (const item of news) {
        const impact = (item.impact || 'info').toLowerCase();
        let badgeCls = 'impact-info';
        if (impact === 'breaking') badgeCls = 'impact-breaking';
        else if (impact === 'injury') badgeCls = 'impact-injury';
        else if (impact === 'outlook') badgeCls = 'impact-outlook';

        // Relevant league chips
        let leaguesHtml = '';
        if (Array.isArray(item.leagues) && item.leagues.length > 0) {
          leaguesHtml = '<div class="news-league-chips">';
          for (const l of item.leagues) {
            const slotInfo = l.slot ? ` [${esc(l.slot)}]` : '';
            leaguesHtml += `<span class="news-league-chip" title="Rostered in ${esc(l.name)}">${esc(l.name)}${slotInfo}</span>`;
          }
          leaguesHtml += '</div>';
        }

        // Safe publisher link
        let sourceHtml = '';
        const sourceName = item.source || 'Publisher';
        if (isSafeUrl(item.source_url)) {
          sourceHtml = `<div class="news-source">Source: <a href="${esc(item.source_url)}" target="_blank" rel="noopener noreferrer" class="news-source-link"><b>${esc(sourceName)}</b> ↗</a></div>`;
        } else {
          sourceHtml = `<div class="news-source">Source: <b>${esc(sourceName)}</b></div>`;
        }

        let timeStr = 'Recent';
        if (item.timestamp) {
          try {
            timeStr = new Date(item.timestamp).toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });
          } catch {}
        }

        let originBadgeHtml = '';
        const origin = item.origin || (item.is_demo ? 'demo' : 'feed');
        if (origin === 'demo') {
          originBadgeHtml =
            '<span class="news-origin-badge demo-badge" title="Synthetic sample news from seeded demo data">🧪 Demo</span>';
        } else if (origin === 'legacy') {
          originBadgeHtml =
            '<span class="news-origin-badge legacy-badge" title="Unverified legacy news entry">⚠️ Legacy</span>';
        }

        newsCardsHtml += `
          <div class="news-card">
            <div class="news-card-header">
              <span class="news-player-tag" onclick="global.openPlayerModal('${escJs(item.player_name)}')">🏈 ${esc(item.player_name)}</span>
              <span class="impact-badge ${badgeCls}">${esc(impact.toUpperCase())}</span>
              ${originBadgeHtml}
              <span class="news-time">${esc(timeStr)}</span>
            </div>
            ${leaguesHtml}
            <h4 class="news-headline">${esc(item.headline)}</h4>
            <p class="news-body">${esc(item.body || '')}</p>
            ${sourceHtml}
          </div>
        `;
      }
    }

    // Empty state
    const emptyStateHtml = `
      <div class="empty-state-panel news-empty-state">
        <p class="empty-title"><b>No matched headlines in available public feeds.</b></p>
        <p class="empty-desc">Coverage is best-effort from free public RSS feeds for players on your monitored rosters. An empty feed means no matched recent headline was found in public feeds, not that nothing occurred.</p>
        <div class="empty-links" style="margin-top:10px">
          <a target="_blank" rel="noopener noreferrer" href="https://news.google.com/search?q=NFL%20fantasy%20news" class="news-external-search-link">🔎 Search Google News for NFL Updates ↗</a>
        </div>
      </div>
    `;

    // Pagination
    const pageSize = s.newsPageSize || 20;
    const currentPage = s.newsPage || 0;
    const totalPages = Math.max(1, Math.ceil(totalStories / pageSize));
    let paginationHtml = '';
    if (totalStories > 0) {
      paginationHtml = `
        <div class="news-pagination">
          <button type="button" class="page-btn" ${currentPage <= 0 ? 'disabled' : ''} onclick="global.onNewsPageChange(${currentPage - 1})">◀ Previous</button>
          <span class="page-indicator">Page ${currentPage + 1} of ${totalPages} (${totalStories} total stories)</span>
          <button type="button" class="page-btn" ${currentPage >= totalPages - 1 ? 'disabled' : ''} onclick="global.onNewsPageChange(${currentPage + 1})">Next ▶</button>
        </div>
      `;
    }

    return `
      ${renderSubHeader()}
      <div class="news-container">
        <div class="news-header-bar">
          <h2>📰 Player News Aggregator</h2>
          <button type="button" class="act primary news-sync-all-btn" onclick="global.refreshActiveManagerView()" title="${s.serverIncompatible ? 'Server predates news sync. Restart D.R.A.G.O., then reload this page.' : s.isNewsSyncing ? 'Portfolio synchronization is in progress...' : 'Sync all monitored league rosters and fetch latest news updates'}" ${s.isNewsSyncing || s.serverIncompatible ? 'disabled' : ''}>${s.isNewsSyncing ? (s.newsSyncPendingScope === 'feeds' ? '🔄 Refreshing Feeds...' : '🔄 Syncing All Rosters & News...') : '🔄 Sync All Rosters & News'}</button>
        </div>
        ${serverIncompatibleHtml}
        ${syncFeedbackHtml}
        ${statusBannerHtml}
        ${summaryStatsHtml}
        ${excludedPanelHtml}
        ${includedLeaguesHtml}
        <div class="news-controls-row">
          ${filterTabsHtml}
          <div class="news-controls-right">
            ${leagueFilterHtml}
            ${aiToggleHtml}
          </div>
        </div>
        <div class="news-feed-list">
          ${newsCardsHtml || emptyStateHtml}
        </div>
        ${paginationHtml}
      </div>
    `;
  }

  function renderWaiversView() {
    const s = global.inSeasonState;
    const waivers = s.waivers || [];
    const wf = s.waiverFilters || {
      leagueId: 'all',
      format: 'dyn_sf',
      pos: 'ALL',
      needsOnly: false,
      watchlistOnly: false,
      hideUnavailable: false,
      search: '',
    };
    const leagues = s.leagues || [];
    const watchlist = s.watchlist || {};

    const isDynastyFormat = (wf.format || 'dyn_sf').startsWith('dyn');
    const relevantLeagues = leagues.filter((lg) =>
      isDynastyFormat ? Boolean(lg.is_dynasty) : !lg.is_dynasty,
    );
    const allLabel = isDynastyFormat
      ? '👑 All Connected Dynasty Leagues'
      : '🔄 All Connected Redraft Leagues';

    // Ensure selected league matches format
    if (wf.leagueId !== 'all' && !relevantLeagues.some((l) => l.id === wf.leagueId)) {
      wf.leagueId = 'all';
    }

    // League Options
    let leagueOptionsHtml = `<option value="all"${wf.leagueId === 'all' ? ' selected' : ''}>${allLabel}</option>`;
    for (const lg of relevantLeagues) {
      const isSel = wf.leagueId === lg.id;
      const platBadge = lg.platform ? `[${lg.platform.toUpperCase()}] ` : '';
      leagueOptionsHtml += `<option value="${esc(lg.id)}"${isSel ? ' selected' : ''}>${esc(platBadge + lg.name)}</option>`;
    }

    // Format Pills grouped by Dynasty vs Redraft
    const dynastyFormats = [
      { key: 'dyn_sf', label: 'Dynasty SF' },
      { key: 'dyn_1qb', label: 'Dynasty 1QB' },
    ];
    const redraftFormats = [
      { key: 'red_ppr', label: 'Redraft PPR' },
      { key: 'red_half', label: 'Redraft Half' },
      { key: 'red_std', label: 'Redraft Standard' },
    ];

    let formatPillsHtml =
      '<div class="format-pill-groups" style="display:flex; gap:8px; align-items:center">';
    formatPillsHtml +=
      '<div class="format-pill-group" style="display:flex; background:rgba(255,215,0,0.06); padding:2px 4px; border-radius:6px; border:1px solid rgba(255,215,0,0.2); gap:4px; align-items:center">';
    formatPillsHtml +=
      '<span style="font-size:10px; font-weight:700; color:#ffd700; margin:0 2px">👑 DYNASTY:</span>';
    for (const f of dynastyFormats) {
      const isAct = wf.format === f.key;
      formatPillsHtml += `<button type="button" class="format-pill-btn ${isAct ? 'active' : ''}" onclick="global.onWaiverFormatFilter('${f.key}')">${f.label}</button>`;
    }
    formatPillsHtml += '</div>';

    formatPillsHtml +=
      '<div class="format-pill-group" style="display:flex; background:rgba(56,189,248,0.06); padding:2px 4px; border-radius:6px; border:1px solid rgba(56,189,248,0.2); gap:4px; align-items:center">';
    formatPillsHtml +=
      '<span style="font-size:10px; font-weight:700; color:#38bdf8; margin:0 2px">🔄 REDRAFT:</span>';
    for (const f of redraftFormats) {
      const isAct = wf.format === f.key;
      formatPillsHtml += `<button type="button" class="format-pill-btn ${isAct ? 'active' : ''}" onclick="global.onWaiverFormatFilter('${f.key}')">${f.label}</button>`;
    }
    formatPillsHtml += '</div></div>';

    // Position Pills
    const posList = ['ALL', 'QB', 'RB', 'WR', 'TE', 'K', 'DST'];
    let posPillsHtml = '<div class="pos-pills">';
    for (const pos of posList) {
      const isAct = (wf.pos || 'ALL').toUpperCase() === pos;
      posPillsHtml += `<button type="button" class="pos-pill-btn ${isAct ? 'active' : ''}" onclick="global.onWaiverPosFilter('${pos}')">${pos}</button>`;
    }
    posPillsHtml += '</div>';

    // Filter displayed waivers if needsOnly or watchlistOnly is active
    let displayedWaivers = waivers;
    if (wf.needsOnly) {
      displayedWaivers = displayedWaivers.filter(
        (item) => item.need_matches && item.need_matches.length > 0,
      );
    }
    if (wf.watchlistOnly) {
      displayedWaivers = displayedWaivers.filter((item) => {
        const pNorm = global.inSeasonManager.normalizePlayerName(item.name || item.player?.name);
        return Boolean(item.is_watchlisted) || watchlist[pNorm] !== undefined;
      });
    }
    if (wf.hideUnavailable) {
      const unavailSet = new Set(['OUT', 'IR', 'PUP', 'SUSPENDED']);
      displayedWaivers = displayedWaivers.filter((item) => {
        const rawInj = item.injury ?? item.player?.injury ?? item.injury_adjustment?.status;
        const norm =
          typeof global.normalizeInjuryStatus === 'function'
            ? global.normalizeInjuryStatus(rawInj)
            : typeof rawInj === 'string'
              ? rawInj.trim().toUpperCase()
              : null;
        return !norm || !unavailSet.has(norm);
      });
    }

    function renderWaiverRowsHtml(rows, wl) {
      let rHtml = '';
      for (const [idx, item] of rows.entries()) {
        const p = item.player || {};
        const name = item.name || p.name || '';
        const pos = item.pos || p.pos || '';
        const team = item.team || p.team || '';
        const score = item.score != null ? Math.round(item.score) : '—';
        const adj = item.injury_adjustment || p.injury_adjustment;
        let waiverScoreTitleAttr = '';
        if (adj && (adj.redraftPenalty > 0 || adj.dynastyPenalty > 0)) {
          const fmtKey = String(
            item.format_key || global.inSeasonState?.waiverFormat || '',
          ).toLowerCase();
          const isDyn = fmtKey.startsWith('dyn') || fmtKey === 'sf' || fmtKey === '1qb';
          const penaltyPct = Math.round((isDyn ? adj.dynastyPenalty : adj.redraftPenalty) * 100);
          const attenuation = isDyn ? ' (dynasty attenuated)' : '';
          const durationText = adj.outForSeason ? 'Out for season' : `~${adj.estimatedWeeks}wks`;
          waiverScoreTitleAttr = ` title="Rating discount: ${esc(adj.status)} (${durationText}, -${penaltyPct}%${attenuation})"`;
        }
        const rank = item.rank != null ? `#${item.rank}` : '';
        const normName = global.inSeasonManager.normalizePlayerName(name);
        const isPriority = item.is_priority;
        const isWatchlisted = Boolean(item.is_watchlisted || (wl && wl[normName] !== undefined));
        const note = item.watchlist_note || wl?.[normName] || '';

        // Available leagues badges with deep-links
        let availHtml = '';
        for (const lg of item.available_in || []) {
          if (lg.claim_url) {
            availHtml += `<a href="${esc(lg.claim_url)}" target="_blank" rel="noopener noreferrer" class="waiver-claim-chip platform-${esc(lg.platform || 'manual')}" title="Make claim in ${esc(lg.league_name)}">${esc(lg.league_name)} ↗</a>`;
          } else {
            availHtml += `<span class="waiver-avail-chip">${esc(lg.league_name)}</span>`;
          }
        }

        // Need match badges
        let needHtml = '';
        for (const need of item.need_matches || []) {
          const type = need.type || 'UPGRADE';
          let badgeCls = 'badge-upgrade';
          if (type === 'INJURY_SUB') badgeCls = 'badge-injury';
          else if (type === 'BYE_FILLER') badgeCls = 'badge-bye';
          else if (type === 'HANDCUFF') badgeCls = 'badge-handcuff';
          else if (type === 'EMPTY_SLOT') badgeCls = 'badge-empty';

          needHtml += `<span class="need-badge ${badgeCls}" title="${esc(need.tag || need.reason)}">${esc(need.icon || '🔥')} ${esc(need.tag || need.reason)} <small>(${esc(need.league_name)})</small></span>`;
        }

        // Note chip
        let noteHtml = '';
        if (note) {
          noteHtml = `<div class="watchlist-note-chip" onclick="global.openWaiverNoteModal('${escJs(name)}')" title="Click to edit note">📝 ${esc(note)}</div>`;
        }

        rHtml += `
          <tr class="waiver-row ${isPriority ? 'waiver-priority' : ''}">
            <td style="text-align:center">
              <button type="button" class="watchlist-star-btn ${isWatchlisted ? 'is-active' : ''}" onclick="global.toggleWaiverWatchlist('${escJs(name)}')" title="${isWatchlisted ? 'Remove from Watchlist' : 'Add to Watchlist'}">${isWatchlisted ? '★' : '☆'}</button>
            </td>
            <td class="num" style="color:var(--dim)">${idx + 1}</td>
            <td>
              <span class="player-name-link" onclick="global.openPlayerModal('${escJs(name)}')"><b>${esc(name)}</b></span>
              ${getInjuryBadge(p.injury)}
              ${noteHtml}
              ${needHtml ? `<div class="need-badges-wrap" style="margin-top:4px">${needHtml}</div>` : ''}
            </td>
            <td style="text-align:center"><span class="pos-tag pos-${esc(pos.toLowerCase())}">${esc(pos)}</span></td>
            <td style="text-align:center">
              <b>${esc(team || 'FA')}</b>
              ${item.bye != null ? `<div class="meta" style="font-size:10.5px">W${item.bye}</div>` : ''}
            </td>
            <td class="num">${esc(rank)}</td>
            <td class="num"${waiverScoreTitleAttr}><b style="font-size:14px">${esc(score)}</b></td>
            <td class="avail-col">${availHtml || '<span class="meta">All Rostered</span>'}</td>
            <td style="text-align:right">
              <button type="button" class="small" onclick="global.openWaiverNoteModal('${escJs(name)}')">📝 Note</button>
              <button type="button" class="small" onclick="global.openPlayerModal('${escJs(name)}')">📋 Dossier</button>
            </td>
          </tr>
        `;
      }
      return (
        rHtml ||
        '<tr><td colspan="9" style="text-align:center; padding:30px; color:var(--dim)">No waiver candidates match the current filters.</td></tr>'
      );
    }

    const rowsHtml = renderWaiverRowsHtml(displayedWaivers, watchlist);

    const watchlistCount = Object.keys(watchlist).length;

    return `
      ${renderSubHeader()}
      <div class="waivers-container">
        <div class="waivers-header-bar">
          <div>
            <h2 style="margin:0">⚡ Cross-League Waiver Wire & Market Radar</h2>
            <div class="meta" style="margin-top:4px">${
              isDynastyFormat
                ? '👑 Showing free agents across connected Dynasty leagues (Redraft leagues excluded)'
                : '🔄 Showing free agents across connected Redraft leagues (Dynasty leagues excluded)'
            }</div>
          </div>
        </div>

        <div class="waivers-controls-bar">
          <div class="waivers-control-group">
            <label style="font-size:12px; font-weight:700; color:var(--text)">League:</label>
            <select id="waiver_league_filter" class="league-select" onchange="global.onWaiverLeagueFilter(this.value)">
              ${leagueOptionsHtml}
            </select>
          </div>

          <div class="waivers-control-group">
            <label style="font-size:12px; font-weight:700; color:var(--text)">Format:</label>
            ${formatPillsHtml}
          </div>

          <div class="waivers-control-group">
            <label style="font-size:12px; font-weight:700; color:var(--text)">Pos:</label>
            ${posPillsHtml}
          </div>

          <div class="waivers-control-group" style="gap:8px">
            <button type="button" class="waiver-toggle-btn ${wf.needsOnly ? 'active' : ''}" onclick="global.onWaiverNeedsToggle()" title="Show only players matching team needs">🔥 Needs Only</button>
            <button type="button" class="waiver-toggle-btn ${wf.watchlistOnly ? 'active' : ''}" onclick="global.onWaiverWatchlistToggle()" title="Show only watchlisted players">⭐ Watchlist (${watchlistCount})</button>
            <button type="button" class="waiver-toggle-btn ${wf.hideUnavailable ? 'active' : ''}" onclick="global.onWaiverHideUnavailableToggle()" title="Hide players currently OUT, IR, PUP, or SUSPENDED">🚫 Hide IR / OUT</button>
          </div>

          <div class="waivers-control-group" style="margin-left:auto">
            <input type="text" id="waiver_search_input" class="waiver-search-input" placeholder="Search free agents..." value="${esc(wf.search || '')}" oninput="global.onWaiverSearchInput(this.value)" />
          </div>
        </div>

        <div class="panel waivers-table-panel">
          <table class="waiver-table">
            <thead>
              <tr>
                <th style="width:36px; text-align:center">⭐</th>
                <th style="width:36px">#</th>
                <th>Player & Team Need Match</th>
                <th style="width:50px; text-align:center">Pos</th>
                <th style="width:55px; text-align:center">Team</th>
                <th class="num" style="width:65px">Format Rank</th>
                <th class="num" style="width:55px">Score</th>
                <th>Available In Leagues (Claim Links)</th>
                <th style="width:115px; text-align:right"></th>
              </tr>
            </thead>
            <tbody>${rowsHtml || '<tr><td colspan="9" style="text-align:center; padding:30px; color:var(--dim)">No waiver candidates match the current filters.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderPowerRankingsView() {
    const s = global.inSeasonState;
    const pr = s.powerRankings;
    if (
      !pr ||
      !Array.isArray(pr.teams) ||
      (s.activeLeagueId && pr.league_id && pr.league_id !== s.activeLeagueId) ||
      (s.activeLeagueId && !pr.league_id)
    ) {
      return `
        ${renderSubHeader()}
        <div class="empty-state-panel">
          <h3>No Power Rankings Available</h3>
          <p>Connect a league with active rosters or seed demo data to evaluate league strength.</p>
          <button type="button" class="act primary" onclick="global.inSeasonManager.seedDemoData()">🌱 Seed Demo Leagues</button>
        </div>
      `;
    }

    let rowsHtml = '';
    for (const t of pr.teams) {
      const isMe = t.is_my_team;
      const tierColor = t.tier_color || 'accent';

      function renderRoomBadge(pos) {
        const room = t.room_grades?.[pos] || { grade: 'C', percentile: 50 };
        const grade = room.grade;
        let cls = 'grade-c';
        if (grade === 'A') cls = 'grade-a';
        else if (grade === 'B') cls = 'grade-b';
        else if (grade === 'D') cls = 'grade-d';
        return `<span class="room-pill ${cls}" title="${pos} Percentile: ${room.percentile}%">${pos}: ${grade}</span>`;
      }

      rowsHtml += `
        <tr class="pr-row ${isMe ? 'is-my-team-row' : ''}">
          <td class="num"><b>#${t.power_rank}</b></td>
          <td>
            <b>${esc(t.team_name)}</b> ${isMe ? '<span class="you-badge">YOU</span>' : ''}
            <div class="meta" style="font-size:11px">${esc(t.owner_name)}</div>
          </td>
          <td><span class="tier-badge tier-${tierColor}">${esc(t.tier)}</span></td>
          <td style="text-align:center"><b class="record-badge">${t.wins}-${t.losses}</b></td>
          <td class="num">${t.starter_score}</td>
          <td class="num">${t.depth_score}</td>
          <td class="num"><b style="font-size:15px; color:var(--text)">${t.composite_score}</b></td>
          <td class="rooms-col">
            <div class="room-pills-row">
              ${renderRoomBadge('QB')}
              ${renderRoomBadge('RB')}
              ${renderRoomBadge('WR')}
              ${renderRoomBadge('TE')}
            </div>
          </td>
        </tr>
      `;
    }

    // Trade Matchmaker panel
    let tradeMatchesHtml = '';
    if (Array.isArray(pr.trade_matches) && pr.trade_matches.length > 0) {
      tradeMatchesHtml = '<div class="trade-matchmaker-grid">';
      for (const m of pr.trade_matches) {
        tradeMatchesHtml += `
          <div class="trade-match-card">
            <div class="trade-match-header">
              <span class="trade-target-name">🤝 Trade Partner: <b>${esc(m.target_team_name)}</b></span>
              <span class="meta">${esc(m.target_owner)}</span>
            </div>
            <div class="trade-swap-row">
              <span class="give-tag">You Give: <b>${esc(m.my_give_pos)} Depth</b></span>
              <span class="swap-arrow">⇄</span>
              <span class="receive-tag">You Receive: <b>${esc(m.my_receive_pos)} Starter</b></span>
            </div>
            <p class="trade-rationale">${esc(m.rationale)}</p>
          </div>
        `;
      }
      tradeMatchesHtml += '</div>';
    } else {
      tradeMatchesHtml =
        '<div class="empty-state-card">Roster strengths are evenly distributed across current teams.</div>';
    }

    return `
      ${renderSubHeader()}
      <div class="pr-container">
        <div class="pr-header-bar">
          <div>
            <h2 style="margin:0">📈 League Power Rankings & Positional Heatmap</h2>
            <div class="meta" style="margin-top:4px">Evaluates starters, depth stability, and positional room percentiles across all ${pr.total_teams} teams.</div>
          </div>
        </div>

        <div class="panel pr-table-panel">
          <table class="pr-table">
            <thead>
              <tr>
                <th style="width:45px">Rank</th>
                <th>Team & Owner</th>
                <th style="width:110px">Tier</th>
                <th style="width:75px; text-align:center">Record</th>
                <th class="num" style="width:80px">Starters</th>
                <th class="num" style="width:75px">Depth</th>
                <th class="num" style="width:85px">Power</th>
                <th>Positional Grades (vs League Average)</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>

        <div class="trade-matchmaker-section" style="margin-top:20px">
          <h3>🤝 Automated Trade Matchmaker</h3>
          <p class="meta">Identifies win-win trade partners whose surplus matches your team's positional needs.</p>
          ${tradeMatchesHtml}
        </div>
      </div>
    `;
  }

  function renderManagerView() {
    const container = document.getElementById('manager_views_container');
    if (!container) return;

    const v = global.inSeasonState.currentView;
    if (v === 'team') {
      container.innerHTML = renderTeamView();
    } else if (v === 'leagues') {
      container.innerHTML = renderLeaguesView();
    } else if (v === 'news') {
      container.innerHTML = renderNewsView();
    } else if (v === 'waivers') {
      container.innerHTML = renderWaiversView();
    } else if (v === 'rankings') {
      container.innerHTML = renderPowerRankingsView();
    }
  }

  // Event handlers
  global.refreshActiveManagerView = async () => {
    const s = global.inSeasonState;
    const v = s.currentView;

    // Guard duplicate clicks during active news sync or incompatible server
    if (v === 'news' && (s.isNewsSyncing || s.serverIncompatible)) {
      return;
    }

    if (v === 'news') {
      try {
        await global.inSeasonManager.refreshNews(true, true);
      } catch (err) {
        console.warn('[InSeasonManager] News refresh warning:', err);
      }
    } else {
      const syncBtns =
        typeof document !== 'undefined' && typeof document.querySelectorAll === 'function'
          ? Array.from(
              document.querySelectorAll('.manager-sub-header .act.primary, .news-sync-all-btn'),
            )
          : [];
      const origTexts = syncBtns.map((b) => b.textContent);
      for (const btn of syncBtns) {
        btn.disabled = true;
        btn.textContent = '🔄 Syncing...';
      }

      try {
        if (s.activeLeagueId) {
          const syncRes = await global.inSeasonManager.syncLeague(s.activeLeagueId);
          if (syncRes?.ok) {
            await global.inSeasonManager.refreshCurrentView();
          } else {
            const errorMsg = syncRes?.error || 'Unable to sync league';
            if (typeof alert === 'function') {
              alert(`Sync failed: ${errorMsg}`);
            } else {
              console.warn('[InSeasonManager] Active league sync warning:', errorMsg);
            }
          }
        } else {
          await global.inSeasonManager.refreshCurrentView();
        }
      } finally {
        for (let i = 0; i < syncBtns.length; i++) {
          if (syncBtns[i]) {
            syncBtns[i].disabled = false;
            syncBtns[i].textContent = origTexts[i] || '🔄 Sync Now';
          }
        }
      }
    }
  };

  global.syncAllManagerLeagues = async (btn) => {
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '🔄 Refreshing All...';
    }
    try {
      const res = await global.inSeasonManager.syncAllLeagues();
      await global.inSeasonManager.refreshCurrentView();
      if (res?.ok) {
        if ((res.total || 0) === 0) {
          alert('No connected leagues to refresh.');
        }
      } else {
        const failedList = Array.isArray(res?.league_statuses)
          ? res.league_statuses
              .filter((st) => !st.ok)
              .map((st) => `${st.name || st.league_id}: ${st.error || 'Sync failed'}`)
          : [];
        const detail =
          failedList.length > 0
            ? `\n\nFailed:\n- ${failedList.join('\n- ')}`
            : res?.error
              ? `\n\n${res.error}`
              : '';
        alert(`Synced ${res?.synced ?? 0} of ${res?.total ?? 0} leagues.${detail}`);
      }
    } catch (err) {
      alert(`Refresh all error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.syncManagerLeague = async (leagueId, btn) => {
    if (!leagueId) return;
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '🔄 Syncing...';
    }
    try {
      const res = await global.inSeasonManager.syncLeague(leagueId);
      if (res?.ok) {
        await global.inSeasonManager.refreshCurrentView();
      } else {
        alert(`Sync failed: ${res?.error || 'Unable to sync league'}`);
      }
    } catch (err) {
      alert(`Sync error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.setNewsImpactFilter = async (filterKey) => {
    global.inSeasonState.newsFilter = filterKey;
    global.inSeasonState.newsPage = 0;
    await global.inSeasonManager.fetchNews({ impact: filterKey, offset: 0 });
    renderManagerView();
  };

  global.setNewsLeagueFilter = async (leagueId) => {
    global.inSeasonState.newsLeagueFilter = leagueId;
    global.inSeasonState.newsPage = 0;
    await global.inSeasonManager.fetchNews({ leagueId, offset: 0 });
    renderManagerView();
  };

  global.onNewsPageChange = async (newPage) => {
    if (newPage < 0) return;
    const s = global.inSeasonState;
    const pageSize = s.newsPageSize || 20;
    const totalStories = s.newsMeta?.total_items ?? (s.news || []).length;
    const totalPages = Math.max(1, Math.ceil(totalStories / pageSize));
    if (newPage >= totalPages) return;

    s.newsPage = newPage;
    await global.inSeasonManager.fetchNews({ page: newPage, offset: newPage * pageSize });
    renderManagerView();
  };

  global.onToggleNewsAi = async (checked) => {
    await global.inSeasonManager.toggleNewsAi(checked);
    renderManagerView();
  };

  global.confirmExcludedLeagueTeam = async (leagueId) => {
    const sel = document.getElementById(`select_team_${leagueId}`);
    if (!sel?.value) {
      if (typeof alert === 'function') {
        alert('Please select your team from the dropdown first.');
      }
      return;
    }
    const teamId = sel.value;
    const res = await global.inSeasonManager.setLeagueTeam(leagueId, teamId);
    if (res?.ok) {
      renderManagerView();
    } else {
      if (typeof alert === 'function') {
        alert(`Failed to set team: ${res?.error || 'Unknown error'}`);
      }
    }
  };

  // ============================================================================
  // UNIFIED PLAYER DETAILS DOSSIER MODAL
  // ============================================================================

  function renderDossierOverviewTab(d) {
    const p = d.player;
    const m = d.next_matchup;
    const s = d.season_summary || {};

    let matchupHtml = '';
    if (m) {
      const oppStr = `${m.home_away === 'home' ? 'vs' : '@'} ${m.opponent}`;
      const defTierCls = `diff-${m.defensive_rank?.tier || 'neutral'}`;
      const oddsStr = [
        m.spread ? `Spread: <b>${esc(m.spread)}</b>` : null,
        m.over_under ? `O/U: <b>${esc(m.over_under)}</b>` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      matchupHtml = `
        <div class="dossier-card matchup-card">
          <div class="card-header">
            <span class="card-title">🏈 Next Matchup: Week ${m.week} ${oppStr}</span>
            <span class="difficulty-tag ${defTierCls}">${esc(m.defensive_rank?.label || 'Matchup')}</span>
          </div>
          <div class="matchup-body-grid">
            <div class="matchup-stat">
              <span class="lbl">Date & Time</span>
              <b>${esc(m.game_date ? new Date(m.game_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : m.status || 'Upcoming')} · ${esc(m.status || '')}</b>
            </div>
            <div class="matchup-stat">
              <span class="lbl">Venue & Surface</span>
              <b>${esc(m.venue || 'NFL Stadium')} (${esc(m.surface || 'Grass')})</b>
            </div>
            <div class="matchup-stat">
              <span class="lbl">Broadcast</span>
              <b>${esc(m.network || 'National / Local')}</b>
            </div>
            <div class="matchup-stat">
              <span class="lbl">Defensive Points Allowed</span>
              <b>${m.defensive_rank?.points_allowed_avg || 0.0} PPG to ${esc(p.pos)}</b>
            </div>
          </div>
          ${oddsStr ? `<div class="matchup-odds-bar">🎲 ${oddsStr}</div>` : ''}
        </div>
      `;
    } else {
      matchupHtml = `
        <div class="dossier-card" style="padding:16px; text-align:center">
          <span class="meta">No upcoming matchup scheduled or team on bye.</span>
        </div>
      `;
    }

    let keyStatsHtml = '';
    const posUpper = (p.pos || '').toUpperCase();
    if (posUpper === 'QB') {
      const compPct =
        s.pass_att_total > 0 ? Math.round((s.pass_cmp_total / s.pass_att_total) * 100) : 0;
      keyStatsHtml = `
        <div class="kpi-card"><span class="kpi-lbl">Passing Yards</span><span class="kpi-val">${s.pass_yd_total || 0}</span><span class="kpi-sub">${s.pass_td_total || 0} TDs · ${Math.round((s.pass_yd_total || 0) / Math.max(1, s.games_played || 1))} YPG</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Completions</span><span class="kpi-val">${s.pass_cmp_total || 0}/${s.pass_att_total || 0}</span><span class="kpi-sub">${compPct}% Comp Pct</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Rushing</span><span class="kpi-val">${s.rush_yd_total || 0} yds</span><span class="kpi-sub">${s.rush_att_total || 0} att · ${s.rush_td_total || 0} TDs</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Fantasy Output</span><span class="kpi-val">${s.pts_ppr_avg || 0.0}</span><span class="kpi-sub">PPR PPG (${s.pts_ppr_total || 0.0} total)</span></div>
      `;
    } else if (posUpper === 'RB') {
      keyStatsHtml = `
        <div class="kpi-card"><span class="kpi-lbl">Rushing Yards</span><span class="kpi-val">${s.rush_yd_total || 0}</span><span class="kpi-sub">${s.rush_att_total || 0} carries · ${s.rush_td_total || 0} TDs</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Receiving</span><span class="kpi-val">${s.rec_total || 0} rec</span><span class="kpi-sub">${s.rec_tgt_total || 0} tgts · ${s.rec_yd_total || 0} yds</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Snap Share</span><span class="kpi-val">${s.avg_snap_pct || 0.0}%</span><span class="kpi-sub">${s.total_snaps || 0} total snaps</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Fantasy Output</span><span class="kpi-val">${s.pts_ppr_avg || 0.0}</span><span class="kpi-sub">PPR PPG (${s.pts_ppr_total || 0.0} total)</span></div>
      `;
    } else {
      const catchPct = s.rec_tgt_total > 0 ? Math.round((s.rec_total / s.rec_tgt_total) * 100) : 0;
      keyStatsHtml = `
        <div class="kpi-card"><span class="kpi-lbl">Targets & Rec</span><span class="kpi-val">${s.rec_total || 0}/${s.rec_tgt_total || 0}</span><span class="kpi-sub">${catchPct}% Catch Rate</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Receiving Yards</span><span class="kpi-val">${s.rec_yd_total || 0}</span><span class="kpi-sub">${s.rec_td_total || 0} TDs · ${Math.round((s.rec_yd_total || 0) / Math.max(1, s.games_played || 1))} YPG</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Air Yards & YAC</span><span class="kpi-val">${s.rec_air_yd_total || 0}</span><span class="kpi-sub">${s.rec_yac_total || 0} YAC</span></div>
        <div class="kpi-card"><span class="kpi-lbl">Fantasy Output</span><span class="kpi-val">${s.pts_ppr_avg || 0.0}</span><span class="kpi-sub">PPR PPG (${s.pts_ppr_total || 0.0} total)</span></div>
      `;
    }

    const rostered = d.portfolio?.rostered || [];
    const waivers = d.portfolio?.waivers || [];
    const portfolioSummary = `
      <div class="dossier-card">
        <div class="card-header"><span class="card-title">🌐 Portfolio Quick Status</span></div>
        <div style="display:flex; gap:16px; flex-wrap:wrap; font-size:13px">
          <div>🏆 Rostered in: <b>${rostered.length} league${rostered.length === 1 ? '' : 's'}</b> ${rostered.map((r) => `<span class="portfolio-pill owned">${esc(r.league_name)} (${esc(r.slot)})</span>`).join(' ')}</div>
          <div>⚡ Available on Waivers: <b>${waivers.length} league${waivers.length === 1 ? '' : 's'}</b> ${waivers
            .slice(0, 3)
            .map((w) => `<span class="portfolio-pill avail">${esc(w.league_name)}</span>`)
            .join(
              ' ',
            )}${waivers.length > 3 ? `<span class="meta">+${waivers.length - 3} more</span>` : ''}</div>
        </div>
      </div>
    `;

    return `
      ${matchupHtml}
      <div class="dossier-kpi-grid">
        ${keyStatsHtml}
      </div>
      ${
        d.depth_chart?.handcuff_note
          ? `
        <div class="dossier-card handcuff-box">
          <b>💡 Role & Depth Chart Analysis:</b> ${esc(d.depth_chart.handcuff_note)}
        </div>
      `
          : ''
      }
      ${portfolioSummary}
    `;
  }

  function renderDossierLogsTab(d) {
    const p = d.player;
    const logs = d.game_logs || [];
    const s = d.season_summary || {};
    const posUpper = (p.pos || '').toUpperCase();

    if (logs.length === 0) {
      return '<p class="meta" style="padding:20px; text-align:center">No 2026 game logs recorded yet for this player.</p>';
    }

    let tableHeader = '';
    if (posUpper === 'QB') {
      tableHeader = `
        <tr>
          <th>Wk</th>
          <th>Opp</th>
          <th>Result</th>
          <th class="num">Snaps</th>
          <th class="num">Snap %</th>
          <th class="num">Cmp/Att</th>
          <th class="num">Pass Yds</th>
          <th class="num">Pass TD</th>
          <th class="num">INT</th>
          <th class="num">Rating</th>
          <th class="num">Rush Yds</th>
          <th class="num">Rush TD</th>
          <th class="num">PPR Pts</th>
          <th class="num">Rank</th>
        </tr>
      `;
    } else if (posUpper === 'RB') {
      tableHeader = `
        <tr>
          <th>Wk</th>
          <th>Opp</th>
          <th>Result</th>
          <th class="num">Snaps</th>
          <th class="num">Snap %</th>
          <th class="num">Carries</th>
          <th class="num">Rush Yds</th>
          <th class="num">Rush TD</th>
          <th class="num">Targets</th>
          <th class="num">Rec</th>
          <th class="num">Rec Yds</th>
          <th class="num">Rec TD</th>
          <th class="num">PPR Pts</th>
          <th class="num">Rank</th>
        </tr>
      `;
    } else {
      tableHeader = `
        <tr>
          <th>Wk</th>
          <th>Opp</th>
          <th>Result</th>
          <th class="num">Snaps</th>
          <th class="num">Snap %</th>
          <th class="num">Tgts</th>
          <th class="num">Rec</th>
          <th class="num">Rec Yds</th>
          <th class="num">TD</th>
          <th class="num">Air Yds</th>
          <th class="num">YAC</th>
          <th class="num">PPR Pts</th>
          <th class="num">Rank</th>
        </tr>
      `;
    }

    let rowsHtml = '';
    for (const g of logs) {
      const oppStr = `${g.home_away === 'home' ? 'vs' : '@'} ${g.opp || '—'}`;
      const stats = g.stats || {};
      const pRankStr = g.pos_rank != null ? `#${g.pos_rank}` : '—';

      if (posUpper === 'QB') {
        rowsHtml += `
          <tr>
            <td><b>W${g.week}</b></td>
            <td>${esc(oppStr)}</td>
            <td><span class="game-res-${(g.game_result || '')[0] || 't'}">${esc(g.game_result || '—')}</span></td>
            <td class="num">${g.snaps}</td>
            <td class="num"><b>${g.snap_pct}%</b></td>
            <td class="num">${stats.pass_cmp || 0}/${stats.pass_att || 0}</td>
            <td class="num"><b>${stats.pass_yd || 0}</b></td>
            <td class="num">${stats.pass_td || 0}</td>
            <td class="num">${stats.pass_int || 0}</td>
            <td class="num">${stats.pass_rtg != null ? Math.round(stats.pass_rtg) : '—'}</td>
            <td class="num">${stats.rush_yd || 0}</td>
            <td class="num">${stats.rush_td || 0}</td>
            <td class="num"><b style="color:var(--good)">${g.fantasy_pts_ppr}</b></td>
            <td class="num">${esc(pRankStr)}</td>
          </tr>
        `;
      } else if (posUpper === 'RB') {
        rowsHtml += `
          <tr>
            <td><b>W${g.week}</b></td>
            <td>${esc(oppStr)}</td>
            <td><span class="game-res-${(g.game_result || '')[0] || 't'}">${esc(g.game_result || '—')}</span></td>
            <td class="num">${g.snaps}</td>
            <td class="num"><b>${g.snap_pct}%</b></td>
            <td class="num"><b>${stats.rush_att || 0}</b></td>
            <td class="num">${stats.rush_yd || 0}</td>
            <td class="num">${stats.rush_td || 0}</td>
            <td class="num">${stats.rec_tgt || 0}</td>
            <td class="num">${stats.rec || 0}</td>
            <td class="num">${stats.rec_yd || 0}</td>
            <td class="num">${stats.rec_td || 0}</td>
            <td class="num"><b style="color:var(--good)">${g.fantasy_pts_ppr}</b></td>
            <td class="num">${esc(pRankStr)}</td>
          </tr>
        `;
      } else {
        rowsHtml += `
          <tr>
            <td><b>W${g.week}</b></td>
            <td>${esc(oppStr)}</td>
            <td><span class="game-res-${(g.game_result || '')[0] || 't'}">${esc(g.game_result || '—')}</span></td>
            <td class="num">${g.snaps}</td>
            <td class="num"><b>${g.snap_pct}%</b></td>
            <td class="num"><b>${stats.rec_tgt || 0}</b></td>
            <td class="num">${stats.rec || 0}</td>
            <td class="num"><b>${stats.rec_yd || 0}</b></td>
            <td class="num">${stats.rec_td || 0}</td>
            <td class="num">${stats.rec_air_yd || 0}</td>
            <td class="num">${stats.rec_yar || 0}</td>
            <td class="num"><b style="color:var(--good)">${g.fantasy_pts_ppr}</b></td>
            <td class="num">${esc(pRankStr)}</td>
          </tr>
        `;
      }
    }

    let footerHtml = '';
    if (posUpper === 'QB') {
      footerHtml = `
        <tr class="table-totals-row">
          <td colspan="3"><b>Season Totals (${s.games_played || logs.length} Gms)</b></td>
          <td class="num"><b>${s.total_snaps || 0}</b></td>
          <td class="num"><b>${s.avg_snap_pct || 0}% avg</b></td>
          <td class="num"><b>${s.pass_cmp_total || 0}/${s.pass_att_total || 0}</b></td>
          <td class="num"><b>${s.pass_yd_total || 0}</b></td>
          <td class="num"><b>${s.pass_td_total || 0}</b></td>
          <td class="num">—</td>
          <td class="num">—</td>
          <td class="num"><b>${s.rush_yd_total || 0}</b></td>
          <td class="num"><b>${s.rush_td_total || 0}</b></td>
          <td class="num"><b style="color:var(--good)">${s.pts_ppr_total || 0}</b></td>
          <td class="num">—</td>
        </tr>
      `;
    } else if (posUpper === 'RB') {
      footerHtml = `
        <tr class="table-totals-row">
          <td colspan="3"><b>Season Totals (${s.games_played || logs.length} Gms)</b></td>
          <td class="num"><b>${s.total_snaps || 0}</b></td>
          <td class="num"><b>${s.avg_snap_pct || 0}% avg</b></td>
          <td class="num"><b>${s.rush_att_total || 0}</b></td>
          <td class="num"><b>${s.rush_yd_total || 0}</b></td>
          <td class="num"><b>${s.rush_td_total || 0}</b></td>
          <td class="num"><b>${s.rec_tgt_total || 0}</b></td>
          <td class="num"><b>${s.rec_total || 0}</b></td>
          <td class="num"><b>${s.rec_yd_total || 0}</b></td>
          <td class="num"><b>${s.rec_td_total || 0}</b></td>
          <td class="num"><b style="color:var(--good)">${s.pts_ppr_total || 0}</b></td>
          <td class="num">—</td>
        </tr>
      `;
    } else {
      footerHtml = `
        <tr class="table-totals-row">
          <td colspan="3"><b>Season Totals (${s.games_played || logs.length} Gms)</b></td>
          <td class="num"><b>${s.total_snaps || 0}</b></td>
          <td class="num"><b>${s.avg_snap_pct || 0}% avg</b></td>
          <td class="num"><b>${s.rec_tgt_total || 0}</b></td>
          <td class="num"><b>${s.rec_total || 0}</b></td>
          <td class="num"><b>${s.rec_yd_total || 0}</b></td>
          <td class="num"><b>${s.rec_td_total || 0}</b></td>
          <td class="num"><b>${s.rec_air_yd_total || 0}</b></td>
          <td class="num"><b>${s.rec_yac_total || 0}</b></td>
          <td class="num"><b style="color:var(--good)">${s.pts_ppr_total || 0}</b></td>
          <td class="num">—</td>
        </tr>
      `;
    }

    return `
      <div class="dossier-table-wrap">
        <table class="dossier-table">
          <thead>${tableHeader}</thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>${footerHtml}</tfoot>
        </table>
      </div>
    `;
  }

  function renderDossierDepthTab(d) {
    const depth = d.depth_chart || {};
    const players = depth.players || [];
    const team = depth.team || 'FA';
    const pos = depth.pos || 'FLEX';

    let listHtml = '';
    for (const pl of players) {
      const isMe = pl.rank === depth.my_rank && pl.name === d.player.name;
      const injHtml = pl.injury ? getInjuryBadge(pl.injury) : '';
      listHtml += `
        <div class="depth-player-card ${isMe ? 'is-target-player' : ''}">
          <span class="depth-badge ${pl.rank === 1 ? 'rank-1' : ''}">#${pl.rank}</span>
          <div class="depth-info">
            <div class="depth-name-row">
              <span class="player-name-link" onclick="global.openPlayerModal('${escJs(pl.name)}')"><b>${esc(pl.name)}</b></span>
              ${injHtml}
              ${isMe ? '<span class="target-tag">Current Player</span>' : ''}
            </div>
            <div class="depth-meta">
              ${esc(pl.role || 'Depth')} · ${pl.snaps || 0} snaps (${pl.snap_pct || 0}% share)
            </div>
          </div>
          <button type="button" class="small" onclick="global.openPlayerModal('${escJs(pl.name)}')">View</button>
        </div>
      `;
    }

    return `
      <div class="dossier-card">
        <div class="card-header">
          <span class="card-title">🏈 ${esc(team)} Official ${esc(pos)} Depth Chart</span>
        </div>
        <div class="depth-players-list">
          ${listHtml || '<p class="meta">No depth chart information available for this team room.</p>'}
        </div>
      </div>
      ${
        depth.handcuff_note
          ? `
        <div class="dossier-card handcuff-box" style="margin-top:14px">
          <b>💡 Handcuff & Contingency Note:</b> ${esc(depth.handcuff_note)}
        </div>
      `
          : ''
      }
    `;
  }

  function renderDossierScheduleTab(d) {
    const sched = d.schedule || [];
    if (sched.length === 0) {
      return '<p class="meta" style="padding:20px; text-align:center">No 18-week schedule data loaded.</p>';
    }

    let cardsHtml = '';
    for (const g of sched) {
      const isBye = g.opponent === 'BYE';
      const isFinal = Boolean(g.is_final);
      const oppStr = isBye ? 'BYE WEEK' : `${g.home_away === 'home' ? 'vs' : '@'} ${g.opponent}`;

      let statusLine = '';
      if (isBye) {
        statusLine = '<span class="status-bye">Open Week</span>';
      } else if (isFinal) {
        const resChar = (g.result || '')[0];
        statusLine = `<span class="game-res-${resChar || 't'}"><b>${esc(g.result || 'Final')}</b></span>`;
      } else {
        statusLine = `<span class="status-upcoming">${esc(g.status || 'Upcoming')}</span>`;
      }

      cardsHtml += `
        <div class="schedule-grid-item ${isBye ? 'sched-bye' : ''} ${isFinal ? 'sched-final' : ''}">
          <div class="sched-wk">W${g.week}</div>
          <div class="sched-opp">${esc(oppStr)}</div>
          <div class="sched-status">${statusLine}</div>
          ${g.spread ? `<div class="sched-odds">${esc(g.spread)}</div>` : ''}
        </div>
      `;
    }

    return `
      <div class="dossier-card">
        <div class="card-header"><span class="card-title">🗓️ 2026 Regular Season Schedule (18 Weeks)</span></div>
        <div class="schedule-grid">
          ${cardsHtml}
        </div>
      </div>
    `;
  }

  function renderDossierPortfolioTab(d) {
    const port = d.portfolio || {};
    const rostered = port.rostered || [];
    const waivers = port.waivers || [];
    const opponents = port.opponent_owned || [];

    let rosteredHtml = '';
    if (rostered.length > 0) {
      rosteredHtml = `
        <table class="dossier-table" style="margin-top:8px">
          <thead><tr><th>League</th><th>Platform</th><th>Format</th><th>Slot</th><th>Record</th></tr></thead>
          <tbody>
            ${rostered
              .map(
                (r) => `
              <tr>
                <td><b>${esc(r.league_name)}</b></td>
                <td><span class="platform-badge ${esc(r.platform)}">${esc(r.platform.toUpperCase())}</span></td>
                <td><span class="format-badge">${esc(r.format)}</span></td>
                <td><span class="slot-badge">${esc(r.slot)}</span></td>
                <td class="num">${esc(r.record)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      `;
    } else {
      rosteredHtml =
        '<p class="meta" style="padding:10px 0">Not currently rostered on any of your fantasy squads.</p>';
    }

    let waiversHtml = '';
    if (waivers.length > 0) {
      waiversHtml = `
        <table class="dossier-table" style="margin-top:8px">
          <thead><tr><th>League</th><th>Platform</th><th>Format</th><th>Status</th></tr></thead>
          <tbody>
            ${waivers
              .map(
                (w) => `
              <tr>
                <td><b>${esc(w.league_name)}</b></td>
                <td><span class="platform-badge ${esc(w.platform)}">${esc(w.platform.toUpperCase())}</span></td>
                <td><span class="format-badge">${esc(w.format)}</span></td>
                <td><span class="portfolio-pill avail">⚡ Free Agent</span></td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      `;
    } else {
      waiversHtml =
        '<p class="meta" style="padding:10px 0">Not available on waivers in any leagues (all rostered).</p>';
    }

    let opponentHtml = '';
    if (opponents.length > 0) {
      opponentHtml = `
        <table class="dossier-table" style="margin-top:8px">
          <thead><tr><th>League</th><th>Platform</th><th>Format</th><th>Manager / Owner</th><th>Team</th></tr></thead>
          <tbody>
            ${opponents
              .map(
                (o) => `
              <tr>
                <td><b>${esc(o.league_name)}</b></td>
                <td><span class="platform-badge ${esc(o.platform)}">${esc(o.platform.toUpperCase())}</span></td>
                <td><span class="format-badge">${esc(o.format)}</span></td>
                <td><b>${esc(o.owner || 'Opponent')}</b></td>
                <td>${esc(o.team_name || '—')}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      `;
    } else {
      opponentHtml =
        '<p class="meta" style="padding:10px 0">No opponents roster this player across your synced leagues.</p>';
    }

    return `
      ${port.identity_ambiguous ? '<div class="news-banner news-warning-banner">Multiple owned players share this name. Roster and waiver status is withheld until the identity is resolved.</div>' : ''}
      <div class="dossier-card">
        <div class="card-header"><span class="card-title">🏆 Rostered on My Teams (${rostered.length})</span></div>
        ${rosteredHtml}
      </div>

      <div class="dossier-card" style="margin-top:14px">
        <div class="card-header"><span class="card-title">⚡ Available on Free Agency & Waivers (${waivers.length})</span></div>
        ${waiversHtml}
      </div>

      <div class="dossier-card" style="margin-top:14px">
        <div class="card-header"><span class="card-title">🛡️ Opponent Rostered (${opponents.length})</span></div>
        ${opponentHtml}
      </div>
    `;
  }

  function renderDossierNewsTab(d) {
    const news = d.news || [];
    const links = d.links || {};
    const s = global.inSeasonState;

    // Portfolio ownership indicator
    const isOwned = Array.isArray(d.portfolio?.rostered) && d.portfolio.rostered.length > 0;
    let ownershipHtml = '';
    if (isOwned) {
      ownershipHtml = `
        <div class="dossier-ownership-banner owned">
          <span class="ownership-title">🛡️ Rostered in Your Portfolio:</span>
          <div class="dossier-league-chips">
            ${d.portfolio.rostered
              .map(
                (r) =>
                  `<span class="dossier-chip owned">${esc(r.league_name)} [${esc(r.slot || 'Roster')}]</span>`,
              )
              .join('')}
          </div>
        </div>
      `;
    } else {
      ownershipHtml = `
        <div class="dossier-ownership-banner unowned">
          <span class="dossier-chip unowned">Free Agent / Unowned in Monitored Leagues</span>
          <span class="meta" style="margin-left:8px">This player is not on your current active roster in any connected league.</span>
        </div>
      `;
    }

    // Optional Localhost AI Summary
    let aiSummarySectionHtml = '';
    if (s.newsAiEnabled) {
      if (d.ai_summary) {
        const sum = d.ai_summary;
        const modelName = sum.model || s.newsAiModel || 'qwen3:1.7b';
        if (sum.status === 'unavailable' || sum.status === 'error' || sum.error) {
          aiSummarySectionHtml = `
            <div class="dossier-card ai-summary-card">
              <div class="card-header"><span class="card-title">🤖 Local AI Intelligence (${esc(modelName)})</span></div>
              <div class="ai-status-note warn">⚠️ Local AI summary unavailable (${esc(sum.error || 'local model offline or timed out')}). Raw matched feed reports are shown below.</div>
            </div>
          `;
        } else if (
          sum.status === 'insufficient' ||
          sum.status === 'no_news' ||
          (!sum.pros?.length && !sum.cons?.length)
        ) {
          aiSummarySectionHtml = `
            <div class="dossier-card ai-summary-card">
              <div class="card-header"><span class="card-title">🤖 Local AI Intelligence (${esc(modelName)})</span></div>
              <div class="ai-status-note info">ℹ️ Insufficient feed evidence in available public excerpts to derive positive/negative fantasy outlook points.</div>
            </div>
          `;
        } else {
          const prosHtml = (sum.pros || [])
            .map((p) => {
              const citeBadges = (p.article_ids || [])
                .map(
                  (id) =>
                    `<a href="#dossier-story-${esc(id)}" class="ai-citation-badge" title="Jump to feed story #${esc(id)}">[Story #${esc(id)}]</a>`,
                )
                .join(' ');
              return `<li class="ai-point pro-point"><span class="point-bullet">+</span> <span class="point-text">${esc(p.text)}</span> ${citeBadges}</li>`;
            })
            .join('');

          const consHtml = (sum.cons || [])
            .map((c) => {
              const citeBadges = (c.article_ids || [])
                .map(
                  (id) =>
                    `<a href="#dossier-story-${esc(id)}" class="ai-citation-badge" title="Jump to feed story #${esc(id)}">[Story #${esc(id)}]</a>`,
                )
                .join(' ');
              return `<li class="ai-point con-point"><span class="point-bullet">-</span> <span class="point-text">${esc(c.text)}</span> ${citeBadges}</li>`;
            })
            .join('');

          aiSummarySectionHtml = `
            <div class="dossier-card ai-summary-card">
              <div class="card-header">
                <span class="card-title">🤖 Local AI Intelligence (${esc(modelName)})</span>
                <span class="ai-badge-local">Localhost Only</span>
              </div>
              <p class="meta" style="margin:4px 0 10px 0; font-size:11px">Generated from public RSS excerpts only. Every point cites underlying feed stories.</p>
              <div class="ai-pros-cons-grid">
                <div class="ai-col pros-col">
                  <h5 class="ai-col-title">🟢 Positives & Opportunities</h5>
                  <ul class="ai-points-list">${prosHtml || '<li class="meta">No clear positives noted in recent excerpts.</li>'}</ul>
                </div>
                <div class="ai-col cons-col">
                  <h5 class="ai-col-title">🔴 Concerns & Risks</h5>
                  <ul class="ai-points-list">${consHtml || '<li class="meta">No clear concerns noted in recent excerpts.</li>'}</ul>
                </div>
              </div>
            </div>
          `;
        }
      } else if (d.ai_summary_loading) {
        aiSummarySectionHtml = `
          <div class="dossier-card ai-summary-card">
            <div class="card-header"><span class="card-title">🤖 Local AI Intelligence</span></div>
            <div class="ai-loading-indicator">
              <div class="dossier-spinner" style="width:20px; height:20px; border-width:2px; margin-bottom:6px"></div>
              <span>Analyzing recent feed excerpts with localhost model (qwen3:1.7b)...</span>
            </div>
          </div>
        `;
      }
    } else {
      aiSummarySectionHtml = `
        <div class="dossier-card ai-optin-hint-card">
          <div class="ai-optin-content">
            <span class="hint-icon">🤖</span>
            <div class="hint-text">
              <b>Localhost AI Summaries are Off:</b> You can opt-in on the News tab to generate cited pros/cons using a localhost Ollama model (qwen3:1.7b).
            </div>
          </div>
        </div>
      `;
    }

    // Verified News Reports
    let newsHtml = '';
    if (news.length > 0) {
      for (const n of news) {
        let sourceLink = `<b>${esc(n.source || 'Publisher')}</b>`;
        if (isSafeUrl(n.source_url)) {
          sourceLink = `<a href="${esc(n.source_url)}" target="_blank" rel="noopener noreferrer" class="news-source-link"><b>${esc(n.source || 'Publisher')}</b> ↗</a>`;
        }
        let timeStr = 'Recent';
        if (n.timestamp) {
          try {
            timeStr = new Date(n.timestamp).toLocaleDateString([], {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            });
          } catch {}
        }

        let storyLeaguesHtml = '';
        if (Array.isArray(n.leagues) && n.leagues.length > 0) {
          storyLeaguesHtml = '<div class="dossier-story-leagues" style="margin-top:4px">';
          for (const lg of n.leagues) {
            storyLeaguesHtml += `<span class="news-league-chip">${esc(lg.name)}${lg.slot ? ` [${esc(lg.slot)}]` : ''}</span>`;
          }
          storyLeaguesHtml += '</div>';
        }

        let originBadgeHtml = '';
        const origin = n.origin || (n.is_demo ? 'demo' : 'feed');
        if (origin === 'demo') {
          originBadgeHtml =
            ' <span class="news-origin-badge demo-badge" title="Synthetic sample news from seeded demo data">🧪 Demo News</span>';
        } else if (origin === 'legacy') {
          originBadgeHtml =
            ' <span class="news-origin-badge legacy-badge" title="Unverified legacy news entry">⚠️ Legacy / Unverified</span>';
        }

        newsHtml += `
          <div class="player-news-item" id="dossier-story-${esc(n.id || '')}">
            <div class="news-item-time">${n.id ? `<span class="story-id-tag">[Story #${esc(n.id)}]</span> · ` : ''}${esc(timeStr)} · Source: ${sourceLink}${originBadgeHtml}</div>
            <div class="news-item-headline"><b>${esc(n.headline)}</b></div>
            <div class="news-item-body">${esc(n.body || '')}</div>
            ${storyLeaguesHtml}
          </div>
        `;
      }
    } else {
      newsHtml =
        '<p class="meta" style="padding:12px 0">No recent feed headlines matched for this player in available public RSS feeds. Coverage is best-effort from free public NFL RSS feeds.</p>';
    }

    return `
      ${ownershipHtml}
      ${aiSummarySectionHtml}

      <div class="dossier-card">
        <div class="card-header"><span class="card-title">🔗 External Profiles & Research Links</span></div>
        <div class="links" style="margin-top:8px; display:flex; gap:10px; flex-wrap:wrap">
          ${links.espn ? `<a target="_blank" rel="noopener noreferrer" href="${esc(links.espn)}">🏈 ESPN Player Profile</a>` : ''}
          ${links.sleeper ? `<a target="_blank" rel="noopener noreferrer" href="${esc(links.sleeper)}">⚡ Sleeper Profile</a>` : ''}
          ${links.fantasypros ? `<a target="_blank" rel="noopener noreferrer" href="${esc(links.fantasypros)}">📊 FantasyPros Profile</a>` : ''}
          ${links.pfr ? `<a target="_blank" rel="noopener noreferrer" href="${esc(links.pfr)}">📖 Pro-Football-Reference</a>` : ''}
          ${links.news ? `<a target="_blank" rel="noopener noreferrer" href="${esc(links.news)}">🔎 Google News Search</a>` : ''}
        </div>
      </div>

      <div class="dossier-card" style="margin-top:14px">
        <div class="card-header"><span class="card-title">📰 Matched RSS News Reports (${news.length})</span></div>
        <div style="max-height:50vh; overflow-y:auto; padding:10px 0">
          ${newsHtml}
        </div>
      </div>
    `;
  }

  function renderPlayerDossierModal() {
    const modal = document.getElementById('playerModalbox');
    const overlay = document.getElementById('playerOverlay');
    if (!modal || !overlay) return;
    if (currentModalKind !== 'dossier') return;

    const d = global.inSeasonState.activePlayerDetails;
    if (!d?.player) return;

    const p = d.player;
    const activeTab = global.inSeasonState.activePlayerModalTab || 'overview';

    const normName = global.inSeasonManager.normalizePlayerName(p.name);
    const isWatchlisted = Boolean(
      p.is_watchlisted || global.inSeasonState.watchlist[normName] !== undefined,
    );

    const posClass = ['qb', 'rb', 'wr', 'te', 'dst', 'k'].includes(p.pos.toLowerCase())
      ? p.pos.toLowerCase()
      : 'flex';

    let headerInj = '';
    if (p.injury) {
      headerInj = getInjuryBadge(p.injury);
    }

    const rankBadges = [];
    if (p.ranks?.dynSF)
      rankBadges.push(`<span class="dossier-pill">Dyn SF <b>#${p.ranks.dynSF}</b></span>`);
    if (p.ranks?.dyn1QB)
      rankBadges.push(`<span class="dossier-pill">Dyn 1QB <b>#${p.ranks.dyn1QB}</b></span>`);
    if (p.ranks?.red_ppr)
      rankBadges.push(`<span class="dossier-pill">Redraft PPR <b>#${p.ranks.red_ppr}</b></span>`);
    if (p.ranks?.red_half)
      rankBadges.push(`<span class="dossier-pill">Half PPR <b>#${p.ranks.red_half}</b></span>`);
    if (p.ranks?.red_std)
      rankBadges.push(`<span class="dossier-pill">Standard <b>#${p.ranks.red_std}</b></span>`);
    if (p.ranks?.boris)
      rankBadges.push(`<span class="dossier-pill">Boris <b>${p.ranks.boris}</b></span>`);

    const subInfo = [
      p.team && p.team !== 'FA' ? `<b>${esc(p.team)}</b>` : 'Free Agent',
      p.bye ? `Bye Wk ${p.bye}` : null,
      p.age ? `${p.age} yrs old` : null,
      p.exp != null ? (p.exp === 0 ? 'Rookie' : `${p.exp} yrs exp`) : p.rookie ? 'Rookie' : null,
      p.college ? esc(p.college) : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const headshotHtml = p.headshot_url
      ? `<img src="${esc(p.headshot_url)}" class="dossier-avatar" onerror="this.style.display='none'; if (this.nextElementSibling) this.nextElementSibling.style.display='flex';" alt="${esc(p.name)}" /><div class="dossier-avatar-placeholder" style="display:none">${esc(p.pos)}</div>`
      : `<div class="dossier-avatar-placeholder">${esc(p.pos)}</div>`;

    const logsCount = d.game_logs?.length || 0;
    const rosteredCount = d.portfolio?.rostered?.length || 0;
    const newsCount = d.news?.length || 0;

    const tabNavHtml = `
      <div class="dossier-nav-tabs">
        <button type="button" class="dossier-tab-btn ${activeTab === 'overview' ? 'active' : ''}" onclick="global.setPlayerModalTab('overview')">
          📊 Overview & Matchup
        </button>
        <button type="button" class="dossier-tab-btn ${activeTab === 'logs' ? 'active' : ''}" onclick="global.setPlayerModalTab('logs')">
          📈 2026 Game Logs (${logsCount})
        </button>
        <button type="button" class="dossier-tab-btn ${activeTab === 'depth' ? 'active' : ''}" onclick="global.setPlayerModalTab('depth')">
          📋 Depth Chart & Room
        </button>
        <button type="button" class="dossier-tab-btn ${activeTab === 'schedule' ? 'active' : ''}" onclick="global.setPlayerModalTab('schedule')">
          🗓️ Full Schedule
        </button>
        <button type="button" class="dossier-tab-btn ${activeTab === 'portfolio' ? 'active' : ''}" onclick="global.setPlayerModalTab('portfolio')">
          🌐 My Leagues (${rosteredCount} owned)
        </button>
        <button type="button" class="dossier-tab-btn ${activeTab === 'news' ? 'active' : ''}" onclick="global.setPlayerModalTab('news')">
          📰 News & Links (${newsCount})
        </button>
      </div>
    `;

    let contentHtml = '';
    if (activeTab === 'overview') {
      contentHtml = renderDossierOverviewTab(d);
    } else if (activeTab === 'logs') {
      contentHtml = renderDossierLogsTab(d);
    } else if (activeTab === 'depth') {
      contentHtml = renderDossierDepthTab(d);
    } else if (activeTab === 'schedule') {
      contentHtml = renderDossierScheduleTab(d);
    } else if (activeTab === 'portfolio') {
      contentHtml = renderDossierPortfolioTab(d);
    } else if (activeTab === 'news') {
      contentHtml = renderDossierNewsTab(d);
    }

    modal.className = 'modal player-dossier-modal';
    modal.innerHTML = `
      <div class="dossier-header">
        <div class="dossier-header-main">
          ${headshotHtml}
          <div class="dossier-title-col">
            <div class="dossier-name-row">
              <span class="pos-tag pos-${posClass}">${esc(p.pos)}</span>
              <span class="dossier-player-name">${esc(p.name)}</span>
              ${headerInj}
            </div>
            <div class="dossier-meta-row">${subInfo}</div>
            <div class="dossier-ranks-row">${rankBadges.join('')}</div>
          </div>
        </div>
        <div class="dossier-actions-col">
          <button type="button" class="act small ${isWatchlisted ? 'primary' : ''}" onclick="global.toggleDossierWatchlist('${escJs(p.name)}')" title="Toggle Watchlist">
            ${isWatchlisted ? '★ Watchlisted' : '☆ Add to Watchlist'}
          </button>
          <button type="button" class="act small" onclick="global.openWaiverNoteModal('${escJs(p.name)}')" title="Edit Scouting Note">
            📝 Notes
          </button>
          <button class="close dossier-close-btn" onclick="global.closePlayerModal()">×</button>
        </div>
      </div>
      ${tabNavHtml}
      <div class="dossier-body">
        ${contentHtml}
      </div>
    `;
  }

  let modalSessionId = 0;
  let currentModalKind = null;
  let currentModalPlayer = null;

  global.openPlayerModal = async (playerName, initialTab = 'overview') => {
    const sessionId = ++modalSessionId;
    currentModalKind = 'dossier';
    currentModalPlayer = playerName;
    if (typeof global._bumpAiSummaryEpoch === 'function') global._bumpAiSummaryEpoch();

    global.inSeasonState.activePlayerModalTab = initialTab || 'overview';
    if (global.inSeasonState.activePlayerDetails) {
      global.inSeasonState.activePlayerDetails.ai_summary_loading = false;
      global.inSeasonState.activePlayerDetails = null;
    }

    try {
      if (typeof global.inSeasonManager?.ensureManagerStyles === 'function') {
        await global.inSeasonManager.ensureManagerStyles();
      }
    } catch (err) {
      if (
        sessionId !== modalSessionId ||
        currentModalKind !== 'dossier' ||
        currentModalPlayer !== playerName
      ) {
        return;
      }
      if (typeof alert === 'function') {
        alert('Failed to load manager styles. Dossier cannot be displayed.');
      } else {
        console.error('[InSeasonManager] Stylesheet load failure for dossier:', err);
      }
      return;
    }

    if (
      sessionId !== modalSessionId ||
      currentModalKind !== 'dossier' ||
      currentModalPlayer !== playerName
    ) {
      return;
    }

    const modal = document.getElementById('playerModalbox');
    const overlay = document.getElementById('playerOverlay');
    if (!modal || !overlay) return;
    modal.className = 'modal player-dossier-modal';
    modal.innerHTML = `
      <div class="dossier-loading">
        <div class="dossier-spinner"></div>
        <div>Loading intelligence dossier for <b>${esc(playerName)}</b>...</div>
      </div>
    `;
    overlay.style.display = 'flex';
    overlay.classList.add('show');

    if (typeof global.inSeasonManager?.migrateWatchlistNotes === 'function') {
      global.inSeasonManager.migrateWatchlistNotes([playerName]);
    }

    const initialCacheGen = global.inSeasonManager.getDetailsCacheGeneration();
    let details = await global.inSeasonManager.fetchPlayerDetails(playerName);

    if (
      sessionId !== modalSessionId ||
      currentModalKind !== 'dossier' ||
      currentModalPlayer !== playerName
    ) {
      return;
    }

    const currentCacheGen = global.inSeasonManager.getDetailsCacheGeneration();
    if (currentCacheGen !== initialCacheGen) {
      details = null;
    }

    const reqNorm = global.inSeasonManager.normalizePlayerName(playerName);
    const detailsNorm = global.inSeasonManager.normalizePlayerName(details?.player?.name);
    if (!details?.player || detailsNorm !== reqNorm) {
      modal.innerHTML = `
        <div class="dossier-header">
          <h3>🏈 ${esc(playerName)}</h3>
          <button type="button" class="close dossier-close-btn" onclick="global.closePlayerModal()">×</button>
        </div>
        <div style="padding:20px">
          <p class="meta">No extended dossier data found for this player.</p>
          <div class="links" style="margin-top:10px">
            <a target="_blank" href="https://news.google.com/search?q=${encodeURIComponent(playerName)}+fantasy">🔎 Google News</a>
            <a target="_blank" href="https://www.espn.com/search/_/q/${encodeURIComponent(playerName)}">ESPN</a>
          </div>
        </div>
      `;
      return;
    }

    global.inSeasonState.activePlayerDetails = details;
    renderPlayerDossierModal();
    if ((initialTab || 'overview') === 'news' && global.inSeasonState.newsAiEnabled) {
      global.loadPlayerNewsSummary(playerName);
    }
  };

  global.closePlayerModal = () => {
    ++modalSessionId;
    currentModalKind = null;
    currentModalPlayer = null;
    if (typeof global._bumpAiSummaryEpoch === 'function') global._bumpAiSummaryEpoch();
    if (global.inSeasonState.activePlayerDetails) {
      global.inSeasonState.activePlayerDetails.ai_summary_loading = false;
      global.inSeasonState.activePlayerDetails = null;
    }
    const overlay = document.getElementById('playerOverlay');
    if (overlay) {
      overlay.style.display = 'none';
      overlay.classList.remove('show');
    }
  };

  global.setPlayerModalTab = (tabKey) => {
    if (currentModalKind !== 'dossier') return;
    global.inSeasonState.activePlayerModalTab = tabKey;
    renderPlayerDossierModal();
    if (tabKey === 'news' && global.inSeasonState.newsAiEnabled) {
      const p = global.inSeasonState.activePlayerDetails?.player;
      if (p?.name) {
        global.loadPlayerNewsSummary(p.name);
      }
    }
  };

  let aiSummaryRequestId = 0;
  global._bumpAiSummaryEpoch = () => {
    aiSummaryRequestId++;
  };

  global.loadPlayerNewsSummary = async (playerName) => {
    const s = global.inSeasonState;
    if (!s.newsAiEnabled) return;
    const d = s.activePlayerDetails;
    if (currentModalKind !== 'dossier') return;
    const normPlayer = global.inSeasonManager.normalizePlayerName(playerName);
    if (!d?.player || global.inSeasonManager.normalizePlayerName(d.player.name) !== normPlayer)
      return;
    if (d.ai_summary || d.ai_summary_loading) return;

    aiSummaryRequestId++;
    const currentRequestId = aiSummaryRequestId;
    const targetDetails = d;
    const targetSessionId = modalSessionId;
    targetDetails._aiSummaryRequestId = currentRequestId;

    d.ai_summary_loading = true;
    renderPlayerDossierModal();

    try {
      const summary = await global.inSeasonManager.fetchPlayerNewsSummary(playerName);
      if (
        !s.newsAiEnabled ||
        currentRequestId !== aiSummaryRequestId ||
        modalSessionId !== targetSessionId ||
        currentModalKind !== 'dossier' ||
        s.activePlayerDetails !== targetDetails ||
        !targetDetails?.player ||
        global.inSeasonManager.normalizePlayerName(targetDetails.player.name) !== normPlayer
      ) {
        if (targetDetails._aiSummaryRequestId === currentRequestId) {
          targetDetails.ai_summary_loading = false;
        }
        return;
      }

      targetDetails.ai_summary = summary || { status: 'unavailable', error: 'No summary returned' };
      targetDetails.ai_summary_loading = false;
      if (s.activePlayerModalTab === 'news') {
        renderPlayerDossierModal();
      }
    } catch (err) {
      if (
        !s.newsAiEnabled ||
        currentRequestId !== aiSummaryRequestId ||
        modalSessionId !== targetSessionId ||
        currentModalKind !== 'dossier' ||
        s.activePlayerDetails !== targetDetails ||
        !targetDetails?.player ||
        global.inSeasonManager.normalizePlayerName(targetDetails.player.name) !== normPlayer
      ) {
        if (targetDetails._aiSummaryRequestId === currentRequestId) {
          targetDetails.ai_summary_loading = false;
        }
        return;
      }
      targetDetails.ai_summary = { status: 'unavailable', error: err.message };
      targetDetails.ai_summary_loading = false;
      if (s.activePlayerModalTab === 'news') {
        renderPlayerDossierModal();
      }
    }
  };

  global.toggleDossierWatchlist = async (playerName) => {
    const sessionId = modalSessionId;
    const targetKind = currentModalKind;
    const targetPlayer = currentModalPlayer;
    const normKey = global.inSeasonManager.normalizePlayerName(playerName);

    const togglePromise = global.inSeasonManager.toggleWatchlist(playerName);

    const isNow = Boolean(global.inSeasonState.watchlist?.[normKey] !== undefined);
    if (
      sessionId === modalSessionId &&
      targetKind === currentModalKind &&
      targetPlayer === currentModalPlayer &&
      global.inSeasonState.activePlayerDetails?.player
    ) {
      global.inSeasonState.activePlayerDetails.player.is_watchlisted = isNow;
      renderPlayerDossierModal();
    }

    const res = await togglePromise;

    if (
      sessionId === modalSessionId &&
      targetKind === currentModalKind &&
      targetPlayer === currentModalPlayer &&
      global.inSeasonState.activePlayerDetails?.player
    ) {
      const finalIs = Boolean(global.inSeasonState.watchlist?.[normKey] !== undefined);
      global.inSeasonState.activePlayerDetails.player.is_watchlisted = finalIs;
      renderPlayerDossierModal();
    }
    return res;
  };

  global.openPlayerNewsModal = (playerName) => {
    return global.openPlayerModal(playerName, 'news');
  };

  global.deleteManagerLeague = async (leagueId) => {
    if (!confirm('Are you sure you want to remove this league and its cached rosters?')) return;
    const res = await fetch('/api/manager/leagues/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: leagueId }),
    });
    if (res.ok) {
      if (typeof global.inSeasonManager?.invalidatePlayerDetailsCache === 'function') {
        global.inSeasonManager.invalidatePlayerDetailsCache();
      }
      if (global.inSeasonState?.powerRankingsByLeague) {
        delete global.inSeasonState.powerRankingsByLeague[leagueId];
      }
      await global.inSeasonManager.fetchLeagues();
      renderManagerView();
    }
  };

  global.discoverSleeperLeagues = async () => {
    const input = document.getElementById('sleeper_import_username');
    const container = document.getElementById('sleeper_discovered_container');
    if (!input || !container) return;
    const username = input.value.trim();
    if (!username) return alert('Please enter a Sleeper username');

    container.innerHTML = '<p class="meta">Searching Sleeper...</p>';
    try {
      const res = await fetch('/api/manager/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discover: true, username: username }),
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.leagues)) {
        if (data.leagues.length === 0) {
          container.innerHTML = '<p class="meta">No active NFL leagues found for this user.</p>';
          return;
        }
        let listHtml = '<div class="discovered-leagues-list">';
        for (const lg of data.leagues) {
          listHtml += `
            <div class="discovered-league-row">
              <div>
                <b>${esc(lg.name)}</b>
                <div class="meta">${esc(lg.teams)} Teams · ${esc(lg.season)}</div>
              </div>
              <button type="button" class="act primary small" onclick="global.importDiscoveredSleeperLeague('${escJs(lg.remote_id)}', '${escJs(username)}', this)">Import</button>
            </div>
          `;
        }
        listHtml += '</div>';
        container.innerHTML = listHtml;
      } else {
        container.innerHTML = `<p class="meta" style="color:var(--bad)">Error: ${esc(data.error || 'User not found')}</p>`;
      }
    } catch (err) {
      container.innerHTML = `<p class="meta" style="color:var(--bad)">Network error: ${esc(err.message)}</p>`;
    }
  };

  global.importDiscoveredSleeperLeague = async (remoteId, username, btn) => {
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Importing...';
    }
    try {
      const res = await fetch('/api/manager/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'sleeper',
          remote_league_id: remoteId,
          username: username,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        if (typeof global.inSeasonManager?.invalidatePlayerDetailsCache === 'function') {
          global.inSeasonManager.invalidatePlayerDetailsCache();
        }
        alert(`Imported ${data.name}!`);
        await global.inSeasonManager.fetchLeagues();
        global.inSeasonManager.selectLeague(data.league_id);
        global.inSeasonManager.setView('team');
      } else {
        alert(`Import failed: ${data.error || 'Unknown error'}`);
      }
    } catch (err) {
      alert(`Import error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.syncDirectSleeperLeague = async (btn) => {
    const input = document.getElementById('sleeper_import_league_id');
    const rawVal = input ? input.value.trim() : '';
    if (!rawVal) return alert('Please enter a Sleeper League ID or URL');

    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⚡ Syncing...';
    }
    try {
      const res = await fetch('/api/manager/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'sleeper', remote_league_id: rawVal }),
      });
      const data = await res.json();
      if (data?.ok) {
        if (typeof global.inSeasonManager?.invalidatePlayerDetailsCache === 'function') {
          global.inSeasonManager.invalidatePlayerDetailsCache();
        }
        alert(`Synced ${data.name || 'Sleeper League'}!`);
        await global.inSeasonManager.fetchLeagues();
        global.inSeasonManager.selectLeague(data.league_id);
        global.inSeasonManager.setView('team');
      } else {
        alert(`Sync failed: ${data?.error || 'Unknown error'}`);
      }
    } catch (err) {
      alert(`Sync error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.syncEspnLeague = async (btn) => {
    const input = document.getElementById('espn_import_league_id');
    const lid = input ? input.value.trim() : '';
    if (!lid) return alert('Please enter an ESPN League ID or URL');

    const swidInput = document.getElementById('espn_import_swid');
    const s2Input = document.getElementById('espn_import_s2');
    const swid = swidInput ? swidInput.value.trim() : '';
    const espnS2 = s2Input ? s2Input.value.trim() : '';

    const defSeason =
      typeof global.getDefaultSeason === 'function'
        ? global.getDefaultSeason()
        : new Date().getMonth() === 0
          ? String(new Date().getFullYear() - 1)
          : String(new Date().getFullYear());

    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⚡ Syncing...';
    }

    try {
      const res = await fetch('/api/manager/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'espn',
          remote_league_id: lid,
          season: defSeason,
          espn_swid: swid,
          espn_s2: espnS2,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        if (typeof global.inSeasonManager?.invalidatePlayerDetailsCache === 'function') {
          global.inSeasonManager.invalidatePlayerDetailsCache();
        }
        alert(`Synced ${data.name || 'ESPN League'}!`);
        await global.inSeasonManager.fetchLeagues();
        await global.inSeasonManager.selectLeague(data.league_id);
        await global.inSeasonManager.setView('team');
      } else {
        alert(`Sync failed: ${data?.error || 'Unknown error'}`);
      }
    } catch (err) {
      alert(`Sync error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.pullAllDraftLeagues = async (btn) => {
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Pulling Leagues...';
    }
    try {
      if (typeof global.inSeasonManager?.pullDraftLeagues === 'function') {
        const res = await global.inSeasonManager.pullDraftLeagues();
        if (res?.ok) {
          alert(`✅ Successfully pulled ${res.count || 'all'} leagues into In-Season Manager!`);
          await global.inSeasonManager.fetchLeagues();
          renderManagerView();
        } else {
          alert(`Failed to pull leagues: ${res?.error || 'Unknown error'}`);
        }
      }
    } catch (err) {
      alert(`Pull error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.pullSingleDraftLeague = async (leagueId, btn) => {
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Pulling...';
    }
    try {
      if (typeof global.inSeasonManager?.pullDraftLeagues === 'function') {
        const res = await global.inSeasonManager.pullDraftLeagues([leagueId]);
        if (res?.ok) {
          alert('✅ League successfully pulled into In-Season Manager!');
          await global.inSeasonManager.fetchLeagues();
          renderManagerView();
        } else {
          alert(`Failed to pull league: ${res?.error || 'Unknown error'}`);
        }
      }
    } catch (err) {
      alert(`Pull error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  global.syncDraftBoardRoster = async (leagueId, btn) => {
    let st = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`fantasy_drafter_league_${leagueId}`);
        if (raw) st = JSON.parse(raw);
      }
    } catch (_e) {}
    if (leagueId === global.state?.activeLeagueId || (!st && global.state)) {
      st = global.state;
    }

    const connectedLeagues = Array.isArray(global.inSeasonState?.leagues)
      ? global.inSeasonState.leagues
      : [];
    const linked = connectedLeagues.find(
      (lg) =>
        lg.id === leagueId ||
        (st?.settings?.inSeasonLeagueId && lg.id === st.settings.inSeasonLeagueId),
    );
    const resolvedPlatform = String(
      linked?.platform || st?.settings?.platform || 'manual',
    ).toLowerCase();
    if (resolvedPlatform === 'sleeper' || resolvedPlatform === 'espn') {
      // Never overwrite a live Sleeper/ESPN league with draft board picks; sync from its platform
      await global.syncManagerLeague(linked?.id || leagueId, btn);
      return;
    }

    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Syncing...';
    }
    try {
      const draftPayload = st
        ? {
            ...st,
            tradedPicks: st.tradedPicks || st.settings?.tradedPicks || {},
            playerSnapshots: st.playerSnapshots || {},
          }
        : {};
      const res = await fetch('/api/manager/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          league_id: leagueId,
          platform: 'manual',
          draft_state: draftPayload,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        if (typeof global.inSeasonManager?.invalidatePlayerDetailsCache === 'function') {
          global.inSeasonManager.invalidatePlayerDetailsCache();
        }
        alert('✅ Roster snapshot re-synced from Draft Board!');
        await global.inSeasonManager.fetchLeagues();
        if (global.inSeasonState?.activeLeagueId === leagueId) {
          await global.inSeasonManager.fetchTeamView(leagueId);
        }
        renderManagerView();
      } else {
        alert(`Sync failed: ${data?.error || 'Unknown error'}`);
      }
    } catch (err) {
      alert(`Sync error: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };

  function normalizeProviderLeagueSettings(inSeasonLeague, currentSettings = {}) {
    if (!inSeasonLeague) return {};
    const st = inSeasonLeague.settings || {};
    const platform = inSeasonLeague.platform || currentSettings.platform || 'manual';
    const defSeason =
      typeof global.getDefaultSeason === 'function'
        ? global.getDefaultSeason()
        : new Date().getMonth() === 0
          ? String(new Date().getFullYear() - 1)
          : String(new Date().getFullYear());
    const season = inSeasonLeague.season || currentSettings.season || defSeason;
    const inSeasonLeagueId = inSeasonLeague.id;
    const inSeasonConnected = true;
    const remoteId =
      inSeasonLeague.remote_id ||
      st.platformLeagueId ||
      st.platform_league_id ||
      inSeasonLeague.platform_league_id ||
      '';
    const platformLeagueId = remoteId || currentSettings.platformLeagueId || '';
    const isLikelySmallSlot = (v) => {
      const trimmed = String(v ?? '').trim();
      if (!/^\d+$/.test(trimmed)) return false;
      const num = Number(trimmed);
      return num >= 1 && num <= 32;
    };
    const pickSleeperUser = (v) => {
      const trimmed = String(v ?? '').trim();
      return trimmed && !isLikelySmallSlot(trimmed) ? trimmed : '';
    };
    const userIdVal =
      platform === 'sleeper'
        ? pickSleeperUser(st.platformUserId) ||
          pickSleeperUser(st.platform_user_id) ||
          pickSleeperUser(st.sleeperUsername) ||
          pickSleeperUser(st.username) ||
          (inSeasonLeague.my_team_id && !/^\d+$/.test(String(inSeasonLeague.my_team_id).trim())
            ? inSeasonLeague.my_team_id
            : '') ||
          ''
        : st.platformUserId || st.platform_user_id || inSeasonLeague.my_team_id || '';

    // Team count: clamped 2..32
    const rawTeams = inSeasonLeague.team_count || st.teams || st.total_rosters || st.total_teams;
    const teams = rawTeams
      ? Math.max(2, Math.min(32, parseInt(rawTeams, 10) || 12))
      : currentSettings.teams || 12;

    // Roster slots:
    // Source A: Sleeper roster_positions (array of slot names)
    // Source B: ESPN roster_settings.lineupSlotCounts (object mapping slot ID to count)
    // Source C: Pre-normalized st.rosterSlots (object)
    let derivedSlots = null;

    if (Array.isArray(st.roster_positions)) {
      derivedSlots = {
        qb: 0,
        rb: 0,
        wr: 0,
        te: 0,
        flex: 0,
        superflex: 0,
        k: 0,
        dst: 0,
        bench: 0,
      };
      for (const rawPos of st.roster_positions) {
        const p = String(rawPos || '')
          .toUpperCase()
          .trim();
        if (p === 'QB') derivedSlots.qb++;
        else if (p === 'RB') derivedSlots.rb++;
        else if (p === 'WR') derivedSlots.wr++;
        else if (p === 'TE') derivedSlots.te++;
        else if (p === 'FLEX' || p === 'WRRB_FLEX') derivedSlots.flex++;
        else if (p === 'SUPER_FLEX' || p === 'SUPERFLEX' || p === 'OP' || p === 'REC_FLEX')
          derivedSlots.superflex++;
        else if (p === 'K') derivedSlots.k++;
        else if (p === 'DEF' || p === 'DST' || p === 'D/ST') derivedSlots.dst++;
        else if (p === 'BN' || p === 'BENCH' || p === 'BE') derivedSlots.bench++;
      }
    } else if (
      st.roster_settings?.lineupSlotCounts &&
      typeof st.roster_settings.lineupSlotCounts === 'object'
    ) {
      const counts = st.roster_settings.lineupSlotCounts;
      derivedSlots = {
        qb: Number(counts[0] ?? 0),
        rb: Number(counts[2] ?? 0),
        wr: Number(counts[4] ?? 0),
        te: Number(counts[6] ?? 0),
        flex: Number(counts[23] ?? 0) + Number(counts[3] ?? 0) + Number(counts[5] ?? 0),
        superflex: Number(counts[7] ?? 0),
        dst: Number(counts[16] ?? 0),
        k: Number(counts[17] ?? 0),
        bench: Number(counts[20] ?? 0),
      };
    }

    let finalRosterSlots;
    if (st.rosterSlots && typeof st.rosterSlots === 'object') {
      finalRosterSlots = {
        ...(derivedSlots || currentSettings.rosterSlots || {}),
        ...st.rosterSlots,
      };
    } else if (derivedSlots) {
      finalRosterSlots = derivedSlots;
    } else {
      finalRosterSlots = currentSettings.rosterSlots ? { ...currentSettings.rosterSlots } : null;
    }

    // League type: 'dynasty' vs 'redraft'
    let leagueType = st.leagueType;
    if (!leagueType || (leagueType !== 'dynasty' && leagueType !== 'redraft')) {
      const typeVal = st.type !== undefined ? st.type : st.sleeper_type;
      const isTypeDynasty = typeVal === 2 || typeVal === '2';
      const nameDynasty = Boolean(inSeasonLeague.name && /dynasty/i.test(inSeasonLeague.name));
      const hasTaxiInSlots = Boolean(st.rosterSlots?.taxi || st.rosterSlots?.TAXI);
      const hasTaxiInPositions =
        Array.isArray(st.roster_positions) &&
        st.roster_positions.some((p) => String(p).toUpperCase().trim() === 'TAXI');
      if (isTypeDynasty || nameDynasty || hasTaxiInSlots || hasTaxiInPositions) {
        leagueType = 'dynasty';
      } else {
        leagueType = 'redraft';
      }
    }

    // Scoring: 'std', 'half', 'ppr'
    let scoring = st.scoring;
    if (!scoring || !['std', 'half', 'ppr'].includes(scoring)) {
      scoring = null;
      // Sleeper rec
      if (st.scoring_settings?.rec !== undefined && st.scoring_settings?.rec !== null) {
        const recVal = parseFloat(st.scoring_settings.rec);
        if (!Number.isNaN(recVal)) {
          if (recVal === 0.0) scoring = 'std';
          else if (recVal >= 0.4 && recVal <= 0.6) scoring = 'half';
          else if (recVal >= 0.9) scoring = 'ppr';
        }
      }
      // ESPN statId 53 (reception points)
      if (!scoring && Array.isArray(st.scoring_settings?.scoringItems)) {
        const item53 = st.scoring_settings.scoringItems.find((it) => it?.statId === 53);
        if (item53 && item53.points !== undefined && item53.points !== null) {
          const pts = parseFloat(item53.points);
          if (!Number.isNaN(pts)) {
            if (pts === 0.0) scoring = 'std';
            else if (pts >= 0.4 && pts <= 0.6) scoring = 'half';
            else if (pts >= 0.9) scoring = 'ppr';
          }
        }
      }
      // ESPN playerRankType
      if (!scoring && st.scoring_settings?.playerRankType) {
        const pr = String(st.scoring_settings.playerRankType).toUpperCase();
        if (pr.includes('STANDARD')) scoring = 'std';
        else if (pr.includes('PPR')) scoring = 'ppr';
      }
      // format_key
      if (!scoring && inSeasonLeague.format_key) {
        if (inSeasonLeague.format_key.includes('std')) scoring = 'std';
        else if (inSeasonLeague.format_key.includes('half')) scoring = 'half';
        else if (inSeasonLeague.format_key.includes('ppr')) scoring = 'ppr';
      }
      if (!scoring) {
        scoring = currentSettings.scoring || 'half';
      }
    }

    // QB format: '1qb' vs 'sf'
    let qbFormat = st.qbFormat;
    if (!qbFormat || !['1qb', 'sf'].includes(qbFormat)) {
      if (finalRosterSlots && finalRosterSlots.superflex !== undefined) {
        qbFormat = finalRosterSlots.superflex > 0 ? 'sf' : '1qb';
      } else if (inSeasonLeague.format_key) {
        qbFormat = inSeasonLeague.format_key.includes('_sf') ? 'sf' : '1qb';
      } else {
        qbFormat = currentSettings.qbFormat || 'sf';
      }
    }

    return {
      platform,
      season,
      inSeasonLeagueId,
      inSeasonConnected,
      platformLeagueId,
      platformUserId: userIdVal,
      teams,
      rosterSlots: finalRosterSlots,
      leagueType,
      scoring,
      qbFormat,
      mode: st.mode || currentSettings.mode || 'snake',
      maxKeepers: st.maxKeepers != null ? st.maxKeepers : currentSettings.maxKeepers,
      teamNames: Array.isArray(st.teamNames) ? [...st.teamNames] : currentSettings.teamNames,
    };
  }

  global.openLeagueSetupForManager = (inSeasonLeagueId) => {
    const targetId = inSeasonLeagueId || global.inSeasonState?.activeLeagueId;
    const inSeasonLeague = (global.inSeasonState?.leagues || []).find((l) => l.id === targetId);

    const draftLeagues = typeof global.getLeagueList === 'function' ? global.getLeagueList() : [];
    let matchingDraftId = null;
    let isAlreadyLinked = false;

    if (targetId && inSeasonLeague) {
      const normalizedTarget = normalizeProviderLeagueSettings(inSeasonLeague);
      const targetPlatform = normalizedTarget.platform || '';
      const targetRemoteId = normalizedTarget.platformLeagueId || '';
      const targetName = (inSeasonLeague.name || '').trim().toLowerCase();

      const getDraftSettings = (id) => {
        if (
          global.state?.settings &&
          (typeof global.getActiveLeagueId === 'function'
            ? global.getActiveLeagueId() === id
            : global.state?.leagueId === id)
        ) {
          return global.state.settings;
        }
        const storage = typeof localStorage !== 'undefined' ? localStorage : global.localStorage;
        if (storage) {
          try {
            const raw = storage.getItem(`fantasy_drafter_league_${id}`);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed?.settings) return parsed.settings;
            }
          } catch (_e) {}
        }
        return null;
      };

      // PASS 1: Explicit matches
      // Priority 1a: inSeasonLeagueId matches targetId
      for (const dl of draftLeagues) {
        const s = getDraftSettings(dl.id);
        if (s?.inSeasonLeagueId && s.inSeasonLeagueId === targetId) {
          matchingDraftId = dl.id;
          isAlreadyLinked = true;
          break;
        }
      }

      // Priority 1b: target remote ID and platform match
      if (!matchingDraftId && targetPlatform && targetRemoteId) {
        for (const dl of draftLeagues) {
          const s = getDraftSettings(dl.id);
          if (!s) continue;
          const sRemote = s.platformLeagueId ? String(s.platformLeagueId) : '';
          const sPlatform = s.platform || '';
          if (
            sPlatform === targetPlatform &&
            sRemote === String(targetRemoteId) &&
            (!s.inSeasonLeagueId || s.inSeasonLeagueId === targetId)
          ) {
            matchingDraftId = dl.id;
            isAlreadyLinked = s.inSeasonLeagueId === targetId;
            break;
          }
        }
      }

      // Priority 1c: direct ID match (dl.id === targetId) without contradictory explicit links
      if (!matchingDraftId) {
        for (const dl of draftLeagues) {
          if (dl.id === targetId) {
            const s = getDraftSettings(dl.id);
            const hasConflictingManager = s?.inSeasonLeagueId && s.inSeasonLeagueId !== targetId;
            const hasConflictingRemote =
              s?.platformLeagueId &&
              targetRemoteId &&
              String(s.platformLeagueId) !== String(targetRemoteId);
            const hasConflictingPlatform =
              s?.platform &&
              s.platform !== 'manual' &&
              targetPlatform &&
              targetPlatform !== 'manual' &&
              s.platform !== targetPlatform;
            if (!hasConflictingManager && !hasConflictingRemote && !hasConflictingPlatform) {
              matchingDraftId = dl.id;
              isAlreadyLinked = Boolean(s?.inSeasonConnected || s?.inSeasonLeagueId === targetId);
              break;
            }
          }
        }
      }

      // PASS 2: Name-only fallback
      // Only for genuinely unlinked/unambiguous compatible workspace;
      // Never reuse a same-name workspace with a conflicting inSeasonLeagueId or incompatible explicit provider identity/platform.
      if (!matchingDraftId && targetName) {
        const candidates = [];
        for (const dl of draftLeagues) {
          const s = getDraftSettings(dl.id) || {};
          const dName = (s.leagueName || dl.name || '').trim().toLowerCase();
          if (dName !== targetName) continue;

          const hasConflictingManager = Boolean(s.inSeasonLeagueId);
          const hasConflictingRemote = Boolean(s.platformLeagueId);
          const hasConflictingPlatform =
            s.platform &&
            s.platform !== 'manual' &&
            targetPlatform &&
            targetPlatform !== 'manual' &&
            s.platform !== targetPlatform;

          if (!hasConflictingManager && !hasConflictingRemote && !hasConflictingPlatform) {
            candidates.push(dl);
          }
        }

        if (candidates.length === 1) {
          matchingDraftId = candidates[0].id;
          isAlreadyLinked = false;
        }
      }
    }

    const initializeProviderWorkspace = (s) => {
      if (!s || !inSeasonLeague) return;
      const normalized = normalizeProviderLeagueSettings(inSeasonLeague, s);
      s.platform = normalized.platform;
      s.season = normalized.season;
      s.inSeasonLeagueId = normalized.inSeasonLeagueId;
      s.inSeasonConnected = normalized.inSeasonConnected;
      if (normalized.platformLeagueId) s.platformLeagueId = normalized.platformLeagueId;
      if (normalized.platformUserId) s.platformUserId = normalized.platformUserId;
      s.teams = normalized.teams;
      if (normalized.rosterSlots) s.rosterSlots = normalized.rosterSlots;
      s.leagueType = normalized.leagueType;
      s.scoring = normalized.scoring;
      s.qbFormat = normalized.qbFormat;
      if (normalized.mode) s.mode = normalized.mode;
      if (normalized.maxKeepers != null) s.maxKeepers = normalized.maxKeepers;
      if (Array.isArray(normalized.teamNames)) s.teamNames = normalized.teamNames;
      if (typeof global.save === 'function') global.save();
    };

    if (matchingDraftId) {
      if (typeof global.switchLeague === 'function') {
        global.switchLeague(matchingDraftId);
      }
      if (inSeasonLeague && global.state?.settings) {
        const s = global.state.settings;
        const normalized = normalizeProviderLeagueSettings(inSeasonLeague, s);
        const wasUnlinked = !isAlreadyLinked && !s.platformLeagueId;

        // Establish intended manager association in memory so Save targets
        // the intended in-season league ID (avoiding duplicate registration with draft ID)
        s.inSeasonLeagueId = inSeasonLeague.id;
        s.inSeasonConnected = true;

        // Preserve existing nonempty local season/platform/provider/user IDs, fill missing IDs
        if (!s.platform || (wasUnlinked && s.platform === 'manual')) {
          s.platform = normalized.platform;
        }
        if (!s.season && normalized.season) s.season = normalized.season;
        if (!s.platformLeagueId && normalized.platformLeagueId) {
          s.platformLeagueId = normalized.platformLeagueId;
        }
        if (!s.platformUserId && normalized.platformUserId) {
          s.platformUserId = normalized.platformUserId;
        }

        // Only for genuinely unlinked workspace matched by name, fill missing rules
        if (wasUnlinked) {
          if (!s.teams && normalized.teams) s.teams = normalized.teams;
          if (!s.scoring && normalized.scoring) s.scoring = normalized.scoring;
          if (!s.qbFormat && normalized.qbFormat) s.qbFormat = normalized.qbFormat;
          if (!s.leagueType && normalized.leagueType) s.leagueType = normalized.leagueType;
          if (!s.rosterSlots && normalized.rosterSlots) {
            s.rosterSlots = { ...normalized.rosterSlots };
          }
        }
        // Do NOT call global.save()! Changes only persist if user explicitly saves.
      }
    } else if (inSeasonLeague) {
      // Create and link draft league from in-season league
      if (typeof global.createNewLeague === 'function') {
        const res = global.createNewLeague(inSeasonLeague.name);
        if (res?.ok && global.state?.settings) {
          initializeProviderWorkspace(global.state.settings);
        }
      }
    }
    if (typeof global.openLeagueSetup === 'function') {
      global.openLeagueSetup();
    }
  };

  let waiverSearchTimeout = null;

  global.onWaiverSearchInput = (val) => {
    global.inSeasonState.waiverFilters.search = val;
    clearTimeout(waiverSearchTimeout);
    const ownerToken = global.inSeasonManager.bumpWaiverGeneration();

    waiverSearchTimeout = setTimeout(async () => {
      if (
        ownerToken !== global.inSeasonManager.getWaiverGeneration() ||
        global.inSeasonState.currentView !== 'waivers'
      ) {
        return;
      }
      const request = global.inSeasonManager.fetchWaivers();
      const requestToken = global.inSeasonManager.getWaiverGeneration();
      await request;
      if (
        requestToken !== global.inSeasonManager.getWaiverGeneration() ||
        global.inSeasonState.currentView !== 'waivers'
      ) {
        return;
      }

      // Check original focused input immediately before render and capture latest caret then
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const searchInput =
        typeof document !== 'undefined' ? document.getElementById('waiver_search_input') : null;
      const isStillFocused = activeEl && searchInput && activeEl === searchInput;
      const latestStart = isStillFocused ? searchInput.selectionStart : null;
      const latestEnd = isStillFocused ? searchInput.selectionEnd : null;

      const modalOpen =
        typeof document !== 'undefined' &&
        modalSessionId > 0 &&
        currentModalKind != null &&
        document.getElementById('playerOverlay')?.style?.display === 'flex';

      renderManagerView();

      if (isStillFocused && !modalOpen && typeof document !== 'undefined') {
        if (
          global.inSeasonState.currentView === 'waivers' &&
          requestToken === global.inSeasonManager.getWaiverGeneration()
        ) {
          const inp = document.getElementById('waiver_search_input');
          if (inp && typeof inp.focus === 'function') {
            inp.focus();
            if (
              latestStart != null &&
              latestEnd != null &&
              typeof inp.setSelectionRange === 'function'
            ) {
              inp.setSelectionRange(latestStart, latestEnd);
            }
          }
        }
      }
    }, 250);
  };

  global.onWaiverLeagueFilter = async (leagueId) => {
    const s = global.inSeasonState;
    if (leagueId && leagueId !== 'all') {
      const targetLg = (s.leagues || []).find((l) => l.id === leagueId);
      if (targetLg) {
        if (targetLg.format_key) {
          s.waiverFilters.format = targetLg.format_key;
        } else {
          const isDyn = Boolean(targetLg.is_dynasty);
          const curFormatIsDyn = (s.waiverFilters.format || 'dyn_sf').startsWith('dyn');
          if (isDyn && !curFormatIsDyn) {
            s.waiverFilters.format = 'dyn_sf';
          } else if (!isDyn && curFormatIsDyn) {
            s.waiverFilters.format = 'red_ppr';
          }
        }
      }
    }
    clearTimeout(waiverSearchTimeout);
    const request = global.inSeasonManager.fetchWaivers({ leagueId });
    const ownerToken = global.inSeasonManager.getWaiverGeneration();
    await request;
    if (
      ownerToken === global.inSeasonManager.getWaiverGeneration() &&
      s.currentView === 'waivers'
    ) {
      renderManagerView();
    }
  };

  global.onWaiverFormatFilter = async (format) => {
    const s = global.inSeasonState;
    const newFormatIsDyn = format.startsWith('dyn');
    if (s.waiverFilters.leagueId && s.waiverFilters.leagueId !== 'all') {
      const targetLg = (s.leagues || []).find((l) => l.id === s.waiverFilters.leagueId);
      if (targetLg) {
        const lgIsDyn = Boolean(targetLg.is_dynasty);
        if (lgIsDyn !== newFormatIsDyn) {
          s.waiverFilters.leagueId = 'all';
        }
      }
    }
    clearTimeout(waiverSearchTimeout);
    const request = global.inSeasonManager.fetchWaivers({
      format,
      leagueId: s.waiverFilters.leagueId,
    });
    const ownerToken = global.inSeasonManager.getWaiverGeneration();
    await request;
    if (
      ownerToken === global.inSeasonManager.getWaiverGeneration() &&
      s.currentView === 'waivers'
    ) {
      renderManagerView();
    }
  };

  global.onWaiverPosFilter = async (pos) => {
    clearTimeout(waiverSearchTimeout);
    const request = global.inSeasonManager.fetchWaivers({ pos });
    const ownerToken = global.inSeasonManager.getWaiverGeneration();
    await request;
    if (
      ownerToken === global.inSeasonManager.getWaiverGeneration() &&
      global.inSeasonState.currentView === 'waivers'
    ) {
      renderManagerView();
    }
  };

  global.onWaiverNeedsToggle = async () => {
    clearTimeout(waiverSearchTimeout);
    const cur = global.inSeasonState.waiverFilters.needsOnly;
    global.inSeasonState.waiverFilters.needsOnly = !cur;
    renderManagerView();
    const request = global.inSeasonManager.fetchWaivers({ needsOnly: !cur });
    const ownerToken = global.inSeasonManager.getWaiverGeneration();
    await request;
    if (
      ownerToken === global.inSeasonManager.getWaiverGeneration() &&
      global.inSeasonState.currentView === 'waivers'
    ) {
      renderManagerView();
    }
  };

  global.onWaiverWatchlistToggle = async () => {
    clearTimeout(waiverSearchTimeout);
    const cur = global.inSeasonState.waiverFilters.watchlistOnly;
    global.inSeasonState.waiverFilters.watchlistOnly = !cur;
    renderManagerView();
    const request = global.inSeasonManager.fetchWaivers({ watchlistOnly: !cur });
    const ownerToken = global.inSeasonManager.getWaiverGeneration();
    await request;
    if (
      ownerToken === global.inSeasonManager.getWaiverGeneration() &&
      global.inSeasonState.currentView === 'waivers'
    ) {
      renderManagerView();
    }
  };

  global.onWaiverHideUnavailableToggle = async () => {
    clearTimeout(waiverSearchTimeout);
    const cur = global.inSeasonState.waiverFilters.hideUnavailable;
    global.inSeasonState.waiverFilters.hideUnavailable = !cur;
    renderManagerView();
    const request = global.inSeasonManager.fetchWaivers({ hideUnavailable: !cur });
    const ownerToken = global.inSeasonManager.getWaiverGeneration();
    await request;
    if (
      ownerToken === global.inSeasonManager.getWaiverGeneration() &&
      global.inSeasonState.currentView === 'waivers'
    ) {
      renderManagerView();
    }
  };
  global.toggleWaiverWatchlist = async (playerName) => {
    await global.inSeasonManager.toggleWatchlist(playerName);
  };

  global.openWaiverNoteModal = async (playerName) => {
    const sessionId = ++modalSessionId;
    currentModalKind = 'note';
    currentModalPlayer = playerName;
    if (typeof global._bumpAiSummaryEpoch === 'function') global._bumpAiSummaryEpoch();

    if (global.inSeasonState.activePlayerDetails) {
      global.inSeasonState.activePlayerDetails.ai_summary_loading = false;
      global.inSeasonState.activePlayerDetails = null;
    }

    try {
      if (typeof global.inSeasonManager?.ensureManagerStyles === 'function') {
        await global.inSeasonManager.ensureManagerStyles();
      }
    } catch (err) {
      if (
        sessionId !== modalSessionId ||
        currentModalKind !== 'note' ||
        currentModalPlayer !== playerName
      ) {
        return;
      }
      if (typeof alert === 'function') {
        alert('Failed to load manager styles. Note modal cannot be displayed.');
      } else {
        console.error('[InSeasonManager] Stylesheet load failure for note modal:', err);
      }
      return;
    }

    if (
      sessionId !== modalSessionId ||
      currentModalKind !== 'note' ||
      currentModalPlayer !== playerName
    ) {
      return;
    }

    const modal = document.getElementById('playerModalbox');
    const overlay = document.getElementById('playerOverlay');
    if (!modal || !overlay) return;
    global.inSeasonManager.migrateWatchlistNotes([playerName]);

    const norm = global.inSeasonManager.normalizePlayerName(playerName);
    const currentNote = global.inSeasonState.watchlist?.[norm] || '';
    const isWatchlisted = Boolean(global.inSeasonState.watchlist?.[norm] !== undefined);

    modal.className = 'modal player-dossier-modal';
    modal.innerHTML = `
      <div class="dossier-header">
        <h3>📝 Waiver Note: ${esc(playerName)}</h3>
        <button type="button" class="close dossier-close-btn" onclick="global.closePlayerModal()">×</button>
      </div>
      <div style="padding:14px 0">
        <p class="meta" style="margin-top:0">Save private notes or waiver bidding targets for this player across your leagues.</p>
        <textarea id="waiver_note_textarea" class="waiver-note-input" rows="4" style="width:100%; box-sizing:border-box; background:rgba(0,0,0,0.3); border:1px solid var(--border); border-radius:6px; color:var(--text); padding:10px; font-size:13px; resize:vertical" placeholder="e.g. Must-add if lead back is ruled out; bid $15 FAAB">${esc(currentNote)}</textarea>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px">
          <button type="button" class="act" onclick="global.toggleWaiverWatchlist('${escJs(playerName)}'); global.closePlayerModal();">⭐ ${isWatchlisted ? 'Un-Watchlist' : 'Add to Watchlist'}</button>
          <div style="display:flex; gap:8px">
            <button type="button" class="act" onclick="global.closePlayerModal()">Cancel</button>
            <button type="button" class="act primary" onclick="global.saveWaiverNote('${escJs(playerName)}')">Save Note</button>
          </div>
        </div>
      </div>
    `;
    overlay.style.display = 'flex';
    overlay.classList.add('show');
    const ta = document.getElementById('waiver_note_textarea');
    if (ta && typeof ta.focus === 'function') ta.focus();
  };

  global.saveWaiverNote = async (playerName) => {
    const sessionId = modalSessionId;
    const ta = document.getElementById('waiver_note_textarea');
    const note = ta ? ta.value.trim() : '';
    await global.inSeasonManager.saveWatchlistNote(playerName, note);
    if (sessionId === modalSessionId) {
      global.closePlayerModal();
    }
    renderManagerView();
  };

  global.renderManagerView = renderManagerView;
  global.renderLeaguesView = renderLeaguesView;
  global.renderNewsView = renderNewsView;
  global.renderPlayerDossierModal = renderPlayerDossierModal;
  global.renderDossierNewsTab = renderDossierNewsTab;
})(typeof window !== 'undefined' ? window : globalThis);
