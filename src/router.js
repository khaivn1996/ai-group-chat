import { MEMBERS } from './members.js';

const SYNTHESIS_RE = /(^|[^a-z])(tong hop|ket luan)([^a-z]|$)/;

function foldVietnamese(s) {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function findMemberByAlias(word) {
  const w = word.toLowerCase();
  return MEMBERS.find((m) => m.aliases.includes(w));
}

/**
 * Phân tích tin nhắn của người dùng: gửi cho ai, có phải lệnh tổng hợp không.
 * @returns {{targets: string[], mode: 'ask'|'synthesis', synthesizer: string|null, text: string}}
 */
export function parseMessage(rawText, { enabled, forceSynthesis } = {}) {
  let text = (rawText ?? '').normalize('NFC');

  if (forceSynthesis) {
    return { targets: [forceSynthesis], mode: 'synthesis', synthesizer: forceSynthesis, text: text.trim() };
  }

  // 1) @mention: chỉ token khớp đúng alias mới tính
  const mentioned = [];
  text = text.replace(/(^|\s)@([\p{L}\p{N}_.-]+)(?=\s|$|[,:;!?])/gu, (whole, lead, word) => {
    const m = findMemberByAlias(word);
    if (!m) return whole;
    if (!mentioned.includes(m.id)) mentioned.push(m.id);
    return lead;
  });

  let targets;
  let addressed = false;
  if (mentioned.length) {
    // gộp khoảng trắng thừa do bỏ @mention, nhưng giữ xuống dòng và thụt lề đầu dòng
    text = text.replace(/([^ \t\n])[ \t]{2,}/g, '$1 ').trim();
    targets = mentioned;
    addressed = true;
  } else {
    text = text.trim();
    // 2) Bắt đầu bằng tên AI ("Gemini, giải thích thêm")
    const lead = /^([\p{L}\p{N}_.-]+)(?=[\s,:;!?]|$)/u.exec(text);
    const m = lead && findMemberByAlias(lead[1]);
    targets = m ? [m.id] : [...(enabled ?? MEMBERS.map((x) => x.id))];
    addressed = Boolean(m);
  }

  const isSynthesis = addressed && targets.length === 1 && SYNTHESIS_RE.test(foldVietnamese(text));
  return {
    targets,
    mode: isSynthesis ? 'synthesis' : 'ask',
    synthesizer: isSynthesis ? targets[0] : null,
    text,
  };
}
