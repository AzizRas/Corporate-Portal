<script lang="ts">
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import Modal from '../components/Modal.svelte';
  import { toast, errText, ht, hg } from './store.svelte';

  let { pipelineId, name, onclose }: { pipelineId: number; name: string; onclose: () => void } = $props();
  let fields: any[] = $state([]), data: Record<string, any> = $state({}), status = $state('draft'), who: any = $state(null), err = $state('');
  let showOnboard = $state(false), onboarding = $state(false), onboardErr = $state('');
  let onboardPosition = $state(''), onboardStatus = $state<'intern' | 'staff'>('intern'), onboardSalary = $state<number | ''>(''), onboardNodeId = $state<number | null>(null);
  let orgNodes: any[] = $state([]);
  let credentials: { login: string; password: string; portal_url: string; name: string; position: string; employment: string; mentor?: { name: string } | null } | null = $state(null);
  let copied = $state(false);

  $effect(() => {
    api.get(`/api/hire/pipeline/${pipelineId}/offer`).then((r) => {
      fields = r.fields;
      data = { ...r.offer.data };
      status = r.offer.status;
      who = r.who;
      onboardPosition = who?.title || '';
      if (data.salary) onboardSalary = Number(data.salary) || '';
    }).catch((e) => (err = errText(e)));

    api.get('/api/org/tree').then((r) => {
      orgNodes = r.nodes || [];
    }).catch(() => {});
  });

  const label = (f: any) => (app.lang === 'uz' && f.label_uz) || f.label;

  async function save(e: Event) {
    e.preventDefault();
    try {
      await api.put(`/api/hire/pipeline/${pipelineId}/offer`, { data, status });
      toast(ht('hSaved'));
      onclose();
    } catch (x) { err = errText(x); }
  }

  function print() {
    const w = window.open('', '_blank'); if (!w) return;
    const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const rows = fields.map((f) => `<tr><td style="padding:6px 16px 6px 0;color:#555">${esc(label(f))}</td><td><b>${esc(data[f.key])}</b></td></tr>`).join('');
    w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(ht('hOffer'))}</title><body style="font:16px system-ui,sans-serif;padding:40px"><h1>${esc(ht('hOffer'))}</h1><p>${esc(name)} · ${esc(who?.title)}</p><table>${rows}</table>`);
    w.document.close(); w.focus(); w.print();
  }

  async function submitOnboard() {
    onboarding = true; onboardErr = '';
    try {
      const res = await api.post(`/api/hire/pipeline/${pipelineId}/onboard`, {
        position: onboardPosition,
        employment: onboardStatus,
        salary: onboardSalary ? Number(onboardSalary) : undefined,
        node_id: onboardNodeId ?? undefined,
      });
      credentials = res.user ?? res;   // сервер отдаёт доступы на верхнем уровне ответа
      status = 'accepted';
      toast('Сотрудник успешно принят в штат!');
    } catch (x) {
      onboardErr = errText(x);
    } finally {
      onboarding = false;
    }
  }

  function copyCredentials() {
    if (!credentials) return;
    const text = `Добро пожаловать в команду!\nВаши данные для входа в корпоративный портал:\nСсылка: ${credentials.portal_url || window.location.origin}\nЛогин: ${credentials.login}\nПароль: ${credentials.password}\n(При первом входе система попросит сменить пароль).`;
    navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), 2500);
  }
</script>

<Modal {onclose}>
  {#if credentials}
    <div class="stack" style="text-align: center; padding: 12px 0;">
      <h2>Сотрудник принят в штат!</h2>
      <p class="muted small">Учётная запись создана и размещена в структуре компании.</p>
      
      <div class="card" style="background: var(--card-2, #f8f9fa); border: 1px solid var(--accent, #6366f1); border-radius: 14px; padding: 18px; text-align: left; margin: 16px 0;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
          <b style="font-size: 15px;">{credentials.name}</b>
          <span class="chip sm2" style="background: var(--accent); color: #fff;">{credentials.employment === 'intern' ? 'Стажёр' : 'Штат'}</span>
        </div>
        <p style="margin: 4px 0; font-size: 13px;"><b>Должность:</b> {credentials.position}</p>
        <p style="margin: 4px 0; font-size: 13px;"><b>Логин:</b> <code style="background: var(--chip); padding: 2px 6px; border-radius: 6px; font-weight: bold;">{credentials.login}</code></p>
        <p style="margin: 4px 0; font-size: 13px;"><b>Временный пароль:</b> <code style="background: var(--chip); padding: 2px 6px; border-radius: 6px; font-weight: bold; color: #e11d48;">{credentials.password}</code></p>
        {#if credentials.mentor}<p style="margin: 4px 0; font-size: 13px;"><b>Наставник (супервайзер):</b> {credentials.mentor.name}</p>{/if}
        <p style="margin: 4px 0; font-size: 13px;"><b>Ссылка на портал:</b> <a href={window.location.origin} target="_blank">{window.location.origin}</a></p>
      </div>

      <div class="row wrap u-455f8cc" style="justify-content: center; gap: 12px;">
        <button class="btn grad" onclick={copyCredentials}>
          {copied ? '✓ Скопировано в буфер!' : 'Скопировать доступы кандидату'}
        </button>
        <button class="btn" onclick={onclose}>Закрыть</button>
      </div>
    </div>
  {:else if showOnboard}
    <div class="stack">
      <h2>Оформление в штат: {name}</h2>
      <p class="muted small">Автоматическая генерация логина, пароля и размещение в структуре.</p>

      <label class="f">Должность *
        <input bind:value={onboardPosition} required placeholder="Оператор контакт-центра" />
      </label>

      <label class="f">Статус оформления
        <select bind:value={onboardStatus}>
          <option value="intern">Стажёр (испытательный срок)</option>
          <option value="staff">В штате (постоянный)</option>
        </select>
      </label>

      <label class="f">Зарплата / Оклад (UZS)
        <input type="number" bind:value={onboardSalary} placeholder="Например: 5000000" />
      </label>

      <label class="f">Подразделение в оргструктуре
        <select bind:value={onboardNodeId}>
          <option value={null}>Автоматически по вакансии</option>
          {#each orgNodes as n}
            <option value={n.id}>{n.name_ru || n.name_uz} ({n.kind})</option>
          {/each}
        </select>
      </label>

      {#if onboardErr}<p class="alert">{onboardErr}</p>{/if}

      <div class="row wrap u-455f8cc" style="margin-top: 14px;">
        <button type="button" class="btn" onclick={() => (showOnboard = false)}>Назад</button>
        <button class="btn grad" disabled={onboarding} onclick={submitOnboard}>
          {onboarding ? 'Создание...' : '✓ Принять и выдать доступы'}
        </button>
      </div>
    </div>
  {:else}
    <form class="stack" onsubmit={save}>
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <h2>{ht('hOffer')}: {name}</h2>
        {#if status === 'accepted' || status === 'sent' || status === 'draft'}
          <button type="button" class="btn sm go" style="background: #10b981; color: white;" onclick={() => (showOnboard = true)}>
            Принять в штат
          </button>
        {/if}
      </div>

      {#each fields as f (f.id)}
        <label class="f">{label(f)}{f.required ? ' *' : ''}
          {#if f.type === 'textarea'}<textarea bind:value={data[f.key]} maxlength="2000"></textarea>
          {:else}<input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} bind:value={data[f.key]} required={f.required} />{/if}
        </label>
      {/each}

      <label class="f">{ht('hStatus')}
        <select bind:value={status}>
          {#each ['draft', 'sent', 'accepted', 'declined'] as s}
            <option value={s}>{hg('hOfferStatus', s)}</option>
          {/each}
        </select>
      </label>

      {#if err}<p class="alert">{err}</p>{/if}

      <div class="row wrap u-455f8cc">
        <button type="button" class="btn" onclick={onclose}>{ht('hCancel')}</button>
        <button type="button" class="btn" onclick={print}>{ht('hPrint')}</button>
        <button class="btn grad">{ht('hSave')}</button>
      </div>
    </form>
  {/if}
</Modal>
