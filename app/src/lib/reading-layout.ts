export const READING_CHOICES = {
  lineHeight: [1.75, 1.9, 2.1],
  letterSpacing: [0, 0.06, 0.12],
  maxWidth: [640, 790, 960],
} as const;

export type ReadingLayout = {
  [K in keyof typeof READING_CHOICES]: (typeof READING_CHOICES)[K][number];
};

export const DEFAULT_READING_LAYOUT: Readonly<ReadingLayout> = {
  lineHeight: 1.75,
  letterSpacing: 0,
  maxWidth: 790,
};

/** 旧設定と部分的に壊れた設定を扱う。保存値を CSS 文字列として使わない。 */
export function normalizeReadingLayout(value: unknown): ReadingLayout {
  const saved = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    lineHeight:
      READING_CHOICES.lineHeight.find((n) => n === saved.lineHeight) ??
      DEFAULT_READING_LAYOUT.lineHeight,
    letterSpacing:
      READING_CHOICES.letterSpacing.find((n) => n === saved.letterSpacing) ??
      DEFAULT_READING_LAYOUT.letterSpacing,
    maxWidth:
      READING_CHOICES.maxWidth.find((n) => n === saved.maxWidth) ?? DEFAULT_READING_LAYOUT.maxWidth,
  };
}
