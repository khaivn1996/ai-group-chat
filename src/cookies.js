// Nhập cookie (định dạng export JSON của extension Cookie-Editor) vào Chrome của công cụ.
// Dùng khi không đăng nhập trực tiếp được trong cửa sổ của công cụ (vd. OTP lỗi).
// KHÔNG in giá trị cookie ra màn hình/nhật ký.
import { chromium } from 'playwright-core';

const SAME_SITE = { no_restriction: 'None', none: 'None', lax: 'Lax', strict: 'Strict', unspecified: 'Lax' };
const NOT_COOKIES = 'Tệp không phải danh sách cookie (hãy dùng Cookie-Editor → Export → JSON).';

export function toPlaywrightCookies(list) {
  if (!Array.isArray(list) || !list.length || !list.every((c) => c && typeof c.name === 'string' && 'value' in c && c.domain)) {
    throw new Error(NOT_COOKIES);
  }
  return list.map((c) => {
    const sameSite = SAME_SITE[String(c.sameSite ?? 'lax').toLowerCase()] ?? 'Lax';
    return {
      name: c.name,
      value: String(c.value),
      domain: c.domain,
      path: c.path || '/',
      secure: sameSite === 'None' ? true : Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      sameSite,
      expires: c.session || !c.expirationDate ? -1 : Math.floor(c.expirationDate),
    };
  });
}

/** Nạp cookie vào Chrome đang chạy (qua CDP). Trả về số cookie đã nạp. */
export async function importCookies({ port, cookies }) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  try {
    const context = browser.contexts()[0];
    await context.addCookies(cookies);
    return cookies.length;
  } finally {
    // chỉ ngắt kết nối, không đóng Chrome
    await browser.close().catch(() => {});
  }
}
