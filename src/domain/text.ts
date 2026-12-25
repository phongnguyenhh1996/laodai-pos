/** Bỏ dấu tiếng Việt + chữ thường: "Dũng" → "dung", "Đào" → "dao". */
export function foldVietnamese(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Nội dung chuyển khoản ngân hàng: chỉ chữ không dấu, số, khoảng trắng; tối đa 25 ký tự (giới hạn trường VietQR 62-08). */
export function bankNote(note: string): string {
  return note
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 25)
    .trim();
}
