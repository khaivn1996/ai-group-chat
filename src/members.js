export const MEMBERS = [
  { id: 'chatgpt', name: 'ChatGPT', aliases: ['chatgpt', 'gpt'], color: '#10a37f', url: 'https://chatgpt.com/' },
  { id: 'gemini', name: 'Gemini', aliases: ['gemini'], color: '#4285f4', url: 'https://gemini.google.com/app' },
  { id: 'claude', name: 'Claude.ai', aliases: ['claude'], color: '#d97757', url: 'https://claude.ai/new' },
  { id: 'perplexity', name: 'Perplexity', aliases: ['perplexity', 'pplx'], color: '#20808d', url: 'https://www.perplexity.ai/' },
  { id: 'muse', name: 'Muse', aliases: ['muse'], color: '#8b5cf6', url: 'https://muse.ai/' },
];

export const MEMBER_IDS = MEMBERS.map((m) => m.id);

export function getMember(id) {
  return MEMBERS.find((m) => m.id === id);
}

export function memberName(id) {
  return getMember(id)?.name ?? id;
}
