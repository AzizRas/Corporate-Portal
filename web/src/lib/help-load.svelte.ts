// Тексты справки «как это сделать» (help-content.ts, ~17 КБ) нужны только когда справку открыли: подгружаются по требованию, один раз.
import type { HelpText } from './help-content';

export const helpData = $state<{ HELP: Record<string, HelpText> | null }>({ HELP: null });
let pending: Promise<void> | null = null;
export function loadHelp(): Promise<void> {
  return (pending ??= import('./help-content').then((m) => { helpData.HELP = m.HELP; }));
}
