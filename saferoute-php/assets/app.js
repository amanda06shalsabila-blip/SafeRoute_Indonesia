(function () {
  const API = 'api/index.php?route=';
  let token = null;
  let currentUser = null;
  let gisData = null;
  let authMode = 'login';
  let builtinAccounts = [];
  let map = null;
  let layerGroup = null;
  let reportMap = null;
  let reportMarker = null;
  let reportZonesLayer = null;
  let pickedLat = -6.23;
  let pickedLon = 106.867;
  let pickedAreaName = 'Kampung Melayu, Jatinegara, Jakarta Timur';
  let detectedZone = null;
  let suppressNextZoneDetect = false;
  let captchaToken = '';

  const RISK_COLORS = {
    LOW: '#16A34A',
    MEDIUM: '#D97706',
    HIGH: '#EA580C',
    CRITICAL: '#DC2626',
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 3500);
  }

  async function apiFetch(route, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await fetch(API + encodeURIComponent(route), { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Terjadi kesalahan server.');
      err.payload = data;
      throw err;
    }
    return data;
  }

  function getZoneCentroid(zone) {
    const pts = zone.coordinates || [];
    if (!pts.length) return { lat: -6.23, lon: 106.867 };
    const unique =
      pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
        ? pts.slice(0, -1)
        : pts;
    const avgLat = unique.reduce((s, p) => s + p[0], 0) / unique.length;
    const avgLon = unique.reduce((s, p) => s + p[1], 0) / unique.length;
    return { lat: Number(avgLat.toFixed(6)), lon: Number(avgLon.toFixed(6)) };
  }

  function initMap() {
    if (map) return;
    map = L.map('gis-map').setView([-6.31, 106.91], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    layerGroup = L.layerGroup().addTo(map);
  }

  function renderMapLayers() {
    if (!map || !gisData) return;
    layerGroup.clearLayers();

    for (const z of gisData.zones) {
      const color = RISK_COLORS[z.risk_level] || '#1D4ED8';
      L.polygon(z.coordinates, { color, weight: 2, fillColor: color, fillOpacity: 0.25 })
        .bindPopup(`<strong>${esc(z.zone_name)}</strong><br/>Risiko: ${esc(z.risk_level)}`)
        .addTo(layerGroup);
    }

    for (const s of gisData.stations) {
      L.circleMarker([s.lat, s.lon], { radius: 8, color: '#0F2942', fillColor: '#1D4ED8', fillOpacity: 0.9 })
        .bindPopup(`<strong>${esc(s.station_name)}</strong><br/>Tinggi Air: ${s.water_level_cm} cm (${esc(s.status)})<br/>Update: ${esc(s.updated_at)}`)
        .addTo(layerGroup);
    }

    for (const sh of gisData.shelters) {
      L.circleMarker([sh.lat, sh.lon], { radius: 8, color: '#16A34A', fillColor: '#22C55E', fillOpacity: 0.9 })
        .bindPopup(`<strong>${esc(sh.shelter_name)}</strong><br/>Kapasitas: ${sh.capacity} · Status: ${esc(sh.status)}`)
        .addTo(layerGroup);
    }

    for (const r of gisData.reports) {
      L.circleMarker([r.lat, r.lon], { radius: 7, color: '#EA580C', fillColor: '#F97316', fillOpacity: 0.9 })
        .bindPopup(`<strong>Laporan #${r.report_id}</strong><br/>${esc(r.description)}<br/>Tinggi: ${r.water_depth_cm} cm · ${esc(r.status)}`)
        .addTo(layerGroup);
    }
  }

  function renderKpis() {
    if (!gisData) return;
    const s = gisData.stats;
    document.getElementById('kpi-grid').innerHTML = `
      <div class="card"><div class="kpi-label">Wilayah Rawan Banjir</div><div class="kpi-val mono">${s.totalZones}</div><div class="kpi-sub">${s.highOrCriticalZones} HIGH / CRITICAL</div></div>
      <div class="card"><div class="kpi-label">Pos Pantau Air</div><div class="kpi-val mono">${s.totalStations}</div><div class="kpi-sub">${s.alertOrDangerStations} ALERT / DANGER</div></div>
      <div class="card"><div class="kpi-label">Laporan Kejadian</div><div class="kpi-val mono">${s.totalReports}</div><div class="kpi-sub">${s.pendingReports} menunggu verifikasi</div></div>
      <div class="card"><div class="kpi-label">Tempat Evakuasi OPEN</div><div class="kpi-val mono">${s.openShelters} / ${s.totalShelters}</div><div class="kpi-sub">Kapasitas ${s.openCapacity} jiwa</div></div>
    `;
  }

  function renderStations() {
    const canEdit = currentUser && (currentUser.role === 'OFFICER' || currentUser.role === 'ADMIN');
    const rows = gisData.stations.map((s) => `
      <tr>
        <td><strong>${esc(s.station_name)}</strong><br/><span style="font-size:11px;color:#64748b">${esc(s.zone_name)}</span></td>
        <td class="mono">${s.water_level_cm} cm</td>
        <td><strong>${esc(s.status)}</strong></td>
        <td class="mono">${esc(s.updated_at)}</td>
        <td>${canEdit ? `<button class="btn-ghost" data-upd-station="${s.station_id}">Update</button>` : '-'}</td>
      </tr>
    `).join('');
    const el = document.getElementById('panel-stations');
    el.innerHTML = `<div class="card"><h3>Pemantauan Ketinggian Air</h3><table><thead><tr><th>Pos Pantau</th><th>Tinggi Air</th><th>Status</th><th>Pembaruan Terakhir</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    el.querySelectorAll('[data-upd-station]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-upd-station');
        const level = prompt('Masukkan tinggi air baru (cm):', '180');
        if (level === null) return;
        const status = prompt('Masukkan status (NORMAL / ALERT / DANGER):', 'ALERT');
        if (!status) return;
        try {
          await apiFetch(`stations/${id}`, { method: 'PUT', body: JSON.stringify({ water_level_cm: Number(level), status: status.toUpperCase() }) });
          await loadOverview();
          showToast('Pos pantau diperbarui.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  async function detectZoneForCoords(lat, lon) {
    try {
      const res = await apiFetch(`gis/reverse-geocode&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
      if (res.area_name) {
        pickedAreaName = res.area_name;
        const areaInput = document.getElementById('rep-area-name');
        if (areaInput) areaInput.value = res.area_name;
      }
      detectedZone = res.zone;
      const box = document.getElementById('rep-detected-zone');
      const jumpSelect = document.getElementById('rep-zone-jump');
      if (box && res.zone) {
        box.innerHTML = `<strong>${esc(res.zone.zone_name)}</strong><br/><span style="font-size:11px;color:#475569">Risiko ${esc(res.zone.risk_level)} · ${res.matchedBy === 'CONTAINS' ? 'Titik berada di dalam poligon wilayah' : 'Tertaut otomatis ke wilayah terdekat'}</span>`;
        if (jumpSelect) jumpSelect.value = String(res.zone.zone_id);
      }
    } catch {
      // ignore transient
    }
  }

  function initEmbeddedReportMap() {
    const mapEl = document.getElementById('report-embed-map');
    if (!mapEl) return;
    if (reportMap) {
      reportMap.remove();
      reportMap = null;
    }
    reportMap = L.map('report-embed-map').setView([pickedLat, pickedLon], 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(reportMap);

    reportZonesLayer = L.layerGroup().addTo(reportMap);
    for (const z of gisData.zones) {
      const c = RISK_COLORS[z.risk_level] || '#1D4ED8';
      L.polygon(z.coordinates, { color: c, weight: 2, fillColor: c, fillOpacity: 0.22 }).addTo(reportZonesLayer);
    }

    reportMarker = L.marker([pickedLat, pickedLon], { draggable: true }).addTo(reportMap);
    reportMarker.on('dragend', () => {
      const p = reportMarker.getLatLng();
      updateReportCoordsFromMap(Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6)));
    });
    reportMap.on('click', (e) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lon = Number(e.latlng.lng.toFixed(6));
      reportMarker.setLatLng([lat, lon]);
      updateReportCoordsFromMap(lat, lon);
    });
  }

  function updateReportCoordsFromMap(lat, lon) {
    pickedLat = lat;
    pickedLon = lon;
    suppressNextZoneDetect = true;
    const latInput = document.getElementById('rep-lat');
    const lonInput = document.getElementById('rep-lon');
    if (latInput) latInput.value = String(lat);
    if (lonInput) lonInput.value = String(lon);
    detectZoneForCoords(lat, lon);
  }

  function renderReports() {
    const canVerify = currentUser && (currentUser.role === 'OFFICER' || currentUser.role === 'ADMIN');
    const rows = gisData.reports.map((r) => `
      <tr>
        <td>${r.area_name ? `<div style="font-size:11px;font-weight:700;color:#0F2942">${esc(r.area_name)}</div>` : ''}${esc(r.description)}<br/><span style="font-size:11px;color:#64748b">${esc(r.reporter_name)} · ${esc(r.zone_name)}</span></td>
        <td class="mono">${r.water_depth_cm} cm</td>
        <td><strong>${esc(r.status)}</strong></td>
        <td class="mono">${esc(r.reported_at)}</td>
        <td>${canVerify ? `<button class="btn-ghost" data-verify-rep="${r.report_id}">Verifikasi</button>` : '-'}</td>
      </tr>
    `).join('');

    const zoneOptions = gisData.zones.map((z) => `<option value="${z.zone_id}">${esc(z.zone_name)} (${esc(z.risk_level)})</option>`).join('');
    if (!detectedZone && gisData.zones.length) detectedZone = gisData.zones[0];

    const el = document.getElementById('panel-reports');
    el.innerHTML = `
      <div class="card" style="margin-bottom:16px">
        <h3 style="margin-top:0">Laporkan Kejadian Genangan / Banjir</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px;align-items:start">
          <form id="report-form" class="form-stack">
            <div><label>Daerah / Kecamatan (Terisi Otomatis dari Peta)</label><input type="text" id="rep-area-name" value="${esc(pickedAreaName)}" required /></div>
            <div><label>Deskripsi Kejadian</label><textarea id="rep-desc" rows="3" required placeholder="Deskripsikan genangan..."></textarea></div>
            <div><label>Tinggi Air (cm)</label><input type="number" id="rep-depth" value="35" min="0" required /></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
              <div><label>Latitude</label><input type="number" step="any" id="rep-lat" value="${pickedLat}" required /></div>
              <div><label>Longitude</label><input type="number" step="any" id="rep-lon" value="${pickedLon}" required /></div>
            </div>
            <div class="claim-box">
              <div style="font-weight:700;margin-bottom:4px">Wilayah Terdampak (Spasial)</div>
              <div id="rep-detected-zone">${detectedZone ? `<strong>${esc(detectedZone.zone_name)}</strong>` : '-'}</div>
              <div style="margin-top:8px">
                <label style="font-size:11px">Atau pilih wilayah untuk isi Latitude &amp; Longitude otomatis:</label>
                <select id="rep-zone-jump">${zoneOptions}</select>
              </div>
            </div>
            <button type="submit" class="btn-navy">Kirim Laporan</button>
          </form>
          <div>
            <form id="rep-search-form" style="display:flex;gap:8px;margin-bottom:8px">
              <input type="text" id="rep-search-q" placeholder="Cari lokasi atau lat, lon (-6.23, 106.86)" style="flex:1;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px" />
              <button type="submit" class="btn-navy">Cari</button>
            </form>
            <div id="rep-search-results" class="hidden" style="margin-bottom:8px;border:1px solid #e2e8f0;border-radius:8px;background:#fff;max-height:140px;overflow-y:auto"></div>
            <div id="report-embed-map" style="height:340px;border-radius:10px;border:1px solid #e2e8f0"></div>
          </div>
        </div>
      </div>
      <div class="card"><h3>Daftar Laporan Kejadian</h3><table><thead><tr><th>Kejadian &amp; Daerah</th><th>Tinggi</th><th>Status</th><th>Waktu</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>
    `;

    initEmbeddedReportMap();
    detectZoneForCoords(pickedLat, pickedLon);

    const latInput = document.getElementById('rep-lat');
    const lonInput = document.getElementById('rep-lon');
    function onManualCoordInput() {
      if (suppressNextZoneDetect) {
        suppressNextZoneDetect = false;
        return;
      }
      const la = Number(latInput.value);
      const lo = Number(lonInput.value);
      if (Number.isFinite(la) && Number.isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180) {
        pickedLat = la;
        pickedLon = lo;
        reportMarker?.setLatLng([la, lo]);
        reportMap?.panTo([la, lo]);
        detectZoneForCoords(la, lo);
      }
    }
    latInput.addEventListener('input', onManualCoordInput);
    lonInput.addEventListener('input', onManualCoordInput);

    document.getElementById('rep-zone-jump').addEventListener('change', (e) => {
      const z = gisData.zones.find((item) => item.zone_id === Number(e.target.value));
      if (!z) return;
      const c = getZoneCentroid(z);
      detectedZone = z;
      pickedLat = c.lat;
      pickedLon = c.lon;
      latInput.value = String(c.lat);
      lonInput.value = String(c.lon);
      reportMarker?.setLatLng([c.lat, c.lon]);
      reportMap?.setView([c.lat, c.lon], 14);
      document.getElementById('rep-detected-zone').innerHTML = `<strong>${esc(z.zone_name)}</strong><br/><span style="font-size:11px;color:#475569">Risiko ${esc(z.risk_level)} · Koordinat diisi otomatis dari pusat wilayah</span>`;
    });

    document.getElementById('rep-search-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = document.getElementById('rep-search-q').value.trim();
      const resEl = document.getElementById('rep-search-results');
      const coordMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (coordMatch) {
        const la = Number(coordMatch[1]);
        const lo = Number(coordMatch[2]);
        if (la >= -90 && la <= 90 && lo >= -180 && lo <= 180) {
          resEl.classList.add('hidden');
          reportMarker?.setLatLng([la, lo]);
          reportMap?.setView([la, lo], 15);
          updateReportCoordsFromMap(la, lo);
          return;
        }
      }
      const fullRes = await fetch(`${API}gis/geocode&q=${encodeURIComponent(raw)}`).then((r) => r.json()).catch(() => ({ results: [] }));
      const list = fullRes.results || [];
      if (!list.length) {
        showToast('Lokasi tidak ditemukan.');
        return;
      }
      resEl.classList.remove('hidden');
      resEl.innerHTML = list.map((item, idx) => `<button type="button" data-geo-idx="${idx}" style="display:block;width:100%;text-align:left;padding:8px 10px;border:0;border-bottom:1px solid #f1f5f9;background:#fff;cursor:pointer;font-size:12px">${esc(item.display_name)}</button>`).join('');
      resEl.querySelectorAll('[data-geo-idx]').forEach((b) => {
        b.addEventListener('click', () => {
          const item = list[Number(b.getAttribute('data-geo-idx'))];
          resEl.classList.add('hidden');
          reportMarker?.setLatLng([item.lat, item.lon]);
          reportMap?.setView([item.lat, item.lon], 15);
          updateReportCoordsFromMap(item.lat, item.lon);
        });
      });
    });

    document.getElementById('report-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!currentUser) {
        openAuthModal();
        return;
      }
      try {
        await apiFetch('reports', {
          method: 'POST',
          body: JSON.stringify({
            zone_id: detectedZone?.zone_id || 0,
            area_name: document.getElementById('rep-area-name').value.trim(),
            description: document.getElementById('rep-desc').value,
            water_depth_cm: Number(document.getElementById('rep-depth').value),
            lat: Number(latInput.value),
            lon: Number(lonInput.value),
          }),
        });
        await loadOverview();
        showToast('Laporan banjir tersimpan.');
      } catch (err) {
        showToast(err.message);
      }
    });

    el.querySelectorAll('[data-verify-rep]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-verify-rep');
        const st = prompt('Status baru (VERIFIED / IN_PROGRESS / RESOLVED):', 'VERIFIED');
        if (!st) return;
        try {
          await apiFetch(`reports/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status: st.toUpperCase() }) });
          await loadOverview();
          showToast('Status laporan diperbarui.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  function renderShelters() {
    const canEdit = currentUser && (currentUser.role === 'OFFICER' || currentUser.role === 'ADMIN');
    const rows = gisData.shelters.map((sh) => `
      <tr>
        <td><strong>${esc(sh.shelter_name)}</strong></td>
        <td>${esc(sh.zone_name || 'Umum')}</td>
        <td class="mono">${sh.capacity} jiwa</td>
        <td><strong>${esc(sh.status)}</strong></td>
        <td>${canEdit ? `<button class="btn-ghost" data-upd-sh="${sh.shelter_id}">Ubah Status</button>` : '-'}</td>
      </tr>
    `).join('');
    const el = document.getElementById('panel-shelters');
    el.innerHTML = `<div class="card"><h3>Tempat Evakuasi</h3><table><thead><tr><th>Nama Posko</th><th>Wilayah</th><th>Kapasitas</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    el.querySelectorAll('[data-upd-sh]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-upd-sh');
        const st = prompt('Status baru (OPEN / FULL / CLOSED):', 'OPEN');
        if (!st) return;
        try {
          await apiFetch(`shelters/${id}`, { method: 'PUT', body: JSON.stringify({ status: st.toUpperCase() }) });
          await loadOverview();
          showToast('Status evakuasi diperbarui.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  function renderZones() {
    const rows = gisData.zones.map((z) => `
      <tr>
        <td><strong>${esc(z.zone_name)}</strong></td>
        <td><strong>${esc(z.risk_level)}</strong></td>
        <td class="mono">${z.coordinates.length} titik</td>
        <td class="mono">${esc(z.created_at)}</td>
      </tr>
    `).join('');
    document.getElementById('panel-zones').innerHTML = `<div class="card"><h3>Wilayah Rawan Banjir (POLYGON)</h3><table><thead><tr><th>Nama Wilayah</th><th>Risiko</th><th>Simpul</th><th>Dibuat</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  async function renderUsers() {
    const el = document.getElementById('panel-users');
    if (!currentUser || currentUser.role !== 'ADMIN') {
      el.innerHTML = '<div class="card">Hanya Admin yang dapat mengelola pengguna.</div>';
      return;
    }
    const res = await apiFetch('users');
    const rows = res.users.map((u) => `
      <tr>
        <td>${esc(u.full_name)}</td>
        <td class="mono">${esc(u.phone_number)}</td>
        <td><strong>${esc(u.role)}</strong></td>
        <td><button class="btn-ghost" data-role-user="${u.user_id}">Ubah Role</button></td>
      </tr>
    `).join('');
    el.innerHTML = `<div class="card"><h3>Manajemen Pengguna</h3><table><thead><tr><th>Nama</th><th>Telepon</th><th>Peran</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    el.querySelectorAll('[data-role-user]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-role-user');
        const role = prompt('Masukkan peran baru (CITIZEN / OFFICER / ADMIN):', 'OFFICER');
        if (!role) return;
        try {
          await apiFetch(`users/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role: role.toUpperCase() }) });
          await renderUsers();
          showToast('Peran pengguna diperbarui.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  function switchTab(tab) {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
    ['overview', 'stations', 'reports', 'shelters', 'zones', 'users'].forEach((t) => {
      document.getElementById('panel-' + t).classList.toggle('hidden', t !== tab);
    });
    if (tab === 'overview' && map) setTimeout(() => map.invalidateSize(), 100);
    if (tab === 'reports') {
      renderReports();
      setTimeout(() => reportMap?.invalidateSize(), 120);
    }
    if (tab === 'users') renderUsers();
  }

  function updateUserUi() {
    const navUsers = document.getElementById('nav-users-btn');
    const topUser = document.getElementById('topbar-user');
    const topBtn = document.getElementById('btn-primary-action');
    const sideUser = document.getElementById('sidebar-user');

    if (currentUser) {
      topUser.textContent = `${currentUser.full_name} · ${currentUser.role}`;
      topBtn.textContent = 'Keluar';
      navUsers.classList.toggle('hidden', currentUser.role !== 'ADMIN');
      sideUser.innerHTML = `<div><strong>${esc(currentUser.full_name)}</strong></div><div class="mono" style="margin:4px 0 8px">${esc(currentUser.phone_number)} · ${esc(currentUser.role)}</div><button class="btn-light" id="btn-side-logout">Keluar</button>`;
      document.getElementById('btn-side-logout').addEventListener('click', logout);
    } else {
      topUser.textContent = 'Mode Publik';
      topBtn.textContent = 'Masuk / Daftar';
      navUsers.classList.add('hidden');
      sideUser.innerHTML = `<p>Belum masuk sesi</p><button class="btn-light" id="btn-open-auth-2">Masuk / Daftar</button>`;
      document.getElementById('btn-open-auth-2').addEventListener('click', openAuthModal);
    }
  }

  function logout() {
    token = null;
    currentUser = null;
    updateUserUi();
    switchTab('overview');
    showToast('Sesi diakhiri.');
  }

  function drawPhpCaptcha(text) {
    const canvas = document.getElementById('captcha-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = 'rgba(15,41,66,0.22)';
      ctx.beginPath();
      ctx.moveTo(0, Math.random() * h);
      ctx.lineTo(w, Math.random() * h);
      ctx.stroke();
    }
    const chars = String(text || '').split('');
    const step = (w - 24) / Math.max(chars.length, 1);
    chars.forEach((ch, idx) => {
      ctx.save();
      ctx.translate(14 + idx * step + step * 0.35, h / 2 + 7);
      ctx.rotate((Math.random() - 0.5) * 0.35);
      ctx.font = '700 22px "JetBrains Mono", monospace';
      ctx.fillStyle = '#0F2942';
      ctx.textAlign = 'center';
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
  }

  async function refreshPhpCaptcha() {
    try {
      const res = await apiFetch('auth/captcha');
      captchaToken = res.captchaToken;
      drawPhpCaptcha(res.challengeText);
      const inp = document.getElementById('auth-captcha');
      if (inp) inp.value = '';
    } catch {
      // ignore
    }
  }

  async function openAuthModal() {
    document.getElementById('auth-modal').classList.remove('hidden');
    if (authMode === 'register') refreshPhpCaptcha();
    try {
      const res = await apiFetch('auth/builtin-roles');
      builtinAccounts = res.accounts || [];
      const box = document.getElementById('builtin-list');
      if (authMode === 'login' && builtinAccounts.length) {
        box.classList.remove('hidden');
        box.innerHTML =
          '<strong>Login 1-Klik Akun Bawaan (Tanpa Sandi):</strong><div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">' +
          builtinAccounts.map((a, idx) => `<button type="button" data-builtin-idx="${idx}" class="btn-ghost" style="display:flex;justify-content:space-between;width:100%;text-align:left;background:#fff"><span><strong>${esc(a.full_name)}</strong> (${esc(a.phone_number)})</span><strong>${esc(a.role)} →</strong></button>`).join('') +
          '</div>';
        box.querySelectorAll('[data-builtin-idx]').forEach((b) => {
          b.addEventListener('click', async () => {
            const acc = builtinAccounts[Number(b.getAttribute('data-builtin-idx'))];
            try {
              const loginRes = await apiFetch('auth/builtin-login', {
                method: 'POST',
                body: JSON.stringify({ phone_number: acc.phone_number }),
              });
              token = loginRes.token;
              currentUser = loginRes.user;
              document.getElementById('auth-modal').classList.add('hidden');
              updateUserUi();
              await loadOverview();
              showToast(`Masuk sebagai ${currentUser.full_name} (${currentUser.role})`);
            } catch (err) {
              const errEl = document.getElementById('auth-error');
              errEl.textContent = err.message;
              errEl.classList.remove('hidden');
            }
          });
        });
      }
    } catch {
      // ignore
    }
  }

  async function loadOverview() {
    gisData = await apiFetch('gis/overview');
    renderKpis();
    initMap();
    renderMapLayers();
    renderStations();
    renderReports();
    renderShelters();
    renderZones();
  }

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });

  document.getElementById('btn-open-auth').addEventListener('click', openAuthModal);
  document.getElementById('btn-primary-action').addEventListener('click', () => {
    if (currentUser) logout();
    else openAuthModal();
  });
  document.getElementById('btn-close-auth').addEventListener('click', () => {
    document.getElementById('auth-modal').classList.add('hidden');
  });
  document.getElementById('btn-refresh-captcha').addEventListener('click', refreshPhpCaptcha);

  document.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      authMode = tab.getAttribute('data-auth-mode');
      document.querySelectorAll('.auth-tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.getElementById('field-fullname').classList.toggle('hidden', authMode !== 'register');
      document.getElementById('field-captcha').classList.toggle('hidden', authMode !== 'register');
      document.getElementById('builtin-list').classList.toggle('hidden', authMode !== 'login');
      document.getElementById('auth-submit-btn').textContent =
        authMode === 'register' ? 'Daftar Sebagai Citizen' : 'Masuk dengan Kata Sandi';
      if (authMode === 'register') refreshPhpCaptcha();
    });
  });

  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('auth-error');
    errEl.classList.add('hidden');
    const phone = document.getElementById('auth-phone').value.trim();
    const password = document.getElementById('auth-password').value;
    const fullName = document.getElementById('auth-fullname').value;
    const captchaCode = document.getElementById('auth-captcha').value.trim();
    try {
      let res;
      if (authMode === 'register') {
        res = await apiFetch('auth/register', {
          method: 'POST',
          body: JSON.stringify({ full_name: fullName, phone_number: phone, password, captchaToken, captchaCode }),
        });
      } else {
        res = await apiFetch('auth/login', { method: 'POST', body: JSON.stringify({ phone_number: phone, password }) });
      }
      token = res.token;
      currentUser = res.user;
      document.getElementById('auth-modal').classList.add('hidden');
      updateUserUi();
      await loadOverview();
      showToast(`Masuk sebagai ${currentUser.full_name} (${currentUser.role})`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      if (authMode === 'register') refreshPhpCaptcha();
    }
  });

  loadOverview().catch((err) => showToast(err.message));
})();
