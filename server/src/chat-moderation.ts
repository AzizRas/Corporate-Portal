import { decide, decideAvailable, decideCfg, type DQ } from './ai-decide.js';

const questions = {
  abuse: { type: 'noul', instructions: 'Is this a direct insult, targeted harassment, or hate speech? Quoting or reporting abuse does not count.' },
  threat: { type: 'noul', instructions: 'Does the author threaten physical harm? Exclude reports or quotations of threats.' },
  prohibited: { type: 'noul', instructions: 'Does the author solicit or share prohibited sexual material, or encourage extremist violence? Exclude news, safety reporting and discussion.' },
  confidential: { type: 'noul', instructions: 'Does the message disclose confidential credentials or customer contact, document or payment data? The placeholders [phone], [email] and [num] preserve the type of redacted data. Consider context.' },
  campaigning: { type: 'noul', instructions: 'Does this message explicitly solicit votes, donations, or recruitment for a political party or candidate? Ordinary conversation, workplace complaints, policy questions and criticism do not count.' },
} satisfies Record<string, DQ>;

export const strictChatModeration = () => process.env.CHAT_STRICT_MODERATION === '1';

export async function checkChatText(text: string): Promise<{ reasons: string[]; unavailable?: true }> {
  if (!text.trim()) return { reasons: [] };
  if (strictChatModeration() && /(?:https?:\/\/|www\.|[\p{L}\d-]+\.(?:com|net|org|uz|ru|me|io|app)\b)/iu.test(text)) {
    return { reasons: ['unverified_link'] };
  }

  const normalized = text.normalize('NFKC').toLowerCase().replace(/[\u200b-\u200f\ufeff]/g, '');
  if (/(?:^|[^\p{L}])(?:ты|вы|sen|siz|сен|сиз)\s+(?:идиот(?:ка)?|кретин(?:ка)?|дебил(?:ка)?|ублюдок|тупой|дурак|ahmoq|tentak|ablah|аҳмоқ|тентак|аблаҳ)(?![\p{L}])/iu.test(normalized)) {
    return { reasons: ['abuse'] };
  }
  const cfg = await decideCfg();
  if (!cfg.moderate && !strictChatModeration()) return { reasons: [] };
  if (!(await decideAvailable('moderate'))) return { reasons: [], unavailable: true };
  const result = await decide('moderate', text, questions);
  const keys = Object.keys(questions);
  const reasons = keys.filter((key) => result?.[key]?.yes === true && result[key].confidence >= 0.7);
  if (reasons.length) return { reasons };
  // Incomplete or uncertain provider results cannot approve a message.
  if (keys.some((key) => result?.[key]?.yes !== false || result[key].confidence < 0.7)) return { reasons: [], unavailable: true };
  return { reasons: [] };
}
