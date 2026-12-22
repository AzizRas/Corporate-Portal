<script lang="ts">
  // Паспортные данные сотрудника: общие поля для оформления и карточки в «Кадрах». Все необязательны.
  import { app } from '../lib/state.svelte';
  let { p = $bindable() }: { p: Record<string, string | null> } = $props();
  const t = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
</script>

<label class="f">{t('Серия и номер паспорта', 'Pasport seriyasi va raqami')}<input bind:value={p.number} placeholder="AA1234567" maxlength="12" autocomplete="off" /></label>
<label class="f">{t('ПИНФЛ', 'JShShIR')}<input bind:value={p.pinfl} placeholder={t('14 цифр', '14 ta raqam')} inputmode="numeric" maxlength="20" autocomplete="off" /></label>
