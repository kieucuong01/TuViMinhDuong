export const FULL_READING_PACKAGES = [
  { key: "personal", label: "Cá nhân", slots: 1, amountVnd: 199_000 },
  { key: "family", label: "Gia đình", slots: 3, amountVnd: 499_000 },
  { key: "group", label: "Nhóm", slots: 6, amountVnd: 799_000 },
] as const;

export type FullReadingPackage = (typeof FULL_READING_PACKAGES)[number];

export function getFullReadingPackage(key: string) {
  return FULL_READING_PACKAGES.find(pack => pack.key === key);
}
