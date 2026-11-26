import fs from 'node:fs';
import path from 'node:path';
import { MEMBERS, memberName } from './members.js';

const USABLE = new Set(['done', 'timeout', 'cancelled']);
export const NO_ANSWERS_MESSAGE = 'Chưa có câu trả lời nào của các AI khác để tổng hợp.';

/** Lấy mọi câu trả lời dùng được của các AI khác (chỉ các vòng hỏi thường). */
export function collectOthers(session, storage, synthesizer) {
  const sections = [];
  for (const round of session.rounds) {
    if (round.mode !== 'ask') continue;
    for (const m of MEMBERS) {
      if (m.id === synthesizer) continue;
      const a = round.answers[m.id];
      if (!a || !USABLE.has(a.status)) continue;
      const body = storage.readAnswerBody(session.id, round.no, m.id);
      if (!body) continue;
      sections.push({ round: round.no, question: round.question, aiId: m.id, name: m.name, status: a.status, body });
    }
  }
  const answered = new Set(sections.map((s) => s.aiId));
  // chỉ tính AI đã được hỏi trong phiên mà không có câu trả lời dùng được (AI chưa từng được hỏi thì không "thiếu")
  const asked = new Set(session.rounds.filter((r) => r.mode === 'ask').flatMap((r) => r.targets));
  const missing = MEMBERS.filter((m) => m.id !== synthesizer && asked.has(m.id) && !answered.has(m.id)).map((m) => m.name);
  return { sections, missing };
}

export function formatSections(sections) {
  return sections
    .map((s) => `### Vòng ${s.round} — ${s.name}${s.status === 'timeout' ? ' (chưa hoàn chỉnh)' : ''}\n**Câu hỏi:** ${s.question}\n\n${s.body}`)
    .join('\n\n');
}

export function buildSynthesisPrompt({ instruction, sections, missing, synthesizerName, body }) {
  const parts = [
    `Bạn là ${synthesizerName}. Dưới đây là câu trả lời của các AI khác cho cùng câu hỏi (bạn đã có câu trả lời của chính mình trong cuộc trò chuyện này).`,
    body ?? formatSections(sections),
  ];
  if (missing.length) parts.push(`Lưu ý: không có câu trả lời từ: ${missing.join(', ')}`);
  parts.push(`Yêu cầu của người dùng: ${instruction}`);
  parts.push(
    [
      'Hãy review và tổng hợp theo cấu trúc:',
      '1. Điểm các AI đồng thuận',
      '2. Điểm khác biệt / mâu thuẫn và đánh giá bên nào hợp lý hơn, vì sao',
      '3. Thông tin sai hoặc thiếu cần lưu ý',
      '4. Kết luận cuối cùng',
    ].join('\n'),
  );
  return parts.join('\n\n');
}

/**
 * Dựng nội dung gửi cho AI tổng hợp. Prompt quá dài → ghi all-answers.md và đính kèm.
 * @returns {{text: string, attachments: string[]}}
 */
export function prepareSynthesis({ session, storage, synthesizer, instruction, threshold, roundDir }) {
  const { sections, missing } = collectOthers(session, storage, synthesizer);
  if (!sections.length) throw new Error(NO_ANSWERS_MESSAGE);
  const synthesizerName = memberName(synthesizer);
  const text = buildSynthesisPrompt({ instruction, sections, missing, synthesizerName });
  if (text.length <= threshold) return { text, attachments: [] };

  fs.mkdirSync(roundDir, { recursive: true });
  const file = path.join(roundDir, 'all-answers.md');
  fs.writeFileSync(file, `# Câu trả lời của các AI khác\n\n${formatSections(sections)}\n`, 'utf8');
  const short = buildSynthesisPrompt({
    instruction,
    sections,
    missing,
    synthesizerName,
    body: 'Toàn bộ câu trả lời nằm trong tệp đính kèm all-answers.md.',
  });
  return { text: short, attachments: [file] };
}
