export type ParticleEdit = { crc: number; colors: number[][] };
export type FileRow = { id: number; path: string; size: number; archive: number };
export type Archive = { path: string; base: string; count: number };

export function formatSize(n: number) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1024 ** 2).toFixed(1)} МБ`;
}
