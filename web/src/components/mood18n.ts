// Тексты опроса настроения на главной — отдельно от словаря админки (a18n), чтобы главная не тянула его в стартовый пакет.
import { app } from '../lib/state.svelte';

const ru: Record<string, string> = {
  md_title: 'Как вы себя чувствуете на этой неделе?', md_thanks: 'Спасибо! Ответ на этой неделе:', md_change: 'можно изменить', md_err: 'Не получилось сохранить. Попробуйте ещё раз.',
  md_privacy: 'Опрос добровольный. Ваши ответы руководитель не видит; они лишь одна из причин общего мягкого сигнала «стоит поговорить» вместе с другими рабочими показателями — и только у прямого руководителя и HR.',
  md_1: 'Очень плохо', md_2: 'Плохо', md_3: 'Нормально', md_4: 'Хорошо', md_5: 'Отлично',
};
const uz: Record<string, string> = {
  md_title: 'Bu hafta o‘zingizni qanday his qilyapsiz?', md_thanks: 'Rahmat! Shu haftadagi javob:', md_change: 'o‘zgartirish mumkin', md_err: 'Saqlab bo‘lmadi. Qayta urinib ko‘ring.',
  md_privacy: 'So‘rovnoma ixtiyoriy. Javoblaringizni rahbar ko‘rmaydi; ular boshqa ish ko‘rsatkichlari bilan birga «gaplashish kerak» degan umumiy yumshoq signalning sabablaridan biri xolos — va faqat to‘g‘ridan-to‘g‘ri rahbar hamda HR uchun.',
  md_1: 'Juda yomon', md_2: 'Yomon', md_3: 'Normal', md_4: 'Yaxshi', md_5: 'Ajoyib',
};
export const mt = (k: string) => (app.lang === 'uz' && uz[k]) || ru[k] || k;
