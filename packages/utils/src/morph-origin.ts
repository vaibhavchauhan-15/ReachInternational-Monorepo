/**
 * Shared Origin-Morph / Container-Transform Geometry Helpers
 * Platform-agnostic FLIP & popover pivot math used identically on Web and Native Mobile.
 */

export interface MorphOriginRect {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
}

export interface MorphFlipOptions {
  minScale?: number;
  maxScale?: number;
  fallbackBorderRadius?: number;
}

export interface MorphFlipTransform {
  dx: number;
  dy: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  originBorderRadius: number;
}

export interface PopoverMorphOrigin {
  /** Pivot X coordinate inside the popover box (0 .. popover.width) */
  originX: number;
  /** Pivot Y coordinate inside the popover box (0 .. popover.height) */
  originY: number;
  /** Offset from popover center in px — used for React Native pivot-compensated transforms */
  offsetFromCenterX: number;
  /** Offset from popover center in px — used for React Native pivot-compensated transforms */
  offsetFromCenterY: number;
  /** CSS `transform-origin` value (`<x>px <y>px`) */
  cssTransformOrigin: string;
}

export function clampMorphValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function isValidMorphRect(
  rect: Partial<MorphOriginRect> | null | undefined
): rect is MorphOriginRect {
  if (!rect) return false;
  return (
    typeof rect.x === 'number' &&
    typeof rect.y === 'number' &&
    typeof rect.width === 'number' &&
    typeof rect.height === 'number' &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

/**
 * Computes GPU-safe FLIP transform offsets `(dx, dy, scale)` from `target` back
 * to `origin` in window/viewport coordinates.
 *
 * Uses geometric-mean uniform scale clamped to `[minScale, maxScale]` so small buttons
 * or icon triggers expand cleanly without squashing or smearing modal typography.
 */
export function computeMorphFlipTransform(
  origin: MorphOriginRect,
  target: MorphOriginRect,
  options: MorphFlipOptions = {}
): MorphFlipTransform {
  const minScale = options.minScale ?? 0.36;
  const maxScale = options.maxScale ?? 0.94;
  const safeTargetW = Math.max(1, target.width);
  const safeTargetH = Math.max(1, target.height);

  const originCenterX = origin.x + origin.width / 2;
  const originCenterY = origin.y + origin.height / 2;
  const targetCenterX = target.x + safeTargetW / 2;
  const targetCenterY = target.y + safeTargetH / 2;

  const rawScaleX = clampMorphValue(origin.width / safeTargetW, minScale, maxScale);
  const rawScaleY = clampMorphValue(origin.height / safeTargetH, minScale, maxScale);
  const geometric = Math.sqrt(rawScaleX * rawScaleY);
  const scale = clampMorphValue(geometric, minScale, maxScale);

  return {
    dx: Math.round((originCenterX - targetCenterX) * 100) / 100,
    dy: Math.round((originCenterY - targetCenterY) * 100) / 100,
    scale: Math.round(scale * 1000) / 1000,
    scaleX: Math.round(rawScaleX * 1000) / 1000,
    scaleY: Math.round(rawScaleY * 1000) / 1000,
    originBorderRadius:
      typeof origin.borderRadius === 'number' && Number.isFinite(origin.borderRadius)
        ? Math.max(0, origin.borderRadius)
        : (options.fallbackBorderRadius ?? 12),
  };
}

/**
 * Computes exact anchor pivot coordinates inside an anchored popover/menu box
 * relative to its trigger element so opening and closing expand/shrink straight
 * out of and back into the trigger button.
 */
export function computePopoverMorphOrigin(
  trigger: MorphOriginRect,
  popover: MorphOriginRect
): PopoverMorphOrigin {
  const safeW = Math.max(1, popover.width);
  const safeH = Math.max(1, popover.height);

  const triggerCenterX = trigger.x + trigger.width / 2;
  const triggerCenterY = trigger.y + trigger.height / 2;

  const originX = clampMorphValue(triggerCenterX - popover.x, 0, safeW);
  const originY = clampMorphValue(triggerCenterY - popover.y, 0, safeH);

  const offsetFromCenterX = originX - safeW / 2;
  const offsetFromCenterY = originY - safeH / 2;

  return {
    originX: Math.round(originX * 100) / 100,
    originY: Math.round(originY * 100) / 100,
    offsetFromCenterX: Math.round(offsetFromCenterX * 100) / 100,
    offsetFromCenterY: Math.round(offsetFromCenterY * 100) / 100,
    cssTransformOrigin: `${Math.round(originX)}px ${Math.round(originY)}px`,
  };
}

/**
 * Computes React Native pivot-compensated translation for a given scale `s`
 * so scaling around `(originX, originY)` stays pinned to the exact trigger anchor
 * without relying on inconsistent `transformOrigin` support across native renderers.
 */
export function computePivotScaleTranslation(
  scale: number,
  offsetFromCenterX: number,
  offsetFromCenterY: number
): { translateX: number; translateY: number } {
  const factor = 1 - scale;
  return {
    translateX: factor * offsetFromCenterX,
    translateY: factor * offsetFromCenterY,
  };
}
