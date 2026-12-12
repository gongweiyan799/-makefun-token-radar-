/* Token Launch Radar — dashboard logic.
   Reads window.RADAR (written by main.ts into ../data.js), renders the
   ranked board, preset views, filters, sorting and a per-protocol detail
   drawer with the full score breakdown and farm plan. No network, no
   framework; every number on screen comes from the sealed snapshot via
   the model in lib/model.ts, and the screenshots and this source agree. */
(function () {
  'use strict';
  var R = window.RADAR;
  var rows = R.rows;
  var PAGE = 60;

  var state = {
    preset: 'all',
    search: '',
    category: '',
    chain: '',
    sort: 'rank',
    watchlistOnly: false,
    expanded: false,
    selected: null
  };

  /* Preset views: one click to the questions a farmer actually asks. */
  var PRESETS = [
    { id: 'all', label: 'Full board', test: function () { return true; } },
    { id: 'watchlist', label: 'Watchlist 40', test: function (r) { return r.watchlist; } },
    { id: 'early', label: 'Early finds (below $50M floor)', test: function (r) { return !r.watchlist; } },
    { id: 'cheap', label: 'Cheap to farm', test: function (r) { return r.farm_cost_usd.indexOf('$25-$100') === 0 || r.farm_cost_usd.indexOf('$50-$250') === 0; } },
    { id: 'confident', label: 'High confidence', test: function (r) { return r.confidence >= 85; } },
    { id: 'momentum', label: 'Gaining TVL', test: function (r) { return r.change_7d !== null && r.change_7d > 0; } }
  ];

  function el(id) { return document.getElementById(id); }
  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(usd) {
    if (usd >= 1e9) return '$' + (usd / 1e9).toFixed(2) + 'B';
    if (usd >= 1e6) return '$' + (usd / 1e6).toFixed(1) + 'M';
    if (usd >= 1e3) return '$' + Math.round(usd / 1e3) + 'K';
    return '$' + usd;
  }
  function pct(change) {
    if (change === null) return '<span class="flat">unknown</span>';
    var cls = change > 0.05 ? 'up' : change < -0.05 ? 'down' : 'flat';
    var sign = change > 0 ? '+' : '';
    return '<span class="' + cls + '">' + sign + change.toFixed(1) + '%</span>';
  }
  function ageLabel(days) {
    if (days === null) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30) + ' mo';
    return days + ' days';
  }

  /* Log scale for range bars, fixed by the board's own extremes so bars are
     comparable down the whole table. */
  var logMin = Math.log10(Math.min.apply(null, rows.map(function (r) { return r.conservative_usd; })));
  var logMax = Math.log10(Math.max.apply(null, rows.map(function (r) { return r.optimistic_usd; })));
  function logPos(usd) {
    return ((Math.log10(Math.max(1, usd)) - logMin) / (logMax - logMin) * 100).toFixed(1) + '%';
  }

  function renderStats() {
    var covered = rows.filter(function (r) { return r.watchlist; }).length;
    el('stats').innerHTML =
      '<div><dt>Pre-token ranked</dt><dd>' + rows.length + '</dd></div>' +
      '<div><dt>Watchlist covered</dt><dd>' + covered + '<small> / ' + R.watchlist_size + '</small></dd></div>' +
      '<div><dt>Live tokens set aside</dt><dd>' + R.live_token_size + '</dd></div>' +
      '<div><dt>Snapshot</dt><dd>' + esc(R.as_of) + '</dd></div>';
    el('coverage').textContent =
      'Coverage: all ' + R.watchlist_size + ' watchlist protocols (TVL at or above the $' +
      (R.floor_usd / 1e6) + 'M floor) plus ' + (rows.length - covered) +
      ' earlier pre-token protocols below it — ' + rows.length + ' of ' + R.protocols_total +
      ' snapshot protocols ranked. ' + R.live_token_size +
      ' protocols whose token already trades are excluded from the board and used only as the comparable set that prices each category multiple (global median ' +
      R.global_multiple.toFixed(2) + 'x mcap/TVL); ' + R.excluded_size +
      ' wrapped, staked, bridged or exchange products are excluded outright.';
    el('source-line').textContent = 'Source: ' + R.source + '. Board computed by main.ts from that sealed snapshot alone.';
  }

  function renderPodium() {
    el('podium').innerHTML = rows.slice(0, 3).map(function (r, i) {
      return '<button type="button" class="podium-card" data-slug="' + esc(r.slug) + '">' +
        '<div class="place">#' + (i + 1) + ' on the radar' + (r.watchlist ? ' · watchlist' : ' · early find') + '</div>' +
        '<h2>' + esc(r.name) + '</h2>' +
        '<div class="meta">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) +
        (r.chains.length > 3 ? ' +' + (r.chains.length - 3) + ' more' : '') + '</div>' +
        '<div class="value">' + money(r.implied_value_usd) + '</div>' +
        '<div class="range">implied launch value · ' + money(r.conservative_usd) + ' conservative → ' +
        money(r.optimistic_usd) + ' optimistic · TVL ' + money(r.tvl_usd) + '</div>' +
        '<p class="why">' + esc(r.why) + '</p></button>';
    }).join('');
  }

  function renderPresets() {
    el('presets').innerHTML = PRESETS.map(function (p) {
      var count = rows.filter(p.test).length;
      return '<button type="button" data-preset="' + p.id + '" aria-pressed="' +
        (state.preset === p.id) + '">' + esc(p.label) + ' · ' + count + '</button>';
    }).join('');
  }

  function fillSelect(id, values, allLabel) {
    el(id).innerHTML = '<option value="">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }

  function visibleRows() {
    var preset = PRESETS.filter(function (p) { return p.id === state.preset; })[0];
    var list = rows.filter(function (r) {
      if (!preset.test(r)) return false;
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.search) {
        var q = state.search.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      }
      return true;
    });
    var by = {
      rank: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      change: function (a, b) { return (b.change_7d === null ? -999 : b.change_7d) - (a.change_7d === null ? -999 : a.change_7d); },
      confidence: function (a, b) { return b.confidence - a.confidence || a.rank - b.rank; },
      age: function (a, b) { return (b.age_days || 0) - (a.age_days || 0); }
    };
    return list.sort(by[state.sort]);
  }

  function rowHtml(r) {
    var left = logPos(r.conservative_usd);
    var width = (parseFloat(logPos(r.optimistic_usd)) - parseFloat(left)).toFixed(1) + '%';
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="selected"' : '') + '>' +
      '<td class="num rank">' + r.rank + '</td>' +
      '<td><span class="proto-name">' + esc(r.name) + '</span>' +
      (r.watchlist ? '<span class="badge">Watchlist</span>' : '') +
      '<div class="proto-meta">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 2).join(', ')) +
      (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + ' · tracked ' + ageLabel(r.age_days) + '</div></td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.change_7d) + '</td>' +
      '<td class="num">' + r.multiple.toFixed(2) + 'x<div class="proto-meta">' + r.multiple_comps + ' comps</div></td>' +
      '<td class="range-cell"><div class="range-track">' +
      '<div class="range-fill" style="left:' + left + ';width:' + width + '"></div>' +
      '<div class="range-base" style="left:' + logPos(r.implied_value_usd) + '"></div></div>' +
      '<div class="range-labels"><span>' + money(r.conservative_usd) + '</span><span>' + money(r.optimistic_usd) + '</span></div></td>' +
      '<td class="num base-value">' + money(r.implied_value_usd) + '</td>' +
      '<td><div class="conf"><div class="conf-track"><div class="conf-fill" style="width:' + r.confidence + '%"></div></div>' +
      '<span class="conf-num">' + r.confidence + '</span></div></td></tr>';
  }

  function renderBoard() {
    var list = visibleRows();
    var shown = state.expanded ? list : list.slice(0, PAGE);
    el('board-body').innerHTML = shown.map(rowHtml).join('') ||
      '<tr><td colspan="8">No protocol matches this view. Loosen a filter.</td></tr>';
    el('result-count').textContent = 'Showing ' + shown.length + ' of ' + list.length +
      ' protocols in this view (' + rows.length + ' ranked in all). Click a row for its score breakdown and farm plan.';
    var button = el('show-all');
    if (list.length > PAGE && !state.expanded) {
      button.hidden = false;
      button.textContent = 'Show all ' + list.length + ' rows';
    } else {
      button.hidden = true;
    }
  }

  function factorRow(name, factor, note) {
    /* Bar centred on x1.00: boosts grow right in green, drags in red. */
    var width = Math.min(50, Math.abs(factor - 1) * 90);
    var cls = factor > 1.005 ? 'factor-fill boost' : factor < 0.995 ? 'factor-fill drag' : 'factor-fill';
    var left = factor >= 1 ? 50 : 50 - width;
    return '<div class="factor-row"><span class="name">' + name + '</span>' +
      '<div class="factor-track"><div class="' + cls + '" style="left:' + left + '%;width:' + Math.max(width, 1.5) + '%"></div></div>' +
      '<span class="amount">x' + factor.toFixed(2) + '</span></div>' +
      (note ? '<div class="proto-meta" style="margin:-4px 0 9px 130px">' + esc(note) + '</div>' : '');
  }

  function renderDetail(slug) {
    var r = rows.filter(function (row) { return row.slug === slug; })[0];
    var box = el('detail');
    if (!r) { box.hidden = true; return; }
    state.selected = slug;
    var raw = [
      ['Snapshot slug', r.slug],
      ['Category', r.category],
      ['Chains (' + r.chains.length + ')', r.chains.join(', ')],
      ['TVL', money(r.tvl_usd) + ' (' + r.tvl_usd.toLocaleString('en-US') + ' USD)'],
      ['7-day TVL change', r.change_7d === null ? '<span class="unknown">unknown — unreported</span>' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%'],
      ['Tracked since', r.listed_at === null ? '<span class="unknown">unknown</span>' : r.listed_at + ' (' + ageLabel(r.age_days) + ' to snapshot)'],
      ['Token recorded', 'none — no gecko_id, no symbol'],
      ['Watchlist', r.watchlist ? 'yes, TVL at or above the floor' : 'no, below the floor (early find)']
    ];
    box.innerHTML =
      '<div class="detail-head"><div>' +
      '<div class="place" style="color:var(--amber);font-weight:700;letter-spacing:.06em;font-size:12.5px">RANK #' + r.rank + ' OF ' + rows.length + (r.watchlist ? ' · WATCHLIST' : ' · EARLY FIND') + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="meta">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) + '</p></div>' +
      '<div class="headline-value"><div class="value">' + money(r.implied_value_usd) + '</div>' +
      '<div class="range">implied launch value · ' + money(r.conservative_usd) + ' → ' + money(r.optimistic_usd) +
      ' · confidence ' + r.confidence + '/100</div></div></div>' +
      '<p class="why-line">' + esc(r.why) + '</p>' +
      '<div class="detail-grid">' +
      '<div><h3>Score breakdown — every factor from snapshot fields</h3>' +
      factorRow('TVL base', 1, money(r.tvl_usd) + ' of TVL is the anchor; the factors below price it') +
      factorRow('Category multiple', r.multiple, 'median mcap/TVL of ' + r.multiple_comps + ' traded ' + r.category + ' comps, shrunk to the global median') +
      factorRow('Momentum', r.momentum, r.change_7d === null ? '7-day change unreported: neutral, confidence reduced' : '7-day TVL ' + (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '% through 1 + 0.55 tanh(change/14)') +
      factorRow('Maturity', r.maturity, r.age_days === null ? 'listing date unknown: x0.92, confidence reduced' : ageLabel(r.age_days) + ' tracked with no token recorded') +
      factorRow('Breadth', r.breadth, r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ' of distribution') +
      '<p class="proto-meta" style="margin-top:10px">' + money(r.tvl_usd) + ' x ' + r.multiple.toFixed(2) +
      ' x ' + r.momentum.toFixed(2) + ' x ' + r.maturity.toFixed(2) + ' x ' + r.breadth.toFixed(2) +
      ' = ' + money(r.implied_value_usd) + ' base case. Conservative x0.45, optimistic x1.90.</p></div>' +
      '<div><h3>Snapshot record (as of ' + esc(R.as_of) + ')</h3><table class="raw-fields">' +
      raw.map(function (pair) { return '<tr><td>' + pair[0] + '</td><td>' + pair[1] + '</td></tr>'; }).join('') +
      '</table></div>' +
      '<div><h3>Farm plan — concrete steps, costed</h3>' +
      '<div class="farm-economics"><span>Cost <strong>' + esc(r.farm_cost_usd) + '</strong></span>' +
      '<span>Time <strong>' + esc(r.farm_time) + '</strong></span></div>' +
      '<ol class="farm-steps">' + r.farm_steps.map(function (step) {
        return '<li>' + esc(step) + '</li>';
      }).join('') + '</ol></div>' +
      '</div>';
    box.hidden = false;
  }

  function refresh() {
    renderPresets();
    renderBoard();
  }

  function bind() {
    el('presets').addEventListener('click', function (event) {
      var id = event.target.getAttribute('data-preset');
      if (!id) return;
      state.preset = id;
      state.expanded = false;
      refresh();
    });
    el('search').addEventListener('input', function (event) {
      state.search = event.target.value.trim();
      state.expanded = false;
      renderBoard();
    });
    el('category').addEventListener('change', function (event) {
      state.category = event.target.value;
      state.expanded = false;
      renderBoard();
    });
    el('chain').addEventListener('change', function (event) {
      state.chain = event.target.value;
      state.expanded = false;
      renderBoard();
    });
    el('sort').addEventListener('change', function (event) {
      state.sort = event.target.value;
      renderBoard();
    });
    el('watchlist-only').addEventListener('change', function (event) {
      state.watchlistOnly = event.target.checked;
      state.expanded = false;
      renderBoard();
    });
    el('show-all').addEventListener('click', function () {
      state.expanded = true;
      renderBoard();
    });
    document.addEventListener('click', function (event) {
      var holder = event.target.closest ? event.target.closest('[data-slug]') : null;
      if (!holder) return;
      renderDetail(holder.getAttribute('data-slug'));
      renderBoard();
      el('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  /* Deep links: ?preset=watchlist, ?category=RWA, ?slug=gauntlet open the
     page in that state, so a shared view and a screenshot agree. */
  function applyQuery() {
    var params = new URLSearchParams(window.location.search);
    var preset = params.get('preset');
    if (preset && PRESETS.some(function (p) { return p.id === preset; })) state.preset = preset;
    var category = params.get('category');
    if (category) { state.category = category; el('category').value = category; }
    var chain = params.get('chain');
    if (chain) { state.chain = chain; el('chain').value = chain; }
    var sort = params.get('sort');
    if (sort) { state.sort = sort; el('sort').value = sort; }
    return params.get('slug');
  }

  var categories = Array.from(new Set(rows.map(function (r) { return r.category; }))).sort();
  var chains = Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort();
  fillSelect('category', categories, 'All categories');
  fillSelect('chain', chains, 'All chains');
  renderStats();
  renderPodium();
  bind();
  var openSlug = applyQuery();
  refresh();
  if (openSlug) renderDetail(openSlug);
})();
