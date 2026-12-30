// Голосом вместо клавиатуры: распознаёт сам браузер (Chrome, Edge, Safari). Текст попадает в поле, отправляет его человек.
type Rec = { lang: string; interimResults: boolean; onresult: (e: any) => void; onerror: (e: any) => void; onend: () => void; start(): void; stop(): void };
const Api = (): (new () => Rec) | undefined => (typeof window === 'undefined' ? undefined : (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);
export const canSpeak = () => !!Api();
/** Возвращает «остановить». */
export function listen(lang: 'ru' | 'uz', on: { text: (s: string) => void; end: (err: string) => void }): () => void {
  const r = new (Api()!)(); let err = '';
  r.lang = lang === 'uz' ? 'uz-UZ' : 'ru-RU'; r.interimResults = true;
  r.onresult = (e) => on.text([...e.results].map((x: any) => x[0].transcript).join(' ').trim());
  r.onerror = (e) => { err = String(e?.error ?? 'error'); };
  r.onend = () => on.end(err);
  r.start();
  return () => r.stop();
}
