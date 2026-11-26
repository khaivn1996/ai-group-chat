import fs from 'node:fs';
import path from 'node:path';

/** Model ưu tiên của từng AI (tên model như hiện trong menu của trang), lưu ở data/models.json. */
export class ModelPrefs {
  constructor(file) {
    this.file = file;
    try {
      this.prefs = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      this.prefs = {};
    }
  }

  get(aiId) {
    return this.prefs[aiId] ?? null;
  }

  all() {
    return { ...this.prefs };
  }

  set(aiId, name) {
    if (name) this.prefs[aiId] = name;
    else delete this.prefs[aiId];
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.prefs, null, 2), 'utf8');
  }
}
