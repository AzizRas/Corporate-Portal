<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  import qrcode from 'qrcode-generator';
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';

  let data: any = $state(null), depts: any[] = $state([]), msg = $state(''), qrFor: any = $state(null), token = $state(''), ttl = $state(0), qrSvg = $state(''), ips = $state('');
  const load = () => api.get('/api/admin/attendance').then((r) => { data = r; ips = r.wifi_ips.join('\n'); });
  load(); api.get('/api/departments').then((r) => (depts = r.departments));

  const rows = $derived.by(() => {
    if (!data) return [];
    const by = new Map<number | null, any>(data.settings.map((s: any) => [s.dept_id, s]));
    const mk = (id: number | null) => by.get(id) ?? { dept_id: id, geo: true, selfie: false, qr: false, wifi: false, grace_min: 10, photo_days: 30, _own: false };
    return [{ ...mk(null), label: 'Весь портал (по умолчанию)', _own: true }, ...depts.map((d) => ({ ...mk(d.id), label: d.name_ru, _own: by.has(d.id) }))];
  });
  async function save(r: any) { await api.put('/api/admin/attendance/settings', r); msg = 'Сохранено'; await load(); setTimeout(() => (msg = ''), 2000); }
  async function resetDept(r: any) { await api.del(`/api/admin/attendance/settings/${r.dept_id}`); await load(); }

  let np = $state({ name: '', lat: '', lng: '', radius_m: 150 });
  async function addPoint() { await api.post('/api/admin/attendance/points', { name: np.name, lat: np.lat ? Number(np.lat) : null, lng: np.lng ? Number(np.lng) : null, radius_m: np.radius_m }); np = { name: '', lat: '', lng: '', radius_m: 150 }; await load(); }
  async function patchPoint(p: any, body: any) { await api.patch(`/api/admin/attendance/points/${p.id}`, body); await load(); }
  const here = (p: any) => navigator.geolocation.getCurrentPosition((x) => patchPoint(p, { lat: x.coords.latitude, lng: x.coords.longitude }));
  async function saveIps() { await api.put('/api/admin/attendance/wifi', { ips: ips.split('\n').map((x) => x.trim()).filter(Boolean) }); msg = 'Сохранено'; }

  let timer: any;
  async function refreshQr() {
    const r = await api.get(`/api/attendance/qr/${qrFor.id}`); token = r.token; ttl = r.ttl;
    const q = qrcode(0, 'M'); q.addData(r.token); q.make(); qrSvg = q.createSvgTag({ scalable: true, margin: 2 });
    timer = setTimeout(refreshQr, Math.max(r.ttl, 2) * 1000);
  }
  const openQr = (p: any) => { qrFor = p; refreshQr(); };
  const closeQr = () => { clearTimeout(timer); qrFor = null; };
</script>

{#if data}
  <div class="card u-01b9273">
    <div class="card-head"><h3>Способы проверки по отделам</h3>{#if msg}<span class="pill-ok">{msg}</span>{/if}</div>
    <p class="muted small u-da12f28">Отметиться можно только в офисе: из его сети (адреса ниже), в радиусе точки или по QR. Достаточно одной проверки. Вне офиса отметка не принимается. Строка отдела переопределяет настройки портала.</p>
    <WideScroll><table class="table"><thead><tr><th>Отдел</th><th>Геолокация</th><th>Селфи</th><th>QR</th><th>Допуск, мин</th><th>Хранение фото, дн.</th><th></th></tr></thead>
      <tbody>{#each rows as r}
        <tr><td><b>{r.label}</b>{#if r.dept_id && !r._own}<div class="muted xs">наследует общие</div>{/if}</td>
          {#each ['geo', 'selfie', 'qr'] as k}<td><input class="u-8a67e58" type="checkbox" bind:checked={r[k]} /></td>{/each}
          <td><input class="u-8573bae" type="number" bind:value={r.grace_min} /></td><td><input class="u-581be41" type="number" bind:value={r.photo_days} /></td>
          <td class="row"><button class="btn sm grad" onclick={() => save(r)}>Сохранить</button>{#if r.dept_id && r._own}<button class="btn sm" onclick={() => resetDept(r)}>Сбросить</button>{/if}</td></tr>
      {/each}</tbody></table></WideScroll>
  </div>

  <div class="grid u-00053bd">
    <section class="card">
      <div class="card-head"><h3>Точки (офис, склад)</h3></div>
      <div class="list">
        {#each data.points as p}
          <div class="u-0486f78"><span><b>{p.name}</b><div class="muted xs">{p.lat?.toFixed(5) ?? '—'}, {p.lng?.toFixed(5) ?? '—'} · радиус {p.radius_m} м {p.active ? '' : '· выключена'}</div></span>
            <span class="row wrap"><button class="btn sm" onclick={() => here(p)}>Я здесь</button><button class="btn sm" onclick={() => openQr(p)}>QR-экран</button><button class="btn sm" onclick={() => patchPoint(p, { active: !p.active })}>{p.active ? 'Выкл' : 'Вкл'}</button></span></div>
        {/each}
      </div>
      <h3 class="card-title u-d4110cb">Новая точка</h3>
      <div class="stack"><input placeholder="Название" bind:value={np.name} /><div class="row"><input placeholder="Широта" bind:value={np.lat} /><input placeholder="Долгота" bind:value={np.lng} /><input class="u-db4cf10" type="number" bind:value={np.radius_m} /></div><button class="btn grad" onclick={addPoint} disabled={!np.name}>Добавить</button></div>
    </section>
    <section class="card stack">
      <div class="card-head"><h3>IP-адреса сети офиса</h3></div>
      <p class="muted small">Из этой сети сотрудник отмечается одним нажатием, без геолокации и QR (внешние IP, по одному в строке). Пока нет ни адресов, ни точек с включённой проверкой, отметиться нельзя. Сейчас вы открыли портал с адреса {data.my_ip}.</p>
      <textarea bind:value={ips}></textarea><button class="btn grad" onclick={saveIps}>Сохранить</button>
    </section>
  </div>
{/if}

{#if qrFor}
  <Modal onclose={closeQr}>
    <h2>{qrFor.name}: код входа</h2>
    <div class="u-3c7585e">{@html qrSvg}</div>
    <p class="u-dc16e12">{token}</p>
    <p class="muted small u-91a8701">Код меняется каждую минуту. Откройте эту страницу на планшете у входа.</p>
  </Modal>
{/if}
